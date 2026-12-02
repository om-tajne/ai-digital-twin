import os
import sys
import uuid
from datetime import date
from types import SimpleNamespace
from unittest.mock import patch

sys.path.append(os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
sys.path.append(os.path.abspath(os.path.join(os.path.dirname(__file__), "../..")))

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.main import app
from database.session import SessionLocal
from database.models import (
    Document,
    Guardian,
    KnowledgeChunk,
    MasterySnapshot,
    RevisionHistory,
    RevisionSchedule,
    Student,
    StudentMastery,
    StudentMasteryHistory,
    StudentRevisionSettings,
)

client = TestClient(app)
API = "/api/v1"


@pytest.fixture
def two_students_and_guardian():
    """Creates two students + one guardian linked to student A, with complete FK-safe teardown."""
    email_a = f"sec_a_{uuid.uuid4().hex[:8]}@example.com"
    email_b = f"sec_b_{uuid.uuid4().hex[:8]}@example.com"
    guardian_email = f"guard_{uuid.uuid4().hex[:8]}@example.com"

    resp_a = client.post(
        f"{API}/students",
        json={
            "email": email_a,
            "full_name": "Security Student A",
            "password": "Password123!",
            "guardian_email": guardian_email,
        },
    )
    assert resp_a.status_code == 200, resp_a.text
    data_a = resp_a.json()

    resp_b = client.post(
        f"{API}/students",
        json={
            "email": email_b,
            "full_name": "Security Student B",
            "password": "Password123!",
        },
    )
    assert resp_b.status_code == 200, resp_b.text
    data_b = resp_b.json()

    resp_g = client.post(
        f"{API}/guardian/signup",
        json={
            "email": guardian_email,
            "password": "Password123!",
            "full_name": "Guardian A",
        },
    )
    assert resp_g.status_code == 200, resp_g.text
    data_g = resp_g.json()

    yield {
        "a_id": data_a["student_id"],
        "a_token": data_a["access_token"],
        "b_id": data_b["student_id"],
        "b_token": data_b["access_token"],
        "g_id": data_g["guardian"]["guardian_id"],
        "g_token": data_g["access_token"],
    }

    db = SessionLocal()
    try:
        student_uuids = [uuid.UUID(data_a["student_id"]), uuid.UUID(data_b["student_id"])]
        schedule_ids = [
            row.id
            for row in db.query(RevisionSchedule.id)
            .filter(RevisionSchedule.student_id.in_(student_uuids))
            .all()
        ]
        if schedule_ids:
            db.query(RevisionHistory).filter(
                RevisionHistory.schedule_id.in_(schedule_ids)
            ).delete(synchronize_session=False)
        db.query(RevisionSchedule).filter(
            RevisionSchedule.student_id.in_(student_uuids)
        ).delete(synchronize_session=False)
        db.query(StudentRevisionSettings).filter(
            StudentRevisionSettings.student_id.in_(student_uuids)
        ).delete(synchronize_session=False)
        db.query(StudentMasteryHistory).filter(
            StudentMasteryHistory.student_id.in_(student_uuids)
        ).delete(synchronize_session=False)
        db.query(MasterySnapshot).filter(
            MasterySnapshot.student_id.in_(student_uuids)
        ).delete(synchronize_session=False)
        db.query(StudentMastery).filter(
            StudentMastery.student_id.in_(student_uuids)
        ).delete(synchronize_session=False)
        db.query(KnowledgeChunk).filter(
            KnowledgeChunk.student_id.in_(student_uuids)
        ).delete(synchronize_session=False)
        db.query(Document).filter(
            Document.student_id.in_(student_uuids)
        ).delete(synchronize_session=False)
        db.query(Student).filter(
            Student.student_id.in_(student_uuids)
        ).delete(synchronize_session=False)
        db.query(Guardian).filter(
            Guardian.guardian_id == uuid.UUID(data_g["guardian"]["guardian_id"])
        ).delete(synchronize_session=False)
        db.commit()
    finally:
        db.close()


def test_student_jwt_me_and_cross_student_isolation(two_students_and_guardian):
    ctx = two_students_and_guardian
    headers_a = {"Authorization": f"Bearer {ctx['a_token']}"}
    headers_b = {"Authorization": f"Bearer {ctx['b_token']}"}

    # Unauthenticated calls return 401
    assert client.get(f"{API}/me").status_code == 401
    assert client.get(f"{API}/students").status_code == 401
    assert client.get(f"{API}/mastery/{ctx['a_id']}").status_code == 401

    # /me returns the authenticated user including is_pro
    me_resp = client.get(f"{API}/me", headers=headers_a)
    assert me_resp.status_code == 200
    me_data = me_resp.json()
    assert me_data["student_id"] == ctx["a_id"]
    assert me_data["is_pro"] is False

    # /students only exposes the authenticated student (no global directory leak)
    list_resp = client.get(f"{API}/students", headers=headers_a)
    assert list_resp.status_code == 200
    listed_ids = [s["student_id"] for s in list_resp.json()["students"]]
    assert listed_ids == [ctx["a_id"]]

    # Student B cannot read or mutate Student A's resources (403)
    assert client.get(f"{API}/mastery/{ctx['a_id']}", headers=headers_b).status_code == 403
    assert client.get(f"{API}/documents/{ctx['a_id']}", headers=headers_b).status_code == 403
    assert client.get(f"{API}/revision/{ctx['a_id']}/plan", headers=headers_b).status_code == 403
    assert client.get(f"{API}/viva/student/{ctx['a_id']}/stats", headers=headers_b).status_code == 403

    # WebSockets reject missing token and accept valid student JWT
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(f"{API}/ws/viva"):
            pass

    with client.websocket_connect(f"{API}/ws/viva?token={ctx['a_token']}") as ws:
        ws.close()


def test_async_pdf_upload_and_task_status_isolation(two_students_and_guardian, tmp_path):
    ctx = two_students_and_guardian
    headers_a = {"Authorization": f"Bearer {ctx['a_token']}"}
    headers_b = {"Authorization": f"Bearer {ctx['b_token']}"}

    pdf_path = tmp_path / "async_notes.pdf"
    pdf_path.write_bytes(b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF")

    fake_result = {
        "status": "completed",
        "document_id": str(uuid.uuid4()),
        "filename": "async_notes.pdf",
        "student_id": ctx["a_id"],
        "subject": "Physics",
        "chunks_created": 3,
    }

    with patch("app.api.routes._has_active_celery_worker", return_value=False), patch(
        "app.api.routes.process_pdf_task", return_value=fake_result
    ):
        with open(pdf_path, "rb") as f:
            upload_resp = client.post(
                f"{API}/upload-pdf",
                data={"student_id": ctx["a_id"], "subject": "Physics"},
                files={"file": ("async_notes.pdf", f, "application/pdf")},
                headers=headers_a,
            )

        assert upload_resp.status_code == 200, upload_resp.text
        upload_body = upload_resp.json()
        assert upload_body["status"] == "queued"
        task_id = upload_body["task_id"]
        assert task_id

        # Student A can poll their job status (BackgroundTasks runs on TestClient exit/wait -> completed)
        status_resp = client.get(f"{API}/task-status/{task_id}", headers=headers_a)
        assert status_resp.status_code == 200
        assert status_resp.json()["task_id"] == task_id

        # Student B cannot inspect Student A's PDF job
        other_status = client.get(f"{API}/task-status/{task_id}", headers=headers_b)
        assert other_status.status_code == 403


def test_quiz_hint_and_curated_bank_never_overrides_uploaded_chunks(two_students_and_guardian):
    ctx = two_students_and_guardian
    headers_a = {"Authorization": f"Bearer {ctx['a_token']}"}

    db = SessionLocal()
    try:
        doc = Document(
            student_id=uuid.UUID(ctx["a_id"]),
            filename="Operating-System-Notes.pdf",
            subject="Operating Systems",
        )
        db.add(doc)
        db.commit()
        db.refresh(doc)
        doc_id = str(doc.document_id)

        chunk = KnowledgeChunk(
            student_id=uuid.UUID(ctx["a_id"]),
            document_id=doc.document_id,
            text_content="Custom protocol ZETA-404 controls priority inheritance in our lecture notes.",
            topic_tags=["priority inheritance"],
            embedding=[0.01] * 1536,
        )
        db.add(chunk)
        db.commit()
    finally:
        db.close()

    called = {"count": 0}

    def _fake_generate_questions(context, num_questions, guidelines=None):
        called["count"] += 1
        assert "ZETA-404" in context
        return [
            {
                "question_text": "What does custom protocol ZETA-404 control?",
                "options": ["Priority inheritance", "Disk striping", "DNS routing", "BIOS POST"],
                "correct_answer": "Priority inheritance",
                "explanation": "Lecture notes state ZETA-404 controls priority inheritance.",
                "hint": "Think about scheduling inversions mentioned in ZETA-404.",
                "topic": "Priority Inheritance",
                "subject": "Operating Systems",
            }
        ]

    fake_llm = SimpleNamespace(
        llm=object(),
        generate_test_questions=_fake_generate_questions,
    )

    with patch("app.api.routes.get_llm_service", return_value=fake_llm), patch(
        "app.services.question_pool_service.get_cached_pool", return_value=[]
    ):
        resp = client.post(
            f"{API}/tests/generate",
            json={
                "student_id": ctx["a_id"],
                "document_ids": [doc_id],
                "num_questions": 5,
                "mode": "quiz",
            },
            headers=headers_a,
        )

    assert resp.status_code == 200, resp.text
    assert called["count"] == 1
    q = resp.json()["questions"][0]
    assert "ZETA-404" in q["question_text"]
    assert q["hint"]


def test_revision_review_logs_history_and_missing_schedule_returns_404(two_students_and_guardian):
    ctx = two_students_and_guardian
    headers_a = {"Authorization": f"Bearer {ctx['a_token']}"}

    db = SessionLocal()
    try:
        sched = RevisionSchedule(
            student_id=uuid.UUID(ctx["a_id"]),
            subject="Physics",
            topic="Thermodynamics",
            struggle_score=0.7,
            priority="HIGH",
            estimated_minutes=20,
            status="PENDING",
            repetition_number=0,
            easiness_factor=2.5,
            interval_days=1,
            next_review_date=date.today(),
        )
        db.add(sched)
        db.commit()
        db.refresh(sched)
        sched_id = sched.id
    finally:
        db.close()

    resp = client.post(
        f"{API}/revision/{ctx['a_id']}/review",
        json={"schedule_id": str(sched_id), "quality_score": 5},
        headers=headers_a,
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["status"] == "COMPLETED"

    db = SessionLocal()
    try:
        hist_rows = (
            db.query(RevisionHistory)
            .filter(RevisionHistory.schedule_id == sched_id)
            .all()
        )
        assert len(hist_rows) == 1
        assert hist_rows[0].quality == 5
        assert hist_rows[0].was_success is True
    finally:
        db.close()

    missing_resp = client.post(
        f"{API}/revision/{ctx['a_id']}/review",
        json={"schedule_id": str(uuid.uuid4()), "quality_score": 4},
        headers=headers_a,
    )
    assert missing_resp.status_code == 404


def test_http_guardian_auth_and_privacy_isolation(two_students_and_guardian):
    ctx = two_students_and_guardian
    guardian_headers = {"Authorization": f"Bearer {ctx['g_token']}"}
    student_headers = {"Authorization": f"Bearer {ctx['a_token']}"}

    # Unauthenticated and student-scoped tokens cannot access guardian routes
    assert client.get(f"{API}/guardian/students").status_code == 401
    assert client.get(f"{API}/guardian/dashboard/{ctx['a_id']}").status_code == 401
    assert client.get(f"{API}/guardian/students", headers=student_headers).status_code == 401

    # Guardian sees ONLY linked Student A
    students_resp = client.get(f"{API}/guardian/students", headers=guardian_headers)
    assert students_resp.status_code == 200
    assert [s["student_id"] for s in students_resp.json()["students"]] == [ctx["a_id"]]

    # Linked dashboard succeeds without leaking raw notes/password
    dash_resp = client.get(
        f"{API}/guardian/dashboard/{ctx['a_id']}",
        headers=guardian_headers,
    )
    assert dash_resp.status_code == 200
    dash = dash_resp.json()
    assert dash["student"]["student_id"] == ctx["a_id"]
    assert "ai_insights" in dash
    assert "struggles" in dash
    assert "history_timeline" in dash
    assert "chunks" not in dash
    assert "password_hash" not in dash["student"]

    # Unlinked Student B returns 403
    forbidden_resp = client.get(
        f"{API}/guardian/dashboard/{ctx['b_id']}",
        headers=guardian_headers,
    )
    assert forbidden_resp.status_code == 403
