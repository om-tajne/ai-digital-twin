import uuid
from typing import Optional

import jwt
from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel
from sqlalchemy import func
from sqlalchemy.orm import Session

from database.session import get_db
from database.models import Guardian, Student, VivaSession

from app.api.routes import hash_password, verify_password

from app.services.guardian_auth_service import (
    create_guardian_token,
    decode_guardian_token,
)
from app.services.guardian_access_service import (
    get_authorized_students,
    assert_guardian_can_access,
    serialize_student_summary,
    get_guardian_progress_view,
)

router = APIRouter(prefix="/guardian", tags=["guardian"])


# ============================================================
# SCHEMAS
# ============================================================

class GuardianSignup(BaseModel):
    email: str
    full_name: str
    password: str


class GuardianLogin(BaseModel):
    email: str
    password: str


# ============================================================
# AUTH DEPENDENCY (this is the scope gate every route below uses)
# ============================================================

def get_current_guardian(
    authorization: Optional[str] = Header(None),
    db: Session = Depends(get_db),
) -> Guardian:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing guardian token")

    token = authorization.split(" ", 1)[1]

    try:
        payload = decode_guardian_token(token)
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Guardian session expired")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid guardian token")

    guardian = (
        db.query(Guardian)
        .filter(Guardian.guardian_id == payload["guardian_id"])
        .first()
    )

    if not guardian:
        raise HTTPException(status_code=401, detail="Guardian account not found")

    return guardian


# ============================================================
# SIGNUP / LOGIN
# ============================================================

@router.post("/signup")
def guardian_signup(payload: GuardianSignup, db: Session = Depends(get_db)):
    clean_email = payload.email.strip().lower()
    # Only allow signup for an email that's already listed as a guardian_email
    # on at least one student. Stops a random person from registering as
    # "guardian" of a student they have no connection to.
    linked_student = (
        db.query(Student)
        .filter(func.lower(func.trim(Student.guardian_email)) == clean_email)
        .first()
    )

    if not linked_student:
        raise HTTPException(
            status_code=400,
            detail="This email is not registered as a guardian on any student account",
        )

    existing = (
        db.query(Guardian)
        .filter(func.lower(func.trim(Guardian.email)) == clean_email)
        .first()
    )
    if existing:
        raise HTTPException(status_code=400, detail="Guardian account already exists")

    guardian = Guardian(
        email=clean_email,
        full_name=payload.full_name.strip(),
        password_hash=hash_password(payload.password),
    )
    db.add(guardian)
    db.commit()
    db.refresh(guardian)

    token = create_guardian_token(guardian.guardian_id, guardian.email)

    return {
        "success": True,
        "access_token": token,
        "token_type": "bearer",
        "guardian": {
            "guardian_id": str(guardian.guardian_id),
            "email": guardian.email,
            "full_name": guardian.full_name,
        },
        "message": "Guardian account created.",
    }


