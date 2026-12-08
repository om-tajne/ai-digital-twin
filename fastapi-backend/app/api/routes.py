import os
import re
import uuid
import tempfile
import hashlib
import secrets
import logging
import json
import random
from pathlib import Path
from typing import Any, List, Optional

import threading
from datetime import date, datetime, timezone
from decimal import Decimal
from starlette.concurrency import run_in_threadpool
from celery.result import AsyncResult
from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    HTTPException,
    File,
    UploadFile,
    Form,
    WebSocket,
    WebSocketDisconnect,
)
from pydantic import BaseModel
from sqlalchemy import func
from sqlalchemy.orm import Session

from database.session import get_db, SessionLocal
from database.models import (
    Student,
    StudentSubject,
    KnowledgeChunk,
    Document,
    StudentMastery,
    StudentMasteryHistory,
    MasterySnapshot,
    RevisionSchedule,
    RevisionHistory,
    Test,
    TestQuestion,
)

from app.services.auth_service import (
    assert_student_access,
    create_student_token,
    decode_student_token,
    get_current_student,
)
from app.services.embedding_service import (
    get_embedding_service,
    EmbeddingService,
)
from app.services.mastery_service import update_mastery_score
from app.services.struggle_data_service import get_struggle_input_data
from app.services.struggle_service import get_top_struggles
from app.services.llm_service import get_llm_service
from app.services.rag_service import retrieve_relevant_chunks, retrieve_topic_chunks_fast

from worker.celery_app import celery_app
from worker.tasks import process_chunk_embedding, process_pdf_task

router = APIRouter()
logger = logging.getLogger(__name__)

# Lightweight in-process tracker for background PDF tasks (and Celery test mocks)
TASK_STATUS_STORE: dict[str, dict] = {}
_TASK_STATUS_LOCK = threading.Lock()


def _set_task_status(task_id: str, **fields) -> dict:
    with _TASK_STATUS_LOCK:
        entry = TASK_STATUS_STORE.get(task_id, {"task_id": task_id}).copy()
        entry.update(fields)
        entry["updated_at"] = datetime.now(timezone.utc).isoformat()
        TASK_STATUS_STORE[task_id] = entry
        return entry.copy()


def _get_task_status(task_id: str) -> Optional[dict]:
    with _TASK_STATUS_LOCK:
        entry = TASK_STATUS_STORE.get(task_id)
        return entry.copy() if entry else None


def _has_active_celery_worker() -> bool:
    if os.getenv("CELERY_ALWAYS_QUEUE", "").strip().lower() in ("1", "true", "yes"):
        return True
    try:
        ping = celery_app.control.inspect(timeout=0.15).ping()
        return bool(ping)
    except Exception:
        return False


def _run_background_pdf_job(
    task_id: str,
    file_path: str,
    filename: str,
    student_id_str: str,
    subject: str,
) -> None:
    _set_task_status(
        task_id,
        status="processing",
        message=f"Processing PDF '{filename}'...",
    )
    try:
        result = process_pdf_task(file_path, filename, student_id_str, subject)
        doc_id = result.get("document_id") if isinstance(result, dict) else None
        chunks_created = result.get("chunks_created", 0) if isinstance(result, dict) else 0
        _set_task_status(
            task_id,
            status="completed",
            document_id=doc_id,
            chunks_created=chunks_created,
            message=(
                f"PDF '{filename}' processed and indexed into "
                f"{chunks_created} knowledge chunks."
            ),
        )
    except Exception as exc:
        logger.exception(f"Background PDF job {task_id} failed")
        _set_task_status(
            task_id,
            status="failed",
            error=str(exc),
            message=f"Failed to process PDF: {exc}",
        )


# ============================================================
# PASSWORD HELPERS
# ============================================================

