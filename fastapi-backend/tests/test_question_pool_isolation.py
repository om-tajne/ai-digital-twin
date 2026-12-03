import fnmatch
import os
import sys
import uuid
from types import SimpleNamespace
from unittest.mock import patch

sys.path.append(os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
sys.path.append(os.path.abspath(os.path.join(os.path.dirname(__file__), "../..")))

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.routes import router as api_router
from app.services import question_pool_service
from app.services.auth_service import get_current_student
from database.models import Document, KnowledgeChunk, Student
from database.session import get_db


class FakeRedis:
    """In-memory Redis stub supporting get/setex/delete/scan_iter for pool isolation tests."""

    def __init__(self):
        self.store = {}

    def get(self, key):
        return self.store.get(key)

    def setex(self, key, ttl, value):
        self.store[key] = value

    def delete(self, *keys):
        for k in keys:
            self.store.pop(k, None)

    def scan_iter(self, match="*", count=100):
        for k in list(self.store.keys()):
            if fnmatch.fnmatch(k, match):
                yield k


class _RouteAwareDB:
    """Lightweight DB stub inspecting SQLAlchemy filter expressions to serve multi-student tests."""

    def __init__(self):
        self.students = {}
        self.documents = []
        self.chunks = []

    def query(self, model_or_col):
        db_ref = self

        class _Query:
            def __init__(self):
                self._criteria = []
                self._limit = None

            def filter(self, *exprs):
                self._criteria.extend(exprs)
                return self

            def limit(self, n):
                self._limit = n
                return self

            def _matching_rows(self):
                if model_or_col is Student or model_or_col is Student.student_id:
                    rows = list(db_ref.students.values())
                elif model_or_col is Document:
                    rows = list(db_ref.documents)
                elif model_or_col is KnowledgeChunk:
                    rows = list(db_ref.chunks)
                else:
                    rows = []

                for expr in self._criteria:
                    col_name = getattr(getattr(expr, "left", None), "name", None)
                    right = getattr(expr, "right", None)
                    val = getattr(right, "value", None)
                    if not col_name or val is None:
                        continue
                    if isinstance(val, list):
                        allowed = {str(v) for v in val}
                        rows = [r for r in rows if str(getattr(r, col_name, "")) in allowed]
                    else:
                        rows = [r for r in rows if str(getattr(r, col_name, "")) == str(val)]
                return rows

            def first(self):
                rows = self._matching_rows()
                return rows[0] if rows else None

            def all(self):
                rows = self._matching_rows()
                return rows[: self._limit] if self._limit is not None else rows

            def delete(self, synchronize_session=False):
                to_remove = set(id(r) for r in self._matching_rows())
                if model_or_col is KnowledgeChunk:
                    before = len(db_ref.chunks)
                    db_ref.chunks = [c for c in db_ref.chunks if id(c) not in to_remove]
                    return before - len(db_ref.chunks)
                return 0

        return _Query()

    def delete(self, obj):
        self.documents = [d for d in self.documents if d is not obj]

    def commit(self):
        pass

    def rollback(self):
        pass


def _make_client_for(db, student_holder):
    test_app = FastAPI()
    test_app.include_router(api_router, prefix="/api/v1")

    def _override_db():
        yield db

    def _override_student():
        return student_holder["current"]

    test_app.dependency_overrides[get_db] = _override_db
    test_app.dependency_overrides[get_current_student] = _override_student
    return TestClient(test_app)


def _sample_mcqs(topic_name, prefix, count=5):
    return [
        {
            "topic": topic_name,
            "question_text": f"{prefix} Question {i + 1}?",
            "options": ["Option A", "Option B", "Option C", "Option D"],
            "correct_answer": "Option A",
            "hint": f"Hint {i + 1}",
            "explanation": f"Explanation {i + 1}",
            "source_citation": "Page No:- 08",
        }
        for i in range(count)
    ]


def test_cross_user_custom_guidelines_do_not_leak_via_same_filename():
    fake_redis = FakeRedis()
    db = _RouteAwareDB()

    om_id = uuid.uuid4()
    veena_id = uuid.uuid4()
    om_student = SimpleNamespace(student_id=om_id, email="om@example.com", full_name="Om Tajne")
    veena_student = SimpleNamespace(student_id=veena_id, email="veena@example.com", full_name="Veena")
    db.students[str(om_id)] = om_student
    db.students[str(veena_id)] = veena_student

    om_doc_id = uuid.uuid4()
    veena_doc_id = uuid.uuid4()
    db.documents.append(
        SimpleNamespace(document_id=om_doc_id, student_id=om_id, filename="os.pdf", subject="os")
    )
    db.documents.append(
        SimpleNamespace(document_id=veena_doc_id, student_id=veena_id, filename="os.pdf", subject="os")
    )
    db.chunks.append(
        SimpleNamespace(
            chunk_id=uuid.uuid4(),
            student_id=om_id,
            document_id=om_doc_id,
            text_content="Page No:- 08 Dispatcher gives CPU control to the process.",
        )
    )
    db.chunks.append(
        SimpleNamespace(
            chunk_id=uuid.uuid4(),
            student_id=veena_id,
            document_id=veena_doc_id,
            text_content="Page No:- 08 Process scheduling and dispatcher fundamentals in OS.",
        )
    )

    llm_calls = []

    def _fake_generate(context, num_questions, guidelines=None):
        llm_calls.append({"guidelines": guidelines, "context": context})
        if guidelines:
            return _sample_mcqs("TCP UDP Question Only", "Om Guided", count=num_questions)
        return _sample_mcqs("CPU Scheduling", "Veena Clean", count=num_questions)

    fake_llm = SimpleNamespace(llm=object(), generate_test_questions=_fake_generate)
    holder = {"current": om_student}
    client = _make_client_for(db, holder)

    with patch.object(question_pool_service, "redis_client", fake_redis), patch(
        "app.api.routes.get_llm_service", return_value=fake_llm
    ):
        # 1. Om Tajne generates with custom guidelines "TCP UDP Question Only" on os.pdf
        om_resp = client.post(
            "/api/v1/tests/generate",
            json={
                "student_id": str(om_id),
                "document_ids": [str(om_doc_id)],
                "num_questions": 5,
                "guidelines": "TCP UDP Question Only",
                "mode": "quiz",
            },
        )
        assert om_resp.status_code == 200, om_resp.text
        assert all(q["topic"] == "TCP UDP Question Only" for q in om_resp.json()["questions"])

        # Ensure NO filename cache key or unguided doc cache key was written
        assert not any("filename" in k for k in fake_redis.store.keys())
        assert not any(":doc:" in k for k in fake_redis.store.keys())

        # 2. Veena (new user) uploads os.pdf and generates WITHOUT custom guidelines
        holder["current"] = veena_student
        veena_resp = client.post(
            "/api/v1/tests/generate",
            json={
                "student_id": str(veena_id),
                "document_ids": [str(veena_doc_id)],
                "num_questions": 5,
                "mode": "quiz",
            },
        )
        assert veena_resp.status_code == 200, veena_resp.text
        veena_qs = veena_resp.json()["questions"]
        assert len(llm_calls) == 2
        assert llm_calls[1]["guidelines"] is None
        assert all(q["topic"] == "CPU Scheduling" for q in veena_qs)
        assert all("TCP UDP" not in q["topic"] for q in veena_qs)
        assert all(q["question_text"].startswith("Veena Clean") for q in veena_qs)


def test_same_user_unguided_request_does_not_receive_previous_guideline_pool():
    fake_redis = FakeRedis()
    db = _RouteAwareDB()

    om_id = uuid.uuid4()
    om_student = SimpleNamespace(student_id=om_id, email="om@example.com", full_name="Om Tajne")
    db.students[str(om_id)] = om_student

    om_doc_id = uuid.uuid4()
    db.documents.append(
        SimpleNamespace(document_id=om_doc_id, student_id=om_id, filename="os.pdf", subject="os")
    )
    db.chunks.append(
        SimpleNamespace(
            chunk_id=uuid.uuid4(),
            student_id=om_id,
            document_id=om_doc_id,
            text_content="Dispatcher, CPU scheduling, semaphores, and deadlocks.",
        )
    )

    def _fake_generate(context, num_questions, guidelines=None):
        if guidelines:
            return _sample_mcqs("TCP UDP Question Only", "Guided", count=num_questions)
        return _sample_mcqs("Dispatcher & Scheduling", "Unguided", count=num_questions)

    fake_llm = SimpleNamespace(llm=object(), generate_test_questions=_fake_generate)
    holder = {"current": om_student}
    client = _make_client_for(db, holder)

    with patch.object(question_pool_service, "redis_client", fake_redis), patch(
        "app.api.routes.get_llm_service", return_value=fake_llm
    ):
        resp1 = client.post(
            "/api/v1/tests/generate",
            json={
                "student_id": str(om_id),
                "document_ids": [str(om_doc_id)],
                "num_questions": 5,
                "guidelines": "TCP UDP Question Only",
                "mode": "quiz",
            },
        )
        assert resp1.status_code == 200
        assert resp1.json()["questions"][0]["topic"] == "TCP UDP Question Only"

        resp2 = client.post(
            "/api/v1/tests/generate",
            json={
                "student_id": str(om_id),
                "document_ids": [str(om_doc_id)],
                "num_questions": 5,
                "mode": "quiz",
            },
        )
        assert resp2.status_code == 200
        assert resp2.json()["questions"][0]["topic"] == "Dispatcher & Scheduling"
        assert resp2.json()["questions"][0]["question_text"].startswith("Unguided")


def test_legacy_shared_filename_pool_is_ignored_and_purged_on_seed():
    fake_redis = FakeRedis()
    fake_redis.setex(
        "quiz_pool:filename:os.pdf",
        3600,
        '[{"topic": "TCP UDP Question Only", "question_text": "Leaked?"}]',
    )

    veena_doc = SimpleNamespace(
        document_id=uuid.uuid4(),
        student_id=uuid.uuid4(),
        filename="os.pdf",
        subject="os",
    )

    with patch.object(question_pool_service, "redis_client", fake_redis):
        result = question_pool_service.sample_questions_for_documents(
            documents=[veena_doc],
            num_questions=5,
            guidelines=None,
            include_curated=False,
            student_id=str(veena_doc.student_id),
        )
        assert result is None

        question_pool_service.seed_all_curated_pools()
        assert "quiz_pool:filename:os.pdf" not in fake_redis.store


def test_multi_document_unguided_does_not_overwrite_single_doc_pool():
    fake_redis = FakeRedis()
    student_id = uuid.uuid4()
    doc1 = SimpleNamespace(document_id=uuid.uuid4(), student_id=student_id, filename="a.pdf", subject="SubA")
    doc2 = SimpleNamespace(document_id=uuid.uuid4(), student_id=student_id, filename="b.pdf", subject="SubB")

    with patch.object(question_pool_service, "redis_client", fake_redis):
        combined = _sample_mcqs("Mixed", "Combined", count=10)
        question_pool_service.save_document_question_pool(
            documents=[doc1, doc2],
            questions=combined,
            is_viva_mode=False,
            guidelines=None,
            student_id=str(student_id),
        )
        assert fake_redis.store == {}

        # Single doc cached; requesting [doc1, doc2] with include_curated=False must not drop doc2
        single = _sample_mcqs("OnlyA", "DocA", count=10)
        question_pool_service.save_document_question_pool(
            documents=[doc1],
            questions=single,
            is_viva_mode=False,
            guidelines=None,
            student_id=str(student_id),
        )
        res = question_pool_service.sample_questions_for_documents(
            documents=[doc1, doc2],
            num_questions=10,
            include_curated=False,
            student_id=str(student_id),
        )
        assert res is None


def test_viva_mode_isolates_students_and_guidelines():
    fake_redis = FakeRedis()
    om_id = str(uuid.uuid4())
    veena_id = str(uuid.uuid4())
    om_doc = SimpleNamespace(document_id=uuid.uuid4(), student_id=om_id, filename="os.pdf", subject="os")
    veena_doc = SimpleNamespace(document_id=uuid.uuid4(), student_id=veena_id, filename="os.pdf", subject="os")

    with patch.object(question_pool_service, "redis_client", fake_redis):
        question_pool_service.save_document_question_pool(
            documents=[om_doc],
            questions=_sample_mcqs("TCP UDP Question Only", "Viva Guided", count=5),
            is_viva_mode=True,
            guidelines="TCP UDP Question Only",
            student_id=om_id,
        )
        # Veena asking without guidelines gets None (must generate fresh from her own doc)
        assert (
            question_pool_service.sample_viva_questions_for_documents(
                documents=[veena_doc],
                num_questions=5,
                guidelines=None,
                include_curated=False,
                student_id=veena_id,
            )
            is None
        )
        # Veena asking even with the same guideline string gets None (student-scoped)
        assert (
            question_pool_service.sample_viva_questions_for_documents(
                documents=[veena_doc],
                num_questions=5,
                guidelines="TCP UDP Question Only",
                include_curated=False,
                student_id=veena_id,
            )
            is None
        )


def test_guideline_aware_chunk_selection_finds_matching_later_chunks():
    fake_redis = FakeRedis()
    db = _RouteAwareDB()
    student_id = uuid.uuid4()
    student = SimpleNamespace(student_id=student_id, email="s@example.com", full_name="Student")
    db.students[str(student_id)] = student
    doc_id = uuid.uuid4()
    db.documents.append(
        SimpleNamespace(document_id=doc_id, student_id=student_id, filename="cn.pdf", subject="Networks")
    )

    for i in range(8):
        db.chunks.append(
            SimpleNamespace(
                chunk_id=uuid.uuid4(),
                student_id=student_id,
                document_id=doc_id,
                text_content=f"Chunk {i + 1}: OSI physical layer cabling and Ethernet framing.",
            )
        )
    db.chunks.append(
        SimpleNamespace(
            chunk_id=uuid.uuid4(),
            student_id=student_id,
            document_id=doc_id,
            text_content="Chunk 9: TCP three-way handshake vs UDP connectionless datagrams.",
        )
    )

    captured_contexts = []

    def _fake_generate(context, num_questions, guidelines=None):
        captured_contexts.append(context)
        return _sample_mcqs("Transport Layer", "TCP/UDP", count=num_questions)

    fake_llm = SimpleNamespace(llm=object(), generate_test_questions=_fake_generate)
    client = _make_client_for(db, {"current": student})

    with patch.object(question_pool_service, "redis_client", fake_redis), patch(
        "app.api.routes.get_llm_service", return_value=fake_llm
    ):
        resp = client.post(
            "/api/v1/tests/generate",
            json={
                "student_id": str(student_id),
                "document_ids": [str(doc_id)],
                "num_questions": 5,
                "guidelines": "TCP UDP questions only",
                "mode": "quiz",
            },
        )
        assert resp.status_code == 200
        assert len(captured_contexts) == 1
        assert "TCP three-way handshake vs UDP" in captured_contexts[0]


def test_delete_document_invalidates_student_pools_only():
    fake_redis = FakeRedis()
    db = _RouteAwareDB()
    student_a_id = uuid.uuid4()
    student_b_id = uuid.uuid4()
    student_a = SimpleNamespace(student_id=student_a_id, email="a@example.com", full_name="A")
    db.students[str(student_a_id)] = student_a

    doc_a_id = uuid.uuid4()
    doc_b_id = uuid.uuid4()
    doc_a = SimpleNamespace(document_id=doc_a_id, student_id=student_a_id, filename="os.pdf", subject="os")
    doc_b = SimpleNamespace(document_id=doc_b_id, student_id=student_b_id, filename="os.pdf", subject="os")
    db.documents.append(doc_a)

    client = _make_client_for(db, {"current": student_a})

    with patch.object(question_pool_service, "redis_client", fake_redis):
        question_pool_service.save_document_question_pool(
            [doc_a], _sample_mcqs("OS", "A"), is_viva_mode=False, guidelines=None, student_id=str(student_a_id)
        )
        question_pool_service.save_document_question_pool(
            [doc_a], _sample_mcqs("Deadlocks", "AGuided"), is_viva_mode=False, guidelines="Deadlocks", student_id=str(student_a_id)
        )
        question_pool_service.save_document_question_pool(
            [doc_b], _sample_mcqs("OS", "B"), is_viva_mode=False, guidelines=None, student_id=str(student_b_id)
        )

        resp = client.delete(f"/api/v1/documents/{doc_a_id}")
        assert resp.status_code == 200
        assert not any(str(doc_a_id) in k for k in fake_redis.store.keys())
        assert any(str(doc_b_id) in k for k in fake_redis.store.keys())