@router.post("/login")
def guardian_login(payload: GuardianLogin, db: Session = Depends(get_db)):
    clean_email = payload.email.strip().lower()
    guardian = (
        db.query(Guardian)
        .filter(func.lower(func.trim(Guardian.email)) == clean_email)
        .first()
    )

    if not guardian or not verify_password(payload.password, guardian.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password")

    token = create_guardian_token(guardian.guardian_id, guardian.email)

    return {
        "success": True,
        "access_token": token,
        "token_type": "bearer",
        "guardian": {
            "guardian_id": str(guardian.guardian_id),
            "email": guardian.email,
            "full_name": guardian.full_name,
        },
    }


# ============================================================
# SCOPE-GATED READ-ONLY ENDPOINTS
# ============================================================

@router.get("/students")
def list_my_students(
    guardian: Guardian = Depends(get_current_guardian),
    db: Session = Depends(get_db),
):
    students = get_authorized_students(db, guardian.email)
    return {"students": [serialize_student_summary(s) for s in students]}


@router.get("/dashboard/{student_id}")
@router.get("/students/{student_id}/progress")
def student_progress(
    student_id: str,
    guardian: Guardian = Depends(get_current_guardian),
    db: Session = Depends(get_db),
):
    try:
        uuid.UUID(str(student_id))
    except (ValueError, AttributeError):
        raise HTTPException(status_code=400, detail="Invalid student_id")

    student = assert_guardian_can_access(db, guardian.email, student_id)

    view = get_guardian_progress_view(db, student)
    topics = view.get("topics", [])

    def _pct(val):
        n = float(val or 0.0)
        return round(n * 100.0, 1) if 0.0 < n <= 1.0 else round(n, 1)

    overall = _pct(view.get("overall_mastery", 0.0))

    # Calculate subject groupings (all aggregated scores in 0-100 scale)
    subjects_map = {}
    normalized_topics = []
    for t in topics:
        pct = _pct(t.get("mastery_score", 0.0))
        norm_t = {**t, "percentage": pct, "score": pct}
        normalized_topics.append(norm_t)
        subj = t.get("subject", "General")
        subjects_map.setdefault(subj, []).append(norm_t)

    subject_progress = [
        {
            "subject": subj,
            "name": subj,
            "average_score": round(sum(item["percentage"] for item in items) / len(items), 1) if items else 0.0,
            "mastery": round(sum(item["percentage"] for item in items) / len(items), 1) if items else 0.0,
            "mastered_topics": len([item for item in items if item["percentage"] >= 85]),
            "total_topics": len(items),
            "topics_count": len(items),
            "topics": items,
            "status": "On Track" if (items and (sum(item["percentage"] for item in items) / len(items)) >= 70) else "Needs Attention",
        }
        for subj, items in subjects_map.items()
    ]

    viva_sessions_count = (
        db.query(VivaSession)
        .filter(VivaSession.student_id == student.student_id)
        .count()
    )

    from app.services.struggle_service import get_top_struggles
    from database.models import MasterySnapshot

    struggles = get_top_struggles(db, student.student_id, top_n=5)

    snapshots = (
        db.query(MasterySnapshot)
        .filter(MasterySnapshot.student_id == student.student_id)
        .order_by(MasterySnapshot.snapshot_at.asc())
        .all()
    )
    timeline_buckets = {}
    for snap in snapshots:
        week_label = snap.snapshot_at.strftime("%d %b") if snap.snapshot_at else "Recent"
        timeline_buckets.setdefault(week_label, []).append(_pct(snap.mastery_score))
    history_timeline = [
        {"week": lbl, "mastery": round(sum(vals) / len(vals), 1)}
        for lbl, vals in list(timeline_buckets.items())[-12:]
    ]

    strongest_subj = max(subject_progress, key=lambda s: s["average_score"])["subject"] if subject_progress else None
    weakest_topic = struggles[0]["topic"] if struggles else None
    ai_insights = (
        {
            "summary": (
                f"{student.full_name} holds an overall mastery of {overall}% across {len(normalized_topics)} tracked topic(s). "
                + (f"Strongest subject: {strongest_subj}. " if strongest_subj else "")
                + (f"Top focus area right now: {weakest_topic}." if weakest_topic else "")
            ).strip(),
            "strongest_subject": strongest_subj,
            "weakest_topic": weakest_topic,
        }
        if normalized_topics
        else None
    )

    return {
        "success": True,
        "read_only": True,
        "student": {
            "student_id": str(student.student_id),
            "full_name": student.full_name,
            "email": student.email,
            "board": student.board or "CBSE",
            "grade": student.grade or "Grade 10",
            "guardian_email": student.guardian_email,
        },
        "overall_stats": {
            "overall_mastery": overall,
            "grade_label": "A" if overall >= 80 else "B" if overall >= 60 else "C" if normalized_topics else "—",
            "tests_completed": view.get("tests_taken", 0),
            "viva_sessions": viva_sessions_count,
            "documents_uploaded": view.get("documents_uploaded", 0),
            "total_topics": len(normalized_topics),
            "mastered_topics": len([t for t in normalized_topics if t["percentage"] >= 85]),
            "proficient_topics": len([t for t in normalized_topics if 70 <= t["percentage"] < 85]),
            "developing_topics": len([t for t in normalized_topics if 50 <= t["percentage"] < 70]),
            "struggling_topics": len([t for t in normalized_topics if t["percentage"] < 50]),
        },
        "subject_progress": subject_progress,
        "topics": normalized_topics,
        "struggles": struggles,
        "history_timeline": history_timeline,
        "ai_insights": ai_insights,
    }