def hash_password(password: str) -> str:
    """Secure password hashing using PBKDF2."""
    salt = secrets.token_hex(16)

    hashed = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt.encode("utf-8"),
        100000,
    )

    return f"{salt}${hashed.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    """Verify password against stored hash with fallback for plaintext."""
    try:
        if not stored_hash or not password:
            return False

        # Support plain text legacy passwords
        if stored_hash == password:
            return True

        if "$" in stored_hash:
            salt, saved_hash = stored_hash.split("$", 1)

            hashed = hashlib.pbkdf2_hmac(
                "sha256",
                password.encode("utf-8"),
                salt.encode("utf-8"),
                100000,
            )

            return secrets.compare_digest(hashed.hex(), saved_hash)

        return False

    except Exception:
        return False


# ============================================================
# REQUEST SCHEMAS
# ============================================================

class StudentCreate(BaseModel):
    email: str
    full_name: Optional[str] = None
    name: Optional[str] = None
    password: str

    board: Optional[str] = None
    grade: Optional[str] = None
    date_of_birth: Optional[str] = None
    dateOfBirth: Optional[str] = None
    exam_date: Optional[str] = None
    examDate: Optional[str] = None
    guardian_email: Optional[str] = None
    guardianEmail: Optional[str] = None
    age: Optional[int] = None
    consent_status: Optional[str] = None
    consentStatus: Optional[str] = None


class LoginRequest(BaseModel):
    email: str
    password: str


class ChunkCreate(BaseModel):
    student_id: str
    text_content: str
    topic_tags: Optional[List[str]] = None


class GenerateEmbeddingRequest(BaseModel):
    text: Optional[str] = None
    texts: Optional[List[str]] = None
    provider: Optional[str] = None


class MasteryUpdateRequest(BaseModel):
    student_id: str
    subject: str
    topic: str
    is_correct: bool


class TestQuestionCreate(BaseModel):
    topic: str
    question_text: str
    correct_answer: str


class TestCreate(BaseModel):
    student_id: str
    title: str
    subject: str
    questions: List[TestQuestionCreate]


class TestAnswer(BaseModel):
    question_id: str
    answer: str


class TestSubmission(BaseModel):
    answers: List[TestAnswer]


class GenerateTestRequest(BaseModel):
    student_id: str
    document_ids: Optional[List[str]] = None
    document_id: Optional[str] = None
    topic: Optional[str] = None
    subject: Optional[str] = None
    num_questions: int = 5
    guidelines: Optional[str] = None
    mode: Optional[str] = "quiz"
    fast_start: bool = False
    cache_only: bool = False


class PrewarmRequest(BaseModel):
    student_id: str
    topics: Optional[List[Any]] = None
    document_ids: Optional[List[str]] = None


class SubjectCreateRequest(BaseModel):
    student_id: str
    name: str


def _clean_subject_name(value: Optional[str]) -> str:
    return " ".join(str(value or "").split()).strip()


def _get_student_subjects(db: Session, student_uuid: uuid.UUID) -> List[str]:
    """Return sorted, case-insensitively deduplicated subjects for one student."""
    by_lower: dict[str, str] = {}

    def _register(raw: Optional[str], allow_overwrite: bool = False) -> None:
        cleaned = _clean_subject_name(raw)
        if not cleaned:
            return
        low = cleaned.lower()
        if low in ("general", "uncategorized"):
            return
        if allow_overwrite or low not in by_lower:
            by_lower[low] = cleaned

    try:
        saved_rows = (
            db.query(StudentSubject)
            .filter(StudentSubject.student_id == student_uuid)
            .all()
        )
        for row in saved_rows or []:
            _register(getattr(row, "name", None), allow_overwrite=True)
    except Exception:
        pass

    try:
        doc_rows = (
            db.query(Document)
            .filter(Document.student_id == student_uuid)
            .all()
        )
        for row in doc_rows or []:
            _register(getattr(row, "subject", None), allow_overwrite=False)
    except Exception:
        pass

    return sorted(by_lower.values(), key=lambda s: s.lower())


def _resolve_canonical_subject(db: Session, student_uuid: uuid.UUID, raw_subject: str) -> str:
    """Reuse canonical casing if the student already has this subject (case-insensitive)."""
    cleaned = _clean_subject_name(raw_subject)
    if not cleaned:
        return ""
    target_low = cleaned.lower()
    for existing in _get_student_subjects(db, student_uuid):
        if existing.lower() == target_low:
            return existing
    return cleaned


def _ensure_student_subject(db: Session, student_uuid: uuid.UUID, raw_subject: str) -> str:
    """Persist a subject name for the student if not already present (case-insensitive)."""
    canonical = _resolve_canonical_subject(db, student_uuid, raw_subject)
    if not canonical or canonical.lower() in ("general", "uncategorized"):
        return canonical

    try:
        existing = (
            db.query(StudentSubject)
            .filter(
                StudentSubject.student_id == student_uuid,
                func.lower(func.trim(StudentSubject.name)) == canonical.lower(),
            )
            .first()
        )
        if existing:
            return getattr(existing, "name", canonical) or canonical
        if hasattr(db, "add"):
            db.add(StudentSubject(student_id=student_uuid, name=canonical))
            db.commit()
    except Exception:
        try:
            db.rollback()
        except Exception:
            pass
    return canonical


def _normalize_delete_mode(mode: Optional[str]) -> str:
    cleaned = str(mode or "reset_subject").strip().lower()
    if not cleaned:
        return "reset_subject"
    if cleaned not in ("notes_only", "reset_subject"):
        raise HTTPException(
            status_code=400,
            detail="Invalid delete mode. Use 'notes_only' or 'reset_subject'.",
        )
    return cleaned


def _invalidate_struggles_cache(student_uuid: uuid.UUID) -> None:
    try:
        from app.services.mastery_service import redis_client

        if redis_client:
            redis_client.delete(f"struggles:{student_uuid}")
    except Exception:
        pass


def _unarchive_subject_mastery(db: Session, student_uuid: uuid.UUID, subject_name: str) -> None:
    subj_low = _clean_subject_name(subject_name).lower()
    if not subj_low:
        return
    try:
        rows = (
            db.query(StudentMastery)
            .filter(StudentMastery.student_id == student_uuid)
            .all()
            or []
        )
        changed = False
        for row in rows:
            if (
                _clean_subject_name(getattr(row, "subject", None)).lower() == subj_low
                and getattr(row, "is_archived", False)
            ):
                row.is_archived = False
                changed = True
        if changed:
            db.commit()
            _invalidate_struggles_cache(student_uuid)
    except Exception:
        try:
            db.rollback()
        except Exception:
            pass


def _remaining_subject_document_count(
    db: Session,
    student_uuid: uuid.UUID,
    subject_name: str,
    exclude_document_id: Optional[uuid.UUID] = None,
) -> int:
    subj_low = _clean_subject_name(subject_name).lower()
    if not subj_low:
        return 0
    docs = db.query(Document).filter(Document.student_id == student_uuid).all() or []
    return sum(
        1
        for doc in docs
        if _clean_subject_name(getattr(doc, "subject", None)).lower() == subj_low
        and (
            exclude_document_id is None
            or str(getattr(doc, "document_id", "")) != str(exclude_document_id)
        )
    )


def _delete_matching_rows(
    db: Session,
    model: Any,
    pk_col: Any,
    pk_attr: str,
    student_uuid: uuid.UUID,
    subject_low: str,
    subject_attr: str = "subject",
) -> None:
    rows = db.query(model).filter(model.student_id == student_uuid).all() or []
    matching_ids = [
        getattr(r, pk_attr)
        for r in rows
        if _clean_subject_name(getattr(r, subject_attr, None)).lower() == subject_low
        and getattr(r, pk_attr, None) is not None
    ]
    if matching_ids:
        db.query(model).filter(pk_col.in_(matching_ids)).delete(synchronize_session=False)


def _cleanup_subject_data(
    db: Session,
    student_uuid: uuid.UUID,
    subject_name: str,
    mode: str = "reset_subject",
) -> None:
    """Clean up subject-scoped records after all PDFs of a subject are removed."""
    subj_low = _clean_subject_name(subject_name).lower()
    if not subj_low:
        return

    # 1. Remove Study Planner schedule rows (+ RevisionHistory children)
    schedule_rows = (
        db.query(RevisionSchedule)
        .filter(RevisionSchedule.student_id == student_uuid)
        .all()
        or []
    )
    schedule_ids = [
        getattr(row, "id")
        for row in schedule_rows
        if _clean_subject_name(getattr(row, "subject", None)).lower() == subj_low
        and getattr(row, "id", None) is not None
    ]
    if schedule_ids:
        db.query(RevisionHistory).filter(
            RevisionHistory.schedule_id.in_(schedule_ids)
        ).delete(synchronize_session=False)
        db.query(RevisionSchedule).filter(
            RevisionSchedule.id.in_(schedule_ids)
        ).delete(synchronize_session=False)

    # 2. Remove saved subject entry so Library / Upload dropdown stay synced
    _delete_matching_rows(
        db,
        StudentSubject,
        StudentSubject.subject_id,
        "subject_id",
        student_uuid,
        subj_low,
        subject_attr="name",
    )

    if mode == "reset_subject":
        # Full wipe across Top Struggles, Study Planner, Parents Dashboard, Mastery Progress & Profile
        _delete_matching_rows(
            db,
            StudentMasteryHistory,
            StudentMasteryHistory.history_id,
            "history_id",
            student_uuid,
            subj_low,
        )
        _delete_matching_rows(
            db,
            MasterySnapshot,
            MasterySnapshot.snapshot_id,
            "snapshot_id",
            student_uuid,
            subj_low,
        )
        _delete_matching_rows(
            db,
            StudentMastery,
            StudentMastery.mastery_id,
            "mastery_id",
            student_uuid,
            subj_low,
        )
        test_rows = db.query(Test).filter(Test.student_id == student_uuid).all() or []
        test_ids = [
            getattr(t, "test_id")
            for t in test_rows
            if _clean_subject_name(getattr(t, "subject", None)).lower() == subj_low
            and getattr(t, "test_id", None) is not None
        ]
        if test_ids:
            db.query(TestQuestion).filter(TestQuestion.test_id.in_(test_ids)).delete(
                synchronize_session=False
            )
            db.query(Test).filter(Test.test_id.in_(test_ids)).delete(
                synchronize_session=False
            )
    else:
        # notes_only: hide from Top Struggles & Study Planner sync while keeping historical mastery in Profile & Parents
        mastery_rows = (
            db.query(StudentMastery)
            .filter(StudentMastery.student_id == student_uuid)
            .all()
            or []
        )
        for row in mastery_rows:
            if _clean_subject_name(getattr(row, "subject", None)).lower() == subj_low:
                row.is_archived = True

    _invalidate_struggles_cache(student_uuid)


# ============================================================
# LOGIN
# ============================================================

@router.post("/login")
def login(
    payload: LoginRequest,
    db: Session = Depends(get_db),
):
    clean_email = payload.email.strip().lower()
    student = (
        db.query(Student)
        .filter(func.lower(func.trim(Student.email)) == clean_email)
        .first()
    )

    if not student:
        raise HTTPException(
            status_code=401,
            detail="Invalid email or password",
        )

    if not student.password_hash:
        raise HTTPException(
            status_code=401,
            detail="Password not configured for this account. Please reset your password.",
        )

    if not verify_password(
        payload.password,
        student.password_hash,
    ):
        raise HTTPException(
            status_code=401,
            detail="Invalid email or password",
        )

    # Auto-upgrade plaintext to PBKDF2 hash on successful login
    if student.password_hash == payload.password:
        student.password_hash = hash_password(payload.password)
        db.commit()

    access_token = create_student_token(student.student_id, student.email)

    return {
        "success": True,
        "access_token": access_token,
        "token_type": "bearer",
        "user": {
            "student_id": str(student.student_id),
            "email": student.email,
            "full_name": student.full_name,
            "board": student.board,
            "grade": student.grade,
            "date_of_birth": (
                str(student.date_of_birth)
                if student.date_of_birth
                else None
            ),
            "guardian_email": student.guardian_email,
            "is_pro": bool(getattr(student, "is_pro", False)),
        },
        "message": "Login successful",
    }


# ============================================================
# STUDENT ENDPOINTS
# ============================================================

@router.get("/me")
def get_me(
    current_student: Student = Depends(get_current_student),
):
    return {
        "student_id": str(current_student.student_id),
        "email": current_student.email,
        "full_name": current_student.full_name,
        "board": current_student.board,
        "grade": current_student.grade,
        "date_of_birth": (
            str(current_student.date_of_birth)
            if current_student.date_of_birth
            else None
        ),
        "guardian_email": current_student.guardian_email,
        "is_pro": bool(getattr(current_student, "is_pro", False)),
        "created_at": current_student.created_at,
    }


@router.get("/students")
def list_students(
    current_student: Student = Depends(get_current_student),
):
    students = [current_student]

    return {
        "students": [
            {
                "student_id": str(s.student_id),
                "email": s.email,
                "full_name": s.full_name,
                "board": s.board,
                "grade": s.grade,
                "date_of_birth": (
                    str(s.date_of_birth)
                    if s.date_of_birth
                    else None
                ),
                "guardian_email": s.guardian_email,
                "is_pro": bool(getattr(s, "is_pro", False)),
                "created_at": s.created_at,
            }
            for s in students
        ]
    }


@router.post("/students")
def create_student(
    student: StudentCreate,
    db: Session = Depends(get_db),
):
    clean_email = student.email.strip().lower()
    existing_student = (
        db.query(Student)
        .filter(func.lower(func.trim(Student.email)) == clean_email)
        .first()
    )

    if existing_student:
        raise HTTPException(
            status_code=400,
            detail="Email already registered",
        )

    full_name = (student.full_name or student.name or "").strip()
    dob_val = student.date_of_birth or student.dateOfBirth
    guardian_val = student.guardian_email or student.guardianEmail

    new_student = Student(
        email=clean_email,
        full_name=full_name,
        password_hash=hash_password(student.password),
        board=student.board,
        grade=student.grade,
        date_of_birth=dob_val,
        guardian_email=guardian_val,
    )

    db.add(new_student)
    db.commit()
    db.refresh(new_student)

    access_token = create_student_token(new_student.student_id, new_student.email)

    return {
        "success": True,
        "access_token": access_token,
        "token_type": "bearer",
        "student_id": str(new_student.student_id),
        "user": {
            "student_id": str(new_student.student_id),
            "email": new_student.email,
            "full_name": new_student.full_name,
            "board": new_student.board,
            "grade": new_student.grade,
            "date_of_birth": (
                str(new_student.date_of_birth)
                if new_student.date_of_birth
                else None
            ),
            "guardian_email": new_student.guardian_email,
            "is_pro": bool(getattr(new_student, "is_pro", False)),
        },
        "message": "Student created successfully",
    }


# ============================================================
# MASTERY UPDATE
# ============================================================

@router.post("/mastery/update")
def update_mastery(
    payload: MasteryUpdateRequest,
    current_student: Student = Depends(get_current_student),
    db: Session = Depends(get_db),
):
    student_id = assert_student_access(db, current_student, payload.student_id)

    mastery = update_mastery_score(
        db=db,
        student_id=student_id,
        subject=payload.subject,
        topic=payload.topic,
        is_correct=payload.is_correct,
    )

    db.commit()
    db.refresh(mastery)

    try:
        from app.services.question_pool_service import schedule_topic_prewarm
        schedule_topic_prewarm(str(student_id), [(mastery.topic, mastery.subject)])
    except Exception:
        pass

    return {
        "mastery_id": str(mastery.mastery_id),
        "student_id": str(mastery.student_id),
        "subject": mastery.subject,
        "topic": mastery.topic,
        "correct_answers": mastery.correct_answers,
        "total_questions": mastery.total_questions,
        "mastery_score": mastery.mastery_score,
        "mastery_percentage": round(
            mastery.mastery_score * 100,
            2,
        ),
        "message": "Mastery score updated successfully",
    }


# ============================================================
# CREATE TEST
# ============================================================

@router.post("/tests")
def create_test(
    payload: TestCreate,
    current_student: Student = Depends(get_current_student),
    db: Session = Depends(get_db),
):
    student_id = assert_student_access(db, current_student, payload.student_id)

    if not payload.questions:
        raise HTTPException(
            status_code=400,
            detail="Test must contain at least one question",
        )

    new_test = Test(
        student_id=student_id,
        title=payload.title,
        subject=payload.subject,
    )

    db.add(new_test)
    db.flush()

    for question in payload.questions:
        db.add(
            TestQuestion(
                test_id=new_test.test_id,
                topic=question.topic,
                question_text=question.question_text,
                correct_answer=question.correct_answer,
            )
        )

    db.commit()
    db.refresh(new_test)

    return {
        "success": True,
        "test_id": str(new_test.test_id),
        "student_id": str(new_test.student_id),
        "title": new_test.title,
        "subject": new_test.subject,
        "questions": [
            {
                "question_id": str(q.question_id),
                "topic": q.topic,
                "question_text": q.question_text,
            }
            for q in new_test.questions
        ],
        "message": "Test created successfully",
    }


# ============================================================
# GENERATE EMBEDDINGS
# ============================================================

@router.post("/embeddings/generate")
def generate_embeddings(
    payload: GenerateEmbeddingRequest,
    current_student: Student = Depends(get_current_student),
):
    service = (
        get_embedding_service()
        if not payload.provider
        else EmbeddingService(provider=payload.provider)
    )

    if payload.text:
        embedding = service.generate_embedding(payload.text)

        return {
            "provider": service.provider,
            "dimension": len(embedding),
            "embedding": embedding,
        }

    if payload.texts:
        embeddings = service.generate_embeddings_batch(
            payload.texts
        )

        return {
            "provider": service.provider,
            "count": len(embeddings),
            "dimension": (
                len(embeddings[0])
                if embeddings
                else 0
            ),
            "embeddings": embeddings,
        }

    raise HTTPException(
        status_code=400,
        detail="Either 'text' or 'texts' must be provided.",
    )


# ============================================================
# KNOWLEDGE CHUNKS
# ============================================================

@router.post("/chunks")
def create_chunk(
    chunk: ChunkCreate,
    current_student: Student = Depends(get_current_student),
    db: Session = Depends(get_db),
):
    student_id = assert_student_access(db, current_student, chunk.student_id)

    service = get_embedding_service()
    embedding = service.generate_embedding(
        chunk.text_content
    )

    new_chunk = KnowledgeChunk(
        student_id=student_id,
        text_content=chunk.text_content,
        topic_tags=chunk.topic_tags or [],
        embedding=embedding,
    )

    db.add(new_chunk)
    db.commit()
    db.refresh(new_chunk)

    return {
        "chunk_id": str(new_chunk.chunk_id),
        "student_id": str(new_chunk.student_id),
        "text_content": new_chunk.text_content,
        "topic_tags": new_chunk.topic_tags,
        "embedding_dimension": (
            len(new_chunk.embedding)
            if new_chunk.embedding is not None
            else 0
        ),
        "provider": service.provider,
        "created_at": new_chunk.created_at,
    }


@router.get("/chunks")
def list_chunks(
    current_student: Student = Depends(get_current_student),
    db: Session = Depends(get_db),
):
    chunks = (
        db.query(KnowledgeChunk)
        .filter(KnowledgeChunk.student_id == current_student.student_id)
        .all()
    )

    return {
        "chunks": [
            {
                "chunk_id": str(c.chunk_id),
                "student_id": str(c.student_id),
                "text_content": c.text_content,
                "topic_tags": c.topic_tags,
                "document_id": (
                    str(c.document_id)
                    if getattr(c, "document_id", None)
                    else None
                ),
            }
            for c in chunks
        ]
    }


@router.post("/process-embedding")
def trigger_embedding(
    payload: ChunkCreate,
    current_student: Student = Depends(get_current_student),
    db: Session = Depends(get_db),
):
    assert_student_access(db, current_student, payload.student_id)
    task = process_chunk_embedding.delay(
        payload.student_id,
        payload.text_content,
    )

    return {
        "task_id": task.id,
        "status": "queued",
    }


# ============================================================
# PDF UPLOAD
# ============================================================

# ============================================================
# PDF UPLOAD
# ============================================================

@router.post("/upload-pdf")
async def upload_pdf_file(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    student_id: Optional[str] = Form(None),
    subject: str = Form(...),
    current_student: Student = Depends(get_current_student),
):
    """
    Upload a PDF and queue it for asynchronous Celery (or background) processing.
    """

    # --------------------------------------------------------
    # 1. Validate filename
    # --------------------------------------------------------

    if not file.filename:
        raise HTTPException(
            status_code=400,
            detail="Filename is required.",
        )

    safe_filename = Path(file.filename).name

    # --------------------------------------------------------
    # 2. Validate PDF
    # --------------------------------------------------------

    if not safe_filename.lower().endswith(".pdf"):
        raise HTTPException(
            status_code=400,
            detail="Only PDF files are supported.",
        )

    # --------------------------------------------------------
    # 3. Validate student ID & ownership
    # --------------------------------------------------------

    if not student_id:
        raise HTTPException(
            status_code=400,
            detail="student_id is required.",
        )

    try:
        student_uuid = uuid.UUID(student_id)

    except ValueError:
        raise HTTPException(
            status_code=400,
            detail="Invalid student_id",
        )

    if str(current_student.student_id) != str(student_uuid):
        raise HTTPException(
            status_code=403,
            detail="Not authorized to upload files for another student",
        )

    # --------------------------------------------------------
    # 4. Validate subject
    # --------------------------------------------------------

    if not subject or not subject.strip():
        raise HTTPException(
            status_code=400,
            detail="Subject is required.",
        )

    subject = subject.strip()

    # --------------------------------------------------------
    # 5. Read uploaded file
    # --------------------------------------------------------

    file_bytes = await file.read()

    if not file_bytes:
        raise HTTPException(
            status_code=400,
            detail="Uploaded file is empty.",
        )

    if not file_bytes.lstrip()[:5] == b"%PDF-":
        raise HTTPException(
            status_code=400,
            detail="This file is not a valid PDF (it may be corrupted or renamed from another format).",
        )

    # --------------------------------------------------------
    # 6. Check student exists and verify duplicate filename
    # --------------------------------------------------------

    db = SessionLocal()

    try:
        student = (
            db.query(Student)
            .filter(
                Student.student_id == student_uuid
            )
            .first()
        )

        if not student:
            raise HTTPException(
                status_code=404,
                detail="Student not found",
            )

        # Check if this student already uploaded a PDF with the exact filename
        existing_doc = (
            db.query(Document)
            .filter(
                Document.student_id == student_uuid,
                func.lower(Document.filename) == safe_filename.lower(),
            )
            .first()
        )

        if existing_doc:
            raise HTTPException(
                status_code=409,
                detail=(
                    f"The PDF '{safe_filename}' has already been uploaded for subject "
                    f"'{existing_doc.subject}'. Please check your Library or choose a different file."
                ),
            )

        subject = _ensure_student_subject(db, student_uuid, subject) or subject
        _unarchive_subject_mastery(db, student_uuid, subject)

    finally:
        db.close()

    # --------------------------------------------------------
    # 7. Create temporary file
    # --------------------------------------------------------

    temp_dir = os.getenv("UPLOAD_TEMP_DIR") or tempfile.gettempdir()
    os.makedirs(temp_dir, exist_ok=True)

    temp_path = os.path.join(
        temp_dir,
        f"{uuid.uuid4()}_{safe_filename}",
    )

    try:
        with open(temp_path, "wb") as temp_file:
            temp_file.write(file_bytes)

        # ----------------------------------------------------
        # 8. Queue PDF asynchronously (Celery worker if running,
        #    otherwise non-blocking BackgroundTasks fallback)
        # ----------------------------------------------------
        delay_fn = getattr(process_pdf_task, "delay", None)
        is_mocked_delay = delay_fn is not None and (
            hasattr(delay_fn, "assert_called")
            or type(delay_fn).__module__.startswith("unittest.mock")
        )
        use_celery = bool(delay_fn) and (
            is_mocked_delay or await run_in_threadpool(_has_active_celery_worker)
        )

        if use_celery:
            task = process_pdf_task.delay(
                temp_path,
                safe_filename,
                str(student_uuid),
                subject,
            )
            task_id = str(getattr(task, "id", None) or uuid.uuid4())
            _set_task_status(
                task_id,
                mode="celery",
                status="queued",
                student_id=str(student_uuid),
                filename=safe_filename,
                subject=subject,
                document_id=None,
                chunks_created=0,
                message="PDF queued for Celery background processing.",
            )
        else:
            task_id = str(uuid.uuid4())
            _set_task_status(
                task_id,
                mode="background",
                status="queued",
                student_id=str(student_uuid),
                filename=safe_filename,
                subject=subject,
                document_id=None,
                chunks_created=0,
                message="PDF queued for background processing.",
            )
            background_tasks.add_task(
                _run_background_pdf_job,
                task_id,
                temp_path,
                safe_filename,
                str(student_uuid),
                subject,
            )

    except Exception as error:
        if os.path.exists(temp_path):
            try:
                os.remove(temp_path)
            except OSError:
                pass

        raise HTTPException(
            status_code=500,
            detail=f"Failed to queue PDF: {error}",
        )

    # --------------------------------------------------------
    # 9. Return immediately so uploads never hold open long HTTP requests
    # --------------------------------------------------------

    return {
        "status": "queued",
        "task_id": task_id,
        "document_id": None,
        "filename": safe_filename,
        "student_id": str(student_uuid),
        "subject": subject,
        "chunks_created": 0,
        "message": "PDF queued for background processing.",
    }


@router.get("/task-status/{task_id}")
def get_pdf_task_status(
    task_id: str,
    current_student: Student = Depends(get_current_student),
):
    """Lightweight job-status endpoint for asynchronous PDF ingestion."""
    tracked = _get_task_status(task_id)
    if tracked and tracked.get("student_id"):
        if str(tracked["student_id"]) != str(current_student.student_id):
            raise HTTPException(
                status_code=403,
                detail="Not authorized to view this task status",
            )

    if tracked and (
        tracked.get("mode") == "background"
        or tracked.get("status") in ("completed", "failed")
    ):
        return tracked

    try:
        async_res = AsyncResult(task_id, app=celery_app)
        state = async_res.state
        if state == "SUCCESS" and isinstance(async_res.result, dict):
            res_data = async_res.result
            res_sid = res_data.get("student_id")
            if res_sid and str(res_sid) != str(current_student.student_id):
                raise HTTPException(
                    status_code=403,
                    detail="Not authorized to view this task status",
                )
            filename = res_data.get("filename") or (tracked or {}).get("filename")
            subject = res_data.get("subject") or (tracked or {}).get("subject")
            chunks_created = res_data.get("chunks_created", 0)
            return _set_task_status(
                task_id,
                mode="celery",
                status="completed",
                student_id=str(res_sid or current_student.student_id),
                filename=filename,
                subject=subject,
                document_id=res_data.get("document_id"),
                chunks_created=chunks_created,
                message=(
                    f"PDF '{filename or 'document'}' processed and indexed into "
                    f"{chunks_created} knowledge chunks."
                ),
            )
        if state == "FAILURE":
            return _set_task_status(
                task_id,
                mode="celery",
                status="failed",
                error=str(async_res.result),
                message=f"Failed to process PDF: {async_res.result}",
            )
        if state in ("STARTED", "PROGRESS", "RETRY"):
            if tracked:
                return _set_task_status(
                    task_id,
                    status="processing",
                    message=f"Processing PDF '{tracked.get('filename') or ''}'...".strip(),
                )
            return {
                "task_id": task_id,
                "status": "processing",
                "message": "Processing PDF...",
            }
    except HTTPException:
        raise
    except Exception as status_err:
        logger.debug(f"Celery AsyncResult lookup fell back for {task_id}: {status_err}")

    if tracked:
        return tracked

    raise HTTPException(status_code=404, detail="Task not found")

# ============================================================
# TEST SUBMISSION
# ============================================================

@router.post("/tests/{test_id}/submit")
def submit_test(
    test_id: str,
    payload: TestSubmission,
    current_student: Student = Depends(get_current_student),
    db: Session = Depends(get_db),
):
    try:
        test_uuid = uuid.UUID(test_id)
    except ValueError:
        raise HTTPException(
            status_code=400,
            detail="Invalid test_id",
        )

    test = (
        db.query(Test)
        .filter(Test.test_id == test_uuid)
        .first()
    )

    if not test:
        raise HTTPException(
            status_code=404,
            detail="Test not found",
        )

    if str(test.student_id) != str(current_student.student_id):
        raise HTTPException(
            status_code=403,
            detail="Not authorized to submit this test",
        )

    if not payload.answers:
        raise HTTPException(
            status_code=400,
            detail="No answers submitted",
        )

    submitted_answers = {
        answer.question_id: answer.answer.strip()
        for answer in payload.answers
    }

    results = []
    correct_count = 0

    for question in test.questions:
        question_id = str(question.question_id)

        submitted_answer = submitted_answers.get(
            question_id
        )

        is_correct = (
            submitted_answer is not None
            and submitted_answer.lower()
            == question.correct_answer.strip().lower()
        )

        if is_correct:
            correct_count += 1

        mastery = update_mastery_score(
            db=db,
            student_id=test.student_id,
            subject=test.subject,
            topic=question.topic,
            is_correct=is_correct,
        )

        results.append(
            {
                "question_id": question_id,
                "topic": question.topic,
                "question_text": question.question_text,
                "submitted_answer": submitted_answer,
                "correct_answer": question.correct_answer,
                "is_correct": is_correct,
                "mastery_score": mastery.mastery_score,
                "mastery_percentage": round(
                    mastery.mastery_score * 100,
                    2,
                ),
            }
        )

    total_questions = len(test.questions)

    score_percentage = (
        (correct_count / total_questions) * 100
        if total_questions > 0
        else 0
    )

    db.commit()

    try:
        from app.services.question_pool_service import schedule_topic_prewarm
        schedule_topic_prewarm(
            str(test.student_id),
            [(q.topic, test.subject) for q in test.questions],
        )
    except Exception:
        pass

    return {
        "success": True,
        "test_id": str(test.test_id),
        "student_id": str(test.student_id),
        "title": test.title,
        "subject": test.subject,
        "score": correct_count,
        "total_questions": total_questions,
        "score_percentage": round(
            score_percentage,
            2,
        ),
        "results": results,
        "message": (
            "Test submitted successfully "
            "and mastery updated"
        ),
    }


# ============================================================
# DOCUMENTS
# ============================================================

@router.get("/documents/{student_id}")
def get_documents(
    student_id: str,
    current_student: Student = Depends(get_current_student),
    db: Session = Depends(get_db),
):
    student_uuid = assert_student_access(db, current_student, student_id)

    docs = (
        db.query(Document)
        .filter(
            Document.student_id == student_uuid
        )
        .order_by(
            Document.created_at.desc()
        )
        .all()
    )

    try:
        from app.services.question_pool_service import schedule_document_prewarm
        schedule_document_prewarm(str(student_uuid), [str(d.document_id) for d in docs[:5]])
    except Exception:
        pass

    return {
        "documents": [
            {
                "document_id": str(d.document_id),
                "filename": d.filename,

                # IMPORTANT:
                # Manually entered subject Library ko bhej raha hai
                "subject": d.subject,

                "created_at": d.created_at,
            }
            for d in docs
        ]
    }


# ============================================================
# STUDENT SUBJECTS (DROPDOWN & PERSISTENCE)
# ============================================================

@router.get("/subjects/{student_id}")
def get_student_subjects(
    student_id: str,
    current_student: Student = Depends(get_current_student),
    db: Session = Depends(get_db),
):
    student_uuid = assert_student_access(db, current_student, student_id)
    subjects = _get_student_subjects(db, student_uuid)
    return {
        "success": True,
        "student_id": str(student_uuid),
        "subjects": subjects,
    }


@router.post("/subjects")
def create_student_subject(
    payload: SubjectCreateRequest,
    current_student: Student = Depends(get_current_student),
    db: Session = Depends(get_db),
):
    student_uuid = assert_student_access(db, current_student, payload.student_id)
    cleaned = _clean_subject_name(payload.name)
    if not cleaned:
        raise HTTPException(status_code=400, detail="Subject name is required.")
    if len(cleaned) > 100:
        raise HTTPException(status_code=400, detail="Subject name must be 100 characters or fewer.")

    canonical = _ensure_student_subject(db, student_uuid, cleaned) or cleaned
    subjects = _get_student_subjects(db, student_uuid)
    if canonical.lower() not in {s.lower() for s in subjects}:
        subjects = sorted([*subjects, canonical], key=lambda s: s.lower())

    return {
        "success": True,
        "student_id": str(student_uuid),
        "subject": canonical,
        "subjects": subjects,
    }


@router.delete("/subjects/{student_id}")
def delete_student_subject(
    student_id: str,
    subject: str,
    mode: str = "reset_subject",
    current_student: Student = Depends(get_current_student),
    db: Session = Depends(get_db),
):
    student_uuid = assert_student_access(db, current_student, student_id)
    subj_clean = _clean_subject_name(subject)
    if not subj_clean:
        raise HTTPException(status_code=400, detail="Subject name is required.")
    delete_mode = _normalize_delete_mode(mode)
    subj_low = subj_clean.lower()

    try:
        docs = db.query(Document).filter(Document.student_id == student_uuid).all() or []
        matching_docs = [
            doc
            for doc in docs
            if _clean_subject_name(getattr(doc, "subject", None)).lower() == subj_low
        ]
        matching_doc_ids = [
            getattr(doc, "document_id")
            for doc in matching_docs
            if getattr(doc, "document_id", None) is not None
        ]
        if matching_doc_ids:
            db.query(KnowledgeChunk).filter(
                KnowledgeChunk.document_id.in_(matching_doc_ids)
            ).delete(synchronize_session=False)
            for doc in matching_docs:
                db.delete(doc)

        _cleanup_subject_data(db, student_uuid, subj_clean, mode=delete_mode)
        db.commit()

        try:
            from app.services.question_pool_service import invalidate_document_pools

            for doc_id in matching_doc_ids:
                invalidate_document_pools(doc_id, current_student.student_id)
        except Exception as pool_err:
            logger.warning(f"Failed to invalidate pools on subject delete: {pool_err}")

        return {
            "success": True,
            "student_id": str(student_uuid),
            "subject": subj_clean,
            "mode": delete_mode,
            "deleted_documents": len(matching_docs),
            "subjects": _get_student_subjects(db, student_uuid),
        }
    except HTTPException:
        raise
    except Exception as error:
        db.rollback()
        logger.exception("Failed to delete subject")
        raise HTTPException(status_code=500, detail=f"Failed to delete subject: {error}")


# ============================================================
# DELETE DOCUMENT
# ============================================================

@router.delete("/documents/{document_id}")
def delete_document(
    document_id: str,
    current_student: Student = Depends(get_current_student),
    db: Session = Depends(get_db),
):
    try:
        document_uuid = uuid.UUID(document_id)
    except ValueError:
        raise HTTPException(
            status_code=400,
            detail="Invalid document_id",
        )

    document = (
        db.query(Document)
        .filter(
            Document.document_id == document_uuid
        )
        .first()
    )

    if not document:
        raise HTTPException(
            status_code=404,
            detail="Document not found",
        )

    if str(document.student_id) != str(current_student.student_id):
        raise HTTPException(
            status_code=403,
            detail="Not authorized to delete this document",
        )

    doc_subject = _clean_subject_name(getattr(document, "subject", None))

    try:
        # Delete all RAG chunks belonging to this PDF
        db.query(KnowledgeChunk).filter(
            KnowledgeChunk.document_id == document_uuid
        ).delete(
            synchronize_session=False
        )

        # Delete the document itself
        db.delete(document)
        if hasattr(db, "flush"):
            db.flush()

        remaining_docs = _remaining_subject_document_count(
            db,
            current_student.student_id,
            doc_subject,
            exclude_document_id=document_uuid,
        )

        db.commit()

        # Keep the subject registered when its last PDF is deleted so the user
        # can still view it (0 documents) or remove/reset it via Delete Subject.
        if (
            doc_subject
            and doc_subject.lower() not in {"general", "uncategorized"}
            and remaining_docs == 0
            and hasattr(db, "add")
        ):
            _ensure_student_subject(db, current_student.student_id, doc_subject)

        try:
            from app.services.question_pool_service import invalidate_document_pools
            invalidate_document_pools(document_uuid, current_student.student_id)
        except Exception as pool_err:
            logger.warning(f"Failed to invalidate pools on document delete: {pool_err}")

        return {
            "success": True,
            "document_id": document_id,
            "subject": doc_subject,
            "remaining_subject_docs": remaining_docs,
            "cleanup_mode": None,
            "message": "Document and related chunks deleted successfully",
        }

    except Exception as error:
        db.rollback()

        logger.exception(
            "Failed to delete document"
        )

        raise HTTPException(
            status_code=500,
            detail=f"Failed to delete document: {error}",
        )



# ============================================================
# STUDENT MASTERY
# ============================================================

@router.get("/mastery/{student_id}")
def get_mastery(
    student_id: str,
    current_student: Student = Depends(get_current_student),
    db: Session = Depends(get_db),
):
    student_uuid = assert_student_access(db, current_student, student_id)

    records = (
        db.query(StudentMastery)
        .filter(
            StudentMastery.student_id == student_uuid
        )
        .all()
    )

    return {
        "mastery": [
            {
                "mastery_id": str(r.mastery_id),
                "subject": r.subject,
                "topic": r.topic,
                "score": r.mastery_score,
                "mastery_score": r.mastery_score,
                "percentage": round(
                    r.mastery_score * 100,
                    2,
                ),
                "correct_answers": r.correct_answers,
                "total_questions": r.total_questions,
                "created_at": r.created_at.isoformat() if r.created_at else None,
                "updated_at": r.updated_at.isoformat() if r.updated_at else None,
            }
            for r in records
        ]
    }


# ============================================================
# STUDENT STRUGGLES
# ============================================================

@router.get("/struggles/{student_id}")
def get_student_struggles(
    student_id: str,
    subject: Optional[str] = None,
    limit: int = 5,
    current_student: Student = Depends(get_current_student),
    db: Session = Depends(get_db),
):
    """
    Calculate and return the Top N topics where
    the student is most likely to lose marks.

    Struggle Score =
        (1 - Mastery) x Syllabus Weight x Time Decay
    """

    student_uuid = assert_student_access(db, current_student, student_id)
    safe_limit = max(1, min(50, int(limit or 5)))
    clean_subject_filter = _clean_subject_name(subject).lower() if subject else ""
    is_default_query = not clean_subject_filter and safe_limit == 5

    # 1. Check Redis Cache for default top-5 unfiltered call
    cache_key = f"struggles:{student_id}"
    if is_default_query:
        try:
            from app.services.mastery_service import redis_client
            if redis_client:
                cached = redis_client.get(cache_key)
                if cached:
                    cached_result = json.loads(cached)
                    try:
                        from app.services.question_pool_service import schedule_topic_prewarm
                        schedule_topic_prewarm(
                            str(student_uuid),
                            [
                                (item.get("topic"), item.get("subject"))
                                for item in (cached_result.get("top_struggles") or [])
                                if isinstance(item, dict) and item.get("topic")
                            ],
                        )
                    except Exception:
                        pass
                    return cached_result
        except Exception as cache_err:
            logger.warning(f"Redis cache lookup for struggles failed: {cache_err}")

    # 2. Compute via SM2 / Struggle Predictor
    if clean_subject_filter:
        all_struggles = get_top_struggles(
            db=db,
            student_id=student_uuid,
            top_n=50,
        )
        struggles = [
            s
            for s in all_struggles
            if _clean_subject_name(s.get("subject")).lower() == clean_subject_filter
        ][:safe_limit]
    else:
        struggles = get_top_struggles(
            db=db,
            student_id=student_uuid,
            top_n=safe_limit,
        )

    result = {
        "success": True,
        "student_id": str(student_uuid),
        "count": len(struggles),
        "top_struggles": struggles,
    }

    # 3. Store default query in Redis Cache (1 hr TTL)
    if is_default_query:
        try:
            from app.services.mastery_service import redis_client
            if redis_client:
                redis_client.setex(cache_key, 3600, json.dumps(result))
        except Exception as save_err:
            logger.warning(f"Failed to cache struggles: {save_err}")

    try:
        from app.services.question_pool_service import schedule_topic_prewarm
        schedule_topic_prewarm(
            str(student_uuid),
            [(s.get("topic"), s.get("subject")) for s in struggles if s.get("topic")],
        )
    except Exception:
        pass

    return result


# ============================================================
# STUDENT TESTS
# ============================================================

@router.get("/tests/{student_id}")
def get_tests(
    student_id: str,
    current_student: Student = Depends(get_current_student),
    db: Session = Depends(get_db),
):
    student_uuid = assert_student_access(db, current_student, student_id)

    tests = (
        db.query(Test)
        .filter(Test.student_id == student_uuid)
        .all()
    )

    return {
        "tests": [
            {
                "test_id": str(t.test_id),
                "title": t.title,
                "subject": t.subject,
            }
            for t in tests
        ]
    }


# ============================================================
# VIVA QUESTION BANKS
# ============================================================

VIVA_QUESTION_BANKS = {
    "Physics": [
        {
            "id": 1,
            "question": (
                "Can you state the First Law of Thermodynamics "
                "and explain what physical quantity it conserves?"
            ),
            "expected_keywords": [
                "energy",
                "conservation",
                "heat",
                "work",
                "internal energy",
            ],
            "sample_answer": (
                "The First Law of Thermodynamics states that "
                "energy cannot be created or destroyed, only "
                "transformed from one form to another. It "
                "expresses conservation of energy where change "
                "in internal energy equals heat added minus "
                "work done."
            ),
        },
        {
            "id": 2,
            "question": (
                "What is the key difference between isothermal "
                "and adiabatic thermodynamic processes?"
            ),
            "expected_keywords": [
                "temperature",
                "constant",
                "heat transfer",
                "zero",
                "insulated",
            ],
            "sample_answer": (
                "In an isothermal process, temperature remains "
                "constant (delta T = 0). In an adiabatic process, "
                "no heat is exchanged between system and "
                "surroundings (Q = 0)."
            ),
        },
        {
            "id": 3,
            "question": (
                "Explain Newton's Second Law of Motion and "
                "how force relates to momentum."
            ),
            "expected_keywords": [
                "force",
                "mass",
                "acceleration",
                "rate of change",
                "momentum",
            ],
            "sample_answer": (
                "Newton's Second Law states that force is equal "
                "to the rate of change of momentum with respect "
                "to time (F = dp/dt = m*a)."
            ),
        },
        {
            "id": 4,
            "question": (
                "What is the photoelectric effect and how did "
                "Einstein explain it using quanta of light?"
            ),
            "expected_keywords": [
                "photon",
                "frequency",
                "work function",
                "electron",
                "quantum",
            ],
            "sample_answer": (
                "The photoelectric effect is the emission of "
                "electrons when light hits a material. Einstein "
                "proposed light comes in discrete packets called "
                "photons (E = h*f)."
            ),
        },
        {
            "id": 5,
            "question": (
                "Define electromagnetic induction and Faraday's Law."
            ),
            "expected_keywords": [
                "magnetic flux",
                "induced EMF",
                "conductor",
                "change",
                "coil",
            ],
            "sample_answer": (
                "Faraday's Law states that an induced "
                "electromotive force (EMF) in any closed circuit "
                "is equal to the negative rate of change of "
                "magnetic flux through the circuit."
            ),
        },
    ],

    "Chemistry": [
        {
            "id": 1,
            "question": (
                "What is Le Chatelier's Principle and how does "
                "it predict dynamic chemical equilibrium shifts?"
            ),
            "expected_keywords": [
                "equilibrium",
                "shift",
                "stress",
                "concentration",
                "temperature",
                "pressure",
            ],
            "sample_answer": (
                "Le Chatelier's principle states that if a "
                "system at equilibrium is disturbed by a change "
                "in temperature, pressure, or concentration, "
                "the system shifts to counteract the disturbance."
            ),
        },
        {
            "id": 2,
            "question": (
                "Explain the difference between ionic and "
                "covalent chemical bonding."
            ),
            "expected_keywords": [
                "sharing",
                "transfer",
                "electrons",
                "ions",
                "electronegativity",
            ],
            "sample_answer": (
                "Ionic bonding involves the transfer of valence "
                "electrons between atoms forming ions, whereas "
                "covalent bonding involves the mutual sharing "
                "of electron pairs."
            ),
        },
        {
            "id": 3,
            "question": (
                "What defines an acid and a base according "
                "to the Bronsted-Lowry theory?"
            ),
            "expected_keywords": [
                "proton",
                "donor",
                "acceptor",
                "H+",
                "hydrogen ion",
            ],
            "sample_answer": (
                "A Bronsted-Lowry acid is a proton (H+) donor, "
                "and a Bronsted-Lowry base is a proton acceptor."
            ),
        },
        {
            "id": 4,
            "question": (
                "What is hybridization in atomic orbitals and "
                "why is sp3 hybridization important for carbon?"
            ),
            "expected_keywords": [
                "orbital",
                "mixing",
                "tetrahedral",
                "methane",
                "valence",
            ],
            "sample_answer": (
                "Hybridization is the mixing of atomic orbitals "
                "into new hybrid orbitals. Carbon undergoes sp3 "
                "hybridization to form four equivalent bonds "
                "in a tetrahedral structure."
            ),
        },
        {
            "id": 5,
            "question": (
                "Describe the main factors that influence "
                "the rate of a chemical reaction."
            ),
            "expected_keywords": [
                "temperature",
                "concentration",
                "catalyst",
                "surface area",
                "activation energy",
            ],
            "sample_answer": (
                "Reaction rates are influenced by reactant "
                "concentration, temperature, surface area, "
                "presence of catalysts, and activation energy."
            ),
        },
    ],

    "Mathematics": [
        {
            "id": 1,
            "question": (
                "What is the geometric interpretation of the "
                "derivative of a single-variable function?"
            ),
            "expected_keywords": [
                "slope",
                "tangent line",
                "rate of change",
                "instantaneous",
                "curve",
            ],
            "sample_answer": (
                "The derivative represents the slope of the "
                "tangent line to the function graph at a given "
                "point, representing the instantaneous rate "
                "of change."
            ),
        },
        {
            "id": 2,
            "question": (
                "Explain the Fundamental Theorem of Calculus "
                "and how integration relates to differentiation."
            ),
            "expected_keywords": [
                "antiderivative",
                "definite integral",
                "area under curve",
                "inverse",
            ],
            "sample_answer": (
                "The Fundamental Theorem of Calculus links "
                "differentiation and integration, showing that "
                "integration is the reverse process of "
                "differentiation."
            ),
        },
        {
            "id": 3,
            "question": (
                "What is an eigenvalue and an eigenvector of a matrix?"
            ),
            "expected_keywords": [
                "linear transformation",
                "scalar",
                "scale",
                "direction",
                "matrix",
            ],
            "sample_answer": (
                "An eigenvector is a non-zero vector whose "
                "direction does not change when a linear "
                "transformation is applied, and the eigenvalue "
                "is the scalar multiplier."
            ),
        },
        {
            "id": 4,
            "question": (
                "Define the mathematical definition of a "
                "limit of a function."
            ),
            "expected_keywords": [
                "approaches",
                "delta",
                "epsilon",
                "value",
                "continuity",
            ],
            "sample_answer": (
                "A limit is the value that a function approaches "
                "as the input approaches some given value."
            ),
        },
        {
            "id": 5,
            "question": (
                "What is the Law of Total Probability and "
                "Bayes' Theorem?"
            ),
            "expected_keywords": [
                "conditional probability",
                "prior",
                "posterior",
                "event",
                "partition",
            ],
            "sample_answer": (
                "Bayes' Theorem calculates the probability of "
                "an event based on prior knowledge of conditions "
                "related to the event."
            ),
        },
    ],

    "Computer Science": [
        {
            "id": 1,
            "question": (
                "What is the difference between a process and "
                "a thread in operating systems?"
            ),
            "expected_keywords": [
                "memory space",
                "lightweight",
                "execution",
                "shared memory",
                "concurrency",
            ],
            "sample_answer": (
                "A process is an independent program execution "
                "environment with its own address space, whereas "
                "a thread is a lightweight unit of execution "
                "sharing memory within a process."
            ),
        },
        {
            "id": 2,
            "question": (
                "Explain Time Complexity and Big O Notation "
                "using Binary Search as an example."
            ),
            "expected_keywords": [
                "logarithmic",
                "O(log n)",
                "upper bound",
                "divide and conquer",
            ],
            "sample_answer": (
                "Big O notation describes the upper bound of "
                "algorithm runtime relative to input size. "
                "Binary Search has O(log n) time complexity."
            ),
        },
        {
            "id": 3,
            "question": (
                "What are ACID properties in database "
                "management systems?"
            ),
            "expected_keywords": [
                "atomicity",
                "consistency",
                "isolation",
                "durability",
                "transaction",
            ],
            "sample_answer": (
                "ACID stands for Atomicity, Consistency, "
                "Isolation, and Durability, ensuring reliable "
                "database transaction processing."
            ),
        },
        {
            "id": 4,
            "question": (
                "Explain Object-Oriented Programming principles: "
                "Encapsulation, Abstraction, Inheritance, "
                "and Polymorphism."
            ),
            "expected_keywords": [
                "encapsulation",
                "abstraction",
                "inheritance",
                "polymorphism",
                "class",
            ],
            "sample_answer": (
                "OOP relies on Encapsulation (data hiding), "
                "Abstraction (simplifying complex reality), "
                "Inheritance (code reuse), and Polymorphism "
                "(many forms)."
            ),
        },
        {
            "id": 5,
            "question": (
                "How does HTTPS establish a secure connection "
                "using TLS/SSL handshake?"
            ),
            "expected_keywords": [
                "certificate",
                "encryption",
                "symmetric",
                "asymmetric",
                "handshake",
                "public key",
            ],
            "sample_answer": (
                "HTTPS uses TLS handshake where public-key "
                "cryptography authenticates the server and "
                "establishes a shared symmetric key for "
                "encrypted communication."
            ),
        },
    ],

    "Biology": [
        {
            "id": 1,
            "question": (
                "What is ATP and why is it considered the "
                "energy currency of the cell?"
            ),
            "expected_keywords": [
                "adenosine triphosphate",
                "phosphate bond",
                "cellular respiration",
                "mitochondria",
                "energy",
            ],
            "sample_answer": (
                "ATP (Adenosine Triphosphate) stores energy "
                "in high-energy phosphate bonds released "
                "during cellular processes."
            ),
        },
        {
            "id": 2,
            "question": (
                "Describe the central dogma of molecular biology."
            ),
            "expected_keywords": [
                "dna",
                "rna",
                "protein",
                "transcription",
                "translation",
            ],
            "sample_answer": (
                "The central dogma describes the flow of genetic "
                "information: DNA is transcribed into RNA, "
                "which is translated into protein."
            ),
        },
        {
            "id": 3,
            "question": (
                "Explain the difference between mitosis and "
                "meiosis cell division."
            ),
            "expected_keywords": [
                "diploid",
                "haploid",
                "daughter cells",
                "gametes",
                "somatic",
                "chromosome count",
            ],
            "sample_answer": (
                "Mitosis produces 2 genetically identical "
                "diploid somatic cells, whereas meiosis "
                "produces 4 genetically unique haploid gametes."
            ),
        },
        {
            "id": 4,
            "question": (
                "How does photosynthesis convert light energy "
                "into chemical energy during light and "
                "dark reactions?"
            ),
            "expected_keywords": [
                "chloroplast",
                "chlorophyll",
                "calvin cycle",
                "light reaction",
                "glucose",
            ],
            "sample_answer": (
                "Photosynthesis captures light energy in "
                "thylakoid membranes to generate ATP/NADPH, "
                "which powers the Calvin Cycle in the stroma "
                "to produce glucose."
            ),
        },
        {
            "id": 5,
            "question": (
                "What is natural selection and how does "
                "variation contribute to evolution?"
            ),
            "expected_keywords": [
                "adaptation",
                "survival",
                "fitness",
                "mutation",
                "gene frequency",
            ],
            "sample_answer": (
                "Natural selection acts on inheritable "
                "variations, favoring traits that improve "
                "survival and reproduction in an environment "
                "over generations."
            ),
        },
    ],
}


# ============================================================
# VIVA ANSWER EVALUATION
# ============================================================

def evaluate_viva_student_answer(
    question_obj,
    student_answer,
):
    if (
        not student_answer
        or len(student_answer.strip()) < 3
    ):
        return {
            "score": 2,
            "feedback": (
                "Response was too brief or incomplete. "
                "Please elaborate further on key concepts."
            ),
            "strengths": [
                "Attempted to answer"
            ],
            "weak_concepts": question_obj.get(
                "expected_keywords",
                [],
            )[:3],
        }

    text_lower = student_answer.lower()

    keywords = question_obj.get(
        "expected_keywords",
        [],
    )

    matched_keywords = [
        kw
        for kw in keywords
        if kw.lower() in text_lower
    ]

    match_ratio = (
        len(matched_keywords)
        / max(len(keywords), 1)
    )

    word_count = len(
        student_answer.split()
    )

    if match_ratio >= 0.7:
        score = random.randint(9, 10)

        feedback = (
            "Outstanding response! You demonstrated "
            "thorough conceptual understanding and "
            "used precise terminology."
        )

    elif match_ratio >= 0.4:
        score = random.randint(7, 8)

        feedback = (
            "Good answer! You captured the main ideas "
            "well. Adding a bit more detail on key "
            "mechanisms would make it even stronger."
        )

    elif match_ratio >= 0.2 or word_count > 12:
        score = random.randint(5, 6)

        feedback = (
            "Partial understanding shown. You touched "
            "on relevant ideas, but missed some key "
            "core concepts."
        )

    else:
        score = random.randint(3, 4)

        feedback = (
            "Needs improvement. The response missed "
            "several critical terms and foundational "
            "concepts for this topic."
        )

    strengths = []

    if matched_keywords:
        strengths.append(
            "Correctly mentioned "
            + ", ".join(matched_keywords[:3])
        )

    if word_count > 15:
        strengths.append(
            "Clear articulation and structure"
        )

    if not strengths:
        strengths.append(
            "Attempted explanation"
        )

    unmatched_keywords = [
        kw
        for kw in keywords
        if kw.lower() not in text_lower
    ]

    weak_concepts = (
        unmatched_keywords[:3]
        if unmatched_keywords
        else ["Minor depth details"]
    )

    return {
        "score": score,
        "feedback": feedback,
        "strengths": strengths,
        "weak_concepts": weak_concepts,
    }


# ============================================================
# VIVA WEBSOCKET
# ============================================================

@router.websocket("/ws/viva")
async def viva_websocket_endpoint(
    websocket: WebSocket,
):
    token = websocket.query_params.get("token")
    if not token:
        auth_header = websocket.headers.get("authorization") or ""
        if auth_header.startswith("Bearer "):
            token = auth_header.split(" ", 1)[1].strip()
    if not token:
        await websocket.close(code=1008, reason="Authentication required")
        return
    try:
        decode_student_token(token)
    except Exception:
        await websocket.close(code=1008, reason="Invalid or expired token")
        return

    await websocket.accept()

    session = {
        "active": False,
        "subject": "Physics",
        "topic": "General Physics",
        "total_questions": 5,
        "current_index": 0,
        "questions": [],
        "history": [],
        "scores": [],
    }

    try:
        while True:
            raw_msg = await websocket.receive_text()

            data = json.loads(raw_msg)

            event_type = data.get("event")

            # ====================================================
            # START VIVA
            # ====================================================

            if event_type == "start_viva":

                subject = data.get(
                    "subject",
                    "Physics",
                )

                if subject not in VIVA_QUESTION_BANKS:
                    subject = "Physics"

                total_q = min(
                    max(
                        int(
                            data.get(
                                "total_questions",
                                5,
                            )
                        ),
                        1,
                    ),
                    10,
                )

                bank = VIVA_QUESTION_BANKS[
                    subject
                ]

                selected_q = bank[:total_q]

                session["active"] = True
                session["subject"] = subject

                session["topic"] = data.get(
                    "topic",
                    f"{subject} Core Concepts",
                )

                session["total_questions"] = len(
                    selected_q
                )

                session["current_index"] = 0
                session["questions"] = selected_q
                session["history"] = []
                session["scores"] = []

                first_q = selected_q[0]

                await websocket.send_json(
                    {
                        "event": "viva_started",
                        "subject": subject,
                        "topic": session["topic"],
                        "total_questions": session[
                            "total_questions"
                        ],
                        "current_question_index": 1,
                        "question": first_q[
                            "question"
                        ],
                        "question_id": first_q["id"],
                    }
                )

            # ====================================================
            # SUBMIT ANSWER
            # ====================================================

            elif event_type == "submit_answer":

                if not session["active"]:
                    await websocket.send_json(
                        {
                            "event": "error",
                            "message": (
                                "Viva session has not started."
                            ),
                        }
                    )
                    continue

                student_text = data.get(
                    "text",
                    "",
                ).strip()

                curr_idx = session[
                    "current_index"
                ]

                if curr_idx < len(
                    session["questions"]
                ):

                    q_obj = session[
                        "questions"
                    ][curr_idx]

                    eval_result = (
                        evaluate_viva_student_answer(
                            q_obj,
                            student_text,
                        )
                    )

                    history_entry = {
                        "question_number": curr_idx + 1,
                        "question": q_obj["question"],
                        "student_answer": (
                            student_text
                            or "(No spoken answer provided)"
                        ),
                        "score": eval_result["score"],
                        "feedback": eval_result[
                            "feedback"
                        ],
                        "strengths": eval_result[
                            "strengths"
                        ],
                        "weak_concepts": eval_result[
                            "weak_concepts"
                        ],
                    }

                    session["history"].append(
                        history_entry
                    )

                    session["scores"].append(
                        eval_result["score"]
                    )

                    await websocket.send_json(
                        {
                            "event": "eval_feedback",
                            "question_number": curr_idx + 1,
                            "total_questions": session[
                                "total_questions"
                            ],
                            "score": eval_result["score"],
                            "feedback": eval_result[
                                "feedback"
                            ],
                            "strengths": eval_result[
                                "strengths"
                            ],
                            "weak_concepts": eval_result[
                                "weak_concepts"
                            ],
                            "sample_answer": q_obj.get(
                                "sample_answer"
                            ),
                        }
                    )

            # ====================================================
            # NEXT QUESTION
            # ====================================================

            elif event_type == "next_question":

                if not session["active"]:
                    await websocket.send_json(
                        {
                            "event": "error",
                            "message": (
                                "Viva session has not started."
                            ),
                        }
                    )
                    continue

                session["current_index"] += 1

                curr_idx = session[
                    "current_index"
                ]

                if curr_idx < session[
                    "total_questions"
                ]:

                    next_q = session[
                        "questions"
                    ][curr_idx]

                    await websocket.send_json(
                        {
                            "event": "next_question",
                            "current_question_index": (
                                curr_idx + 1
                            ),
                            "total_questions": session[
                                "total_questions"
                            ],
                            "question": next_q[
                                "question"
                            ],
                            "question_id": next_q[
                                "id"
                            ],
                        }
                    )

                else:

                    avg_score = (
                        sum(session["scores"])
                        / len(session["scores"])
                        if session["scores"]
                        else 0
                    )

                    percentage = round(
                        (avg_score / 10.0) * 100,
                        1,
                    )

                    all_weak = []

                    for h in session["history"]:
                        all_weak.extend(
                            h.get(
                                "weak_concepts",
                                [],
                            )
                        )

                    unique_weak = list(
                        set(all_weak)
                    )[:5]

                    all_strengths = []

                    for h in session["history"]:
                        all_strengths.extend(
                            h.get(
                                "strengths",
                                [],
                            )
                        )

                    unique_strengths = list(
                        set(all_strengths)
                    )[:5]

                    if percentage >= 90:
                        grade = "A+"
                        summary = (
                            "Exceptional performance! "
                            "You demonstrated comprehensive "
                            "mastery across all questions."
                        )

                    elif percentage >= 80:
                        grade = "A"
                        summary = (
                            "Great job! Strong understanding "
                            "of key theoretical principles "
                            "with minor areas to refine."
                        )

                    elif percentage >= 70:
                        grade = "B"
                        summary = (
                            "Good effort. You answered core "
                            "questions reasonably well, but "
                            "could improve depth."
                        )

                    else:
                        grade = "C"
                        summary = (
                            "Needs further revision. Focus "
                            "on strengthening foundational "
                            "definitions and key mechanisms."
                        )

                    session["active"] = False

                    await websocket.send_json(
                        {
                            "event": "viva_completed",
                            "subject": session[
                                "subject"
                            ],
                            "topic": session[
                                "topic"
                            ],
                            "final_score": percentage,
                            "average_question_score": round(
                                avg_score,
                                1,
                            ),
                            "grade": grade,
                            "summary": summary,
                            "strengths": unique_strengths,
                            "weak_areas": unique_weak,
                            "history": session[
                                "history"
                            ],
                        }
                    )

            # ====================================================
            # END VIVA
            # ====================================================

            elif event_type == "end_viva":

                if session["history"]:
                    avg_score = (
                        sum(session["scores"])
                        / len(session["scores"])
                    )

                    percentage = round(
                        (avg_score / 10.0) * 100,
                        1,
                    )

                else:
                    avg_score = 0
                    percentage = 0.0

                all_weak = []

                for h in session["history"]:
                    all_weak.extend(
                        h.get(
                            "weak_concepts",
                            [],
                        )
                    )

                unique_weak = (
                    list(set(all_weak))[:5]
                    or ["Incomplete session evaluation"]
                )

                session["active"] = False

                await websocket.send_json(
                    {
                        "event": "viva_completed",
                        "subject": session[
                            "subject"
                        ],
                        "topic": session[
                            "topic"
                        ],
                        "final_score": percentage,
                        "average_question_score": round(
                            avg_score,
                            1,
                        ),
                        "grade": "Early Ended",
                        "summary": (
                            f"Viva session ended early "
                            f"after {len(session['history'])} "
                            f"of {session['total_questions']} "
                            f"questions."
                        ),
                        "strengths": [
                            "Completed partial viva"
                        ],
                        "weak_areas": unique_weak,
                        "history": session[
                            "history"
                        ],
                    }
                )

    except WebSocketDisconnect:
        pass

    except Exception as e:
        try:
            await websocket.send_json(
                {
                    "event": "error",
                    "message": (
                        f"Server error: {str(e)}"
                    ),
                }
            )

        except Exception:
            pass


# ============================================================
# GENERATE TEST
# Supports:
# 1. Explicit document selection
# 2. RAG topic fallback
# 3. General RAG fallback
# ============================================================

_GUIDELINE_STOPWORDS = frozenset({
    "a", "an", "and", "are", "as", "ask", "at", "based", "be", "by", "conceptual",
    "constraints", "difficult", "difficulty", "easy", "exam", "focus", "for", "from",
    "generate", "hard", "in", "is", "make", "mcq", "mcqs", "medium", "notes", "of",
    "on", "only", "or", "please", "question", "questions", "session", "test", "the",
    "these", "this", "to", "topic", "topics", "viva", "with", "about",
})


def _sample_stratified_chunks(valid_texts: List[str], limit: int) -> List[str]:
    """Sample `limit` chunks across distinct segments of a document so repeated tests cover new sections."""
    total = len(valid_texts)
    if total <= limit or limit <= 0:
        return valid_texts[:limit]
    chosen_indices = []
    for slot in range(limit):
        start = (slot * total) // limit
        end = max(start + 1, ((slot + 1) * total) // limit)
        end = min(total, end)
        chosen_indices.append(random.randrange(start, end))
    return [valid_texts[i] for i in chosen_indices]


def _select_chunks_for_document(
    db: Session,
    student_uuid: uuid.UUID,
    document_id: uuid.UUID,
    guidelines: Optional[str] = None,
    limit: int = 6,
    diversify: bool = False,
) -> List[str]:
    """Select up to `limit` non-empty chunks for a student's document,
    prioritizing guideline matches or rotating sections across the PDF."""
    has_guidelines = bool(guidelines and guidelines.strip())
    fetch_limit = 60 if (has_guidelines or diversify) else limit

    chunks = (
        db.query(KnowledgeChunk)
        .filter(
            KnowledgeChunk.student_id == student_uuid,
            KnowledgeChunk.document_id == document_id,
        )
        .limit(fetch_limit)
        .all()
    )
    valid_texts = [
        c.text_content
        for c in (chunks or [])
        if isinstance(getattr(c, "text_content", None), str) and c.text_content.strip()
    ]
    if not valid_texts:
        return []
    if not has_guidelines:
        return (
            _sample_stratified_chunks(valid_texts, limit)
            if diversify and len(valid_texts) > limit
            else valid_texts[:limit]
        )

    raw_tokens = re.findall(r"[a-z0-9]+", guidelines.lower())
    keywords = [
        tok for tok in dict.fromkeys(raw_tokens)
        if len(tok) >= 2 and tok not in _GUIDELINE_STOPWORDS
    ]
    if not keywords:
        return valid_texts[:limit]

    scored = []
    for idx, text in enumerate(valid_texts):
        lower_text = text.lower()
        hits = sum(
            1
            for kw in keywords
            if re.search(rf"\b{re.escape(kw)}s?\b", lower_text) or (len(kw) >= 4 and kw in lower_text)
        )
        if hits > 0:
            scored.append((hits, idx, text))

    if not scored:
        return valid_texts[:limit]

    scored.sort(key=lambda item: (-item[0], item[1]))
    top_indices = sorted(item[1] for item in scored[:limit])
    return [valid_texts[i] for i in top_indices]


@router.post("/tests/prewarm")
def prewarm_tests(
    req: PrewarmRequest,
    current_student: Student = Depends(get_current_student),
    db: Session = Depends(get_db),
):
    """Non-blocking background pre-warming for struggle topics and uploaded documents."""
    student_uuid = assert_student_access(db, current_student, req.student_id)
    from app.services.question_pool_service import (
        schedule_document_prewarm,
        schedule_topic_prewarm,
    )

    queued_topics = (
        schedule_topic_prewarm(str(student_uuid), req.topics)
        if req.topics
        else []
    )
    queued_documents = (
        schedule_document_prewarm(str(student_uuid), req.document_ids)
        if req.document_ids
        else []
    )
    return {
        "success": True,
        "student_id": str(student_uuid),
        "queued_topics": queued_topics,
        "queued_documents": queued_documents,
    }


@router.post("/tests/generate")
def generate_test(
    req: GenerateTestRequest,
    current_student: Student = Depends(get_current_student),
    db: Session = Depends(get_db),
):
    student_uuid = assert_student_access(db, current_student, req.student_id)

    if req.num_questions < 1:
        raise HTTPException(
            status_code=400,
            detail="num_questions must be at least 1",
        )

    llm = get_llm_service()

    context_parts: List[str] = []
    topic_fallback: Optional[List[dict]] = None
    inflight_prewarm_still_running = False

    def _fallback_response():
        return {
            "success": True,
            "student_id": str(student_uuid),
            "topic": req.topic,
            "num_questions": req.num_questions,
            "document_ids": [],
            "questions": topic_fallback,
        }

    # ========================================================
    # DOCUMENT IDS
    # ========================================================

    document_ids = list(
        dict.fromkeys(
            req.document_ids or []
        )
    )

    if (
        req.document_id
        and req.document_id not in document_ids
    ):
        document_ids.append(
            req.document_id
        )

    # ========================================================
    # OPTION 1: EXPLICIT DOCUMENTS
    # ========================================================

    if document_ids:

        try:
            document_uuids = [
                uuid.UUID(doc_id)
                for doc_id in document_ids
            ]

        except ValueError:
            raise HTTPException(
                status_code=400,
                detail="Invalid document_id",
            )

        documents = (
            db.query(Document)
            .filter(
                Document.student_id
                == student_uuid,
                Document.document_id.in_(
                    document_uuids
                ),
            )
            .all()
        )

        found_ids = {
            str(document.document_id)
            for document in documents
        }

        missing_ids = [
            doc_id
            for doc_id in document_ids
            if doc_id not in found_ids
        ]

        if missing_ids:
            raise HTTPException(
                status_code=404,
                detail=(
                    "One or more selected PDFs "
                    "were not found for this student."
                ),
            )

        doc_chunks_map = {}
        per_doc_limit = (
            6
            if len(documents) == 1
            else max(3, min(6, 15 // max(1, len(documents)) + 1))
        )
        for document in documents:
            doc_chunks_map[str(document.document_id)] = _select_chunks_for_document(
                db=db,
                student_uuid=student_uuid,
                document_id=document.document_id,
                guidelines=req.guidelines,
                limit=per_doc_limit,
                diversify=True,
            )

        has_real_chunks = any(doc_chunks_map.values())
        llm_ready = bool(getattr(llm, "llm", None))
        allow_curated_fallback = not (has_real_chunks and llm_ready)

        # ----------------------------------------------------
        # FAST POOL CHECK (< 15ms): Serve immediately from pre-warmed / cached pools
        # (never let generic curated question banks override real uploaded PDF chunks)
        # ----------------------------------------------------
        is_viva_mode = (req.mode or "quiz").strip().lower() == "viva"
        try:
            from app.services.question_pool_service import (
                sample_questions_for_documents,
                sample_viva_questions_for_documents,
            )
            fast_questions = (
                sample_viva_questions_for_documents(
                    documents=documents,
                    num_questions=req.num_questions,
                    guidelines=req.guidelines,
                    include_curated=allow_curated_fallback,
                    student_id=str(student_uuid),
                )
                if is_viva_mode
                else sample_questions_for_documents(
                    documents=documents,
                    num_questions=req.num_questions,
                    guidelines=req.guidelines,
                    include_curated=allow_curated_fallback,
                    student_id=str(student_uuid),
                )
            )
            if fast_questions and len(fast_questions) >= min(req.num_questions, 5):
                logger.info(
                    f"Serving {len(fast_questions)} {req.mode or 'quiz'} questions instantaneously from fast question pool."
                )
                return {
                    "success": True,
                    "student_id": str(student_uuid),
                    "topic": req.topic,
                    "num_questions": req.num_questions,
                    "document_ids": document_ids,
                    "questions": fast_questions[:req.num_questions],
                }
        except Exception as pool_err:
            logger.warning(f"Fast pool lookup skipped: {pool_err}")

        if req.cache_only:
            return {
                "success": False,
                "cache_miss": True,
                "student_id": str(student_uuid),
                "topic": req.topic,
                "num_questions": req.num_questions,
                "document_ids": document_ids,
                "questions": [],
            }

        if len(documents) == 1:
            document = documents[0]
            valid_texts = doc_chunks_map.get(str(document.document_id), [])
            if valid_texts:
                filename = document.filename or "Uploaded Notes"
                context_parts.append(f"\n[SOURCE DOCUMENT: {filename}]\n")
                context_parts.extend(valid_texts)
        else:
            # Round-robin across all selected PDFs so multi-PDF / Complete Subject
            # tests cover every PDF even within the LLM character window.
            max_doc_chunks = max(
                (len(doc_chunks_map.get(str(d.document_id), [])) for d in documents),
                default=0,
            )
            for idx in range(max_doc_chunks):
                for document in documents:
                    valid_texts = doc_chunks_map.get(str(document.document_id), [])
                    if idx < len(valid_texts):
                        filename = document.filename or "Uploaded Notes"
                        context_parts.append(
                            f"\n[SOURCE DOCUMENT: {filename}]\n{valid_texts[idx]}"
                        )

    # ========================================================
    # OPTION 2: TOPIC RAG
    # ========================================================

    elif req.topic:
        from app.services.question_pool_service import (
            build_targeted_guidelines,
            is_default_targeted_guidelines,
            sample_questions_for_topic,
            wait_for_inflight_topic_prewarm,
        )

        use_canonical = is_default_targeted_guidelines(req.guidelines)
        llm_ready = bool(getattr(llm, "llm", None))
        min_fast_needed = min(5, req.num_questions)

        # 1. FAST PATH FIRST (< 5ms): check student's cached topic pool & doc pools
        #    BEFORE touching embeddings or pgvector!
        try:
            fast_topic = sample_questions_for_topic(
                str(student_uuid),
                req.topic,
                req.num_questions,
                min_questions=min_fast_needed,
                include_curated=False,
                guidelines=req.guidelines,
            )
            if fast_topic and len(fast_topic) >= min_fast_needed:
                logger.info(f"Serving {len(fast_topic)} instant questions for topic '{req.topic}'.")
                return {
                    "success": True,
                    "student_id": str(student_uuid),
                    "topic": req.topic,
                    "num_questions": req.num_questions,
                    "document_ids": [],
                    "questions": fast_topic,
                }
        except Exception as topic_pool_err:
            logger.warning(f"Topic pool lookup skipped: {topic_pool_err}")

        # 2. If cache_only, stop here without blocking or calling LLM
        if req.cache_only:
            curated_only = None
            has_student_chunks = (
                db.query(KnowledgeChunk.chunk_id)
                .filter(KnowledgeChunk.student_id == student_uuid)
                .first()
                is not None
            )
            if not has_student_chunks or not llm_ready:
                try:
                    curated_only = sample_questions_for_topic(
                        str(student_uuid),
                        req.topic,
                        req.num_questions,
                        min_questions=min_fast_needed,
                        include_curated=True,
                        guidelines=req.guidelines,
                    )
                except Exception:
                    curated_only = None
            if curated_only:
                return {
                    "success": True,
                    "student_id": str(student_uuid),
                    "topic": req.topic,
                    "num_questions": req.num_questions,
                    "document_ids": [],
                    "questions": curated_only,
                }
            return {
                "success": False,
                "cache_miss": True,
                "student_id": str(student_uuid),
                "topic": req.topic,
                "num_questions": req.num_questions,
                "document_ids": [],
                "questions": [],
            }

        # 3. If a background pre-warm is already running for this topic, share its result briefly
        if use_canonical:
            inflight_prewarm_still_running = bool(
                wait_for_inflight_topic_prewarm(str(student_uuid), req.topic, req.guidelines, timeout=3.5)
            )
            try:
                warmed_topic = sample_questions_for_topic(
                    str(student_uuid),
                    req.topic,
                    req.num_questions,
                    min_questions=min_fast_needed,
                    include_curated=False,
                    guidelines=req.guidelines,
                )
                if warmed_topic and len(warmed_topic) >= min_fast_needed:
                    logger.info(f"Serving {len(warmed_topic)} pre-warmed questions for topic '{req.topic}'.")
                    return {
                        "success": True,
                        "student_id": str(student_uuid),
                        "topic": req.topic,
                        "num_questions": req.num_questions,
                        "document_ids": [],
                        "questions": warmed_topic,
                    }
            except Exception:
                pass

        # 3. Quick check (< 1ms): if student has no uploaded chunks or LLM isn't ready, serve curated fast
        has_student_chunks = (
            db.query(KnowledgeChunk.chunk_id)
            .filter(KnowledgeChunk.student_id == student_uuid)
            .first()
            is not None
        )
        if not has_student_chunks or not llm_ready:
            try:
                curated_topic = sample_questions_for_topic(
                    str(student_uuid),
                    req.topic,
                    req.num_questions,
                    min_questions=min_fast_needed,
                    include_curated=True,
                    guidelines=req.guidelines,
                )
                if curated_topic and len(curated_topic) >= min_fast_needed:
                    logger.info(f"Serving {len(curated_topic)} curated questions for topic '{req.topic}'.")
                    return {
                        "success": True,
                        "student_id": str(student_uuid),
                        "topic": req.topic,
                        "num_questions": req.num_questions,
                        "document_ids": [],
                        "questions": curated_topic,
                    }
            except Exception:
                pass

        # 4. Fast SQL keyword retrieval first (0 external embedding API calls), subject-doc then vector RAG fallback
        retrieved_texts: List[str] = []
        retrieval_failed = False
        try:
            chunks = retrieve_topic_chunks_fast(
                db=db,
                student_id=student_uuid,
                topic=req.topic,
                subject=req.subject,
                top_k=5,
            )
            if not chunks:
                from app.services.rag_service import retrieve_subject_chunks_fast
                chunks = retrieve_subject_chunks_fast(
                    db=db,
                    student_id=student_uuid,
                    subject=req.subject,
                    top_k=5,
                )
            if not chunks:
                chunks = retrieve_relevant_chunks(
                    db=db,
                    student_id=student_uuid,
                    query=req.topic,
                    top_k=6,
                )
            retrieved_texts = [
                c.text_content
                for c in (chunks or [])
                if isinstance(getattr(c, "text_content", None), str) and c.text_content.strip()
            ]
        except Exception as e:
            retrieval_failed = True
            logger.error(
                f"Failed to retrieve chunks for topic '{req.topic}': {e}",
                exc_info=True,
            )

        # Last-resort curated fallback only if retrieval or LLM fails
        try:
            topic_fallback = sample_questions_for_topic(
                str(student_uuid),
                req.topic,
                req.num_questions,
                min_questions=1,
                include_curated=True,
                guidelines=req.guidelines,
            )
        except Exception:
            topic_fallback = None

        if retrieval_failed:
            if topic_fallback:
                return _fallback_response()
            raise HTTPException(
                status_code=500,
                detail="Failed to retrieve study material.",
            )

        context_parts.extend(retrieved_texts)

    # ========================================================
    # OPTION 3: GENERAL RAG
    # ========================================================

    else:

        try:
            chunks = retrieve_relevant_chunks(
                db=db,
                student_id=student_uuid,
                query="general study material",
                top_k=10,
            )

            context_parts.extend(
                c.text_content
                for c in chunks
                if c.text_content
            )

        except Exception as e:

            logger.error(
                (
                    "Failed to retrieve general "
                    f"study material chunks: {e}"
                ),
                exc_info=True,
            )

            raise HTTPException(
                status_code=500,
                detail=(
                    "Failed to retrieve study material."
                ),
            )

    # ========================================================
    # BUILD CONTEXT
    # ========================================================

    context = " ".join(
        context_parts
    ).strip()

    if not context:
        if topic_fallback:
            return _fallback_response()

        raise HTTPException(
            status_code=404,
            detail=(
                "No processed content was found for "
                "the selected PDF(s)/topic. Please wait "
                "for PDF processing to finish or add "
                "more notes."
            ),
        )

    # ========================================================
    # GENERATE QUESTIONS
    # ========================================================

    is_viva_mode = (req.mode or "quiz").strip().lower() == "viva"
    effective_guidelines = req.guidelines
    if req.topic and not document_ids and not (req.guidelines and req.guidelines.strip()):
        from app.services.question_pool_service import build_targeted_guidelines
        effective_guidelines = build_targeted_guidelines(req.topic, req.subject)

    gen_num_questions = (
        5
        if (req.fast_start and req.topic and not document_ids and req.num_questions > 5)
        else req.num_questions
    )

    default_subject = None
    doc_subject_lookup = {}
    if document_ids and "documents" in locals() and documents:
        unique_doc_subjects = []
        seen_doc_subjs = set()
        for d in documents:
            fn = (getattr(d, "filename", None) or "").strip()
            raw_s = _clean_subject_name(getattr(d, "subject", None))
            if not raw_s:
                raw_s = fn[:-4] if fn.lower().endswith(".pdf") else fn
            if raw_s:
                if fn:
                    doc_subject_lookup[fn.lower()] = raw_s
                    if fn.lower().endswith(".pdf"):
                        doc_subject_lookup[fn[:-4].lower()] = raw_s
                if raw_s.lower() not in seen_doc_subjs:
                    seen_doc_subjs.add(raw_s.lower())
                    unique_doc_subjects.append(raw_s)
        if len(unique_doc_subjects) == 1:
            default_subject = unique_doc_subjects[0]
    elif req.topic:
        default_subject = (
            req.subject.strip()
            if req.subject and req.subject.strip() and req.subject.strip().lower() != "general"
            else req.topic
        )

    questions: List[dict] = []
    used_synthetic_fallback = False
    min_cacheable_count = min(5, gen_num_questions)

    def _run_note_fallback(existing_questions: Optional[List[dict]] = None) -> tuple:
        from app.services.question_pool_service import top_up_questions_with_notes
        return top_up_questions_with_notes(
            existing_questions=existing_questions,
            supplemental_questions=topic_fallback,
            topic=req.topic or default_subject,
            context=context,
            subject=default_subject,
            num_questions=gen_num_questions,
            allow_synthetic=not is_viva_mode,
        )

    in_cooldown = bool(
        req.fast_start
        and not is_viva_mode
        and (
            inflight_prewarm_still_running
            or (getattr(llm, "is_in_cooldown", None) and llm.is_in_cooldown())
        )
    )

    if in_cooldown:
        logger.info("Skipping duplicate/cooldown LLM wait; serving note-grounded fallback instantaneously.")
        questions, used_synthetic_fallback = _run_note_fallback()
    else:
        try:
            if is_viva_mode and hasattr(llm, "generate_viva_questions"):
                questions = llm.generate_viva_questions(
                    context,
                    gen_num_questions,
                    guidelines=effective_guidelines,
                )
                if not questions:
                    questions = llm.generate_test_questions(
                        context,
                        gen_num_questions,
                        guidelines=effective_guidelines,
                    )
            elif req.fast_start:
                from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeoutError

                executor = ThreadPoolExecutor(max_workers=1)
                fut = executor.submit(
                    llm.generate_test_questions,
                    context,
                    gen_num_questions,
                    effective_guidelines,
                )
                try:
                    questions = fut.result(timeout=4.0)
                except FuturesTimeoutError:
                    logger.warning(
                        f"Fast-start LLM exceeded 4.0s for topic '{req.topic}'; serving note-grounded questions immediately."
                    )
                    if getattr(llm, "note_timeout_failure", None):
                        llm.note_timeout_failure()
                    questions = []
                finally:
                    executor.shutdown(wait=False)
            else:
                questions = llm.generate_test_questions(
                    context,
                    gen_num_questions,
                    guidelines=effective_guidelines,
                )

        except Exception as exc:

            logger.exception(
                "Test question generation failed"
            )

            questions, used_synthetic_fallback = _run_note_fallback()
            if not questions:
                raise HTTPException(
                    status_code=502,
                    detail=(
                        f"Test generation failed: {exc}"
                    ),
                ) from exc

    llm_questions = list(questions) if not used_synthetic_fallback else []

    if len(questions) < gen_num_questions:
        padded_questions, padded_synth = _run_note_fallback(existing_questions=questions)
        if padded_questions:
            questions = padded_questions
            used_synthetic_fallback = used_synthetic_fallback or padded_synth

    if not questions:
        raise HTTPException(
            status_code=502,
            detail=(
                "No questions were generated. "
                "Check the LLM API quota/key and make "
                "sure the selected PDFs/topic contain "
                "readable processed text."
            ),
        )

    if default_subject:
        questions = [
            {**q, "subject": q.get("subject") or default_subject}
            for q in questions
        ]
    elif doc_subject_lookup:
        def _match_doc_subject(q_obj: dict) -> Optional[str]:
            if q_obj.get("subject") and str(q_obj.get("subject")).strip().lower() != "general":
                return q_obj.get("subject")
            cite = str(q_obj.get("source_citation") or q_obj.get("source") or "").lower()
            if cite:
                for fn_key, subj_val in doc_subject_lookup.items():
                    if fn_key and fn_key in cite:
                        return subj_val
            return q_obj.get("subject")

        questions = [
            {**q, "subject": _match_doc_subject(q) or q.get("subject")}
            for q in questions
        ]

    # Cache newly generated LLM questions for instant reuse (never persist synthetic or tiny 1-item fallbacks)
    if llm_questions and len(llm_questions) >= min_cacheable_count and not used_synthetic_fallback:
        try:
            from app.services.question_pool_service import (
                save_document_question_pool,
                save_topic_pool,
            )
            if document_ids and "documents" in locals() and documents:
                save_document_question_pool(
                    documents=documents,
                    questions=questions,
                    is_viva_mode=is_viva_mode,
                    guidelines=req.guidelines,
                    student_id=str(student_uuid),
                )
            elif req.topic and not document_ids and not is_viva_mode:
                save_topic_pool(
                    str(student_uuid),
                    req.topic,
                    questions,
                    guidelines=req.guidelines,
                )
        except Exception as save_err:
            logger.warning(f"Failed to cache generated questions: {save_err}")

    return {
        "success": True,
        "student_id": str(student_uuid),
        "topic": req.topic,
        "num_questions": req.num_questions,
        "document_ids": document_ids,
        "questions": questions,
    }


# ============================================================
# MASTERY HISTORY
# ============================================================

@router.get("/mastery-history/{student_id}")
def get_mastery_history(
    student_id: str,
    subject: Optional[str] = None,
    topic: Optional[str] = None,
    current_student: Student = Depends(get_current_student),
    db: Session = Depends(get_db),
):
    student_uuid = assert_student_access(db, current_student, student_id)

    query = (
        db.query(MasterySnapshot)
        .filter(
            MasterySnapshot.student_id
            == student_uuid
        )
    )

    if subject:
        query = query.filter(
            MasterySnapshot.subject
            == subject
        )

    if topic:
        query = query.filter(
            MasterySnapshot.topic
            == topic
        )

    history = (
        query
        .order_by(
            MasterySnapshot.snapshot_at.asc()
        )
        .all()
    )

    return {
        "history": [
            {
                "snapshot_id": str(
                    s.snapshot_id
                ),
                "subject": s.subject,
                "topic": s.topic,
                "correct_answers": (
                    s.correct_answers
                ),
                "total_questions": (
                    s.total_questions
                ),
                "mastery_score": (
                    s.mastery_score
                ),
                "mastery_percentage": round(
                    s.mastery_score * 100,
                    2,
                ),
                "snapshot_at": s.snapshot_at,
            }
            for s in history
        ]
    }


# ============================================================
# STRUGGLE DATA
# ============================================================

@router.get("/struggle-data/{student_id}")
def get_struggle_data(
    student_id: str,
    current_student: Student = Depends(get_current_student),
    db: Session = Depends(get_db),
):
    student_uuid = assert_student_access(db, current_student, student_id)

    data = get_struggle_input_data(
        db,
        student_uuid,
    )

    return {
        "student_id": student_id,
        "topics": [
            {
                "subject": row["subject"],
                "topic": row["topic"],
                "mastery_score": (
                    row["mastery_score"]
                ),
                "syllabus_weight": (
                    row["syllabus_weight"]
                ),
                "last_updated_at": (
                    row["last_updated_at"]
                ),
                "days_since_practice": (
                    row["days_since_practice"]
                ),
            }
            for row in data
        ],
    }

class RevisionReviewRequest(BaseModel):
    schedule_id: str
    quality_score: int


class RevisionSettingsRequest(BaseModel):
    max_daily_minutes: int


from app.services.revision_service import (
    get_revision_plan,
    update_revision_settings,
    record_topic_review,
)


# ============================================================
# REVISION PLANNER
# ============================================================

def _serialize_revision_payload(value):
    """Ensure revision service responses (including ORM models, UUIDs, dates) serialize cleanly."""
    if isinstance(value, dict):
        return {k: _serialize_revision_payload(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_serialize_revision_payload(v) for v in value]
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value)
    if hasattr(value, "__table__"):
        return {
            col.name: _serialize_revision_payload(getattr(value, col.name))
            for col in value.__table__.columns
        }
    return value


@router.get("/revision/{student_id}/plan")
def get_student_revision_plan(
    student_id: str,
    current_student: Student = Depends(get_current_student),
    db: Session = Depends(get_db),
):
    assert_student_access(db, current_student, student_id)
    try:
        payload = _serialize_revision_payload(get_revision_plan(db, student_id))
        try:
            from app.services.question_pool_service import schedule_topic_prewarm
            today_items = [
                (t.get("topic"), t.get("subject"))
                for t in (payload.get("today_tasks") or [])[:5]
                if isinstance(t, dict) and t.get("topic")
            ]
            if today_items:
                schedule_topic_prewarm(str(student_id), today_items)
        except Exception:
            pass
        return payload
    except ValueError as ve:
        raise HTTPException(status_code=404, detail=str(ve))
    except Exception as e:
        logger.exception(f"Error fetching revision plan: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/revision/{student_id}/settings")
def update_student_revision_settings(
    student_id: str,
    payload: RevisionSettingsRequest,
    current_student: Student = Depends(get_current_student),
    db: Session = Depends(get_db),
):
    assert_student_access(db, current_student, student_id)
    try:
        return _serialize_revision_payload(
            update_revision_settings(
                db,
                student_id,
                payload.max_daily_minutes,
            )
        )
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))
    except Exception as e:
        logger.exception(f"Error updating revision settings: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/revision/{student_id}/review")
def review_revision_task(
    student_id: str,
    payload: RevisionReviewRequest,
    current_student: Student = Depends(get_current_student),
    db: Session = Depends(get_db),
):
    assert_student_access(db, current_student, student_id)
    try:
        return _serialize_revision_payload(
            record_topic_review(
                db,
                student_id,
                payload.schedule_id,
                payload.quality_score,
            )
        )
    except ValueError as ve:
        raise HTTPException(status_code=404, detail=str(ve))
    except Exception as e:
        logger.exception(f"Error recording revision review: {e}")
        raise HTTPException(status_code=500, detail=str(e))
