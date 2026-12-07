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
from app.services import question_pool_service, rag_service
from app.services.auth_service import get_current_student
from database.models import Document, KnowledgeChunk, Student
from database.session import get_db


class _FakeRedis:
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


class _TopicTestDB:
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
                elif model_or_col is KnowledgeChunk or model_or_col is KnowledgeChunk.chunk_id:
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

        return _Query()


def _make_client(db, student_holder):
    app = FastAPI()
    app.include_router(api_router, prefix="/api/v1")
    app.dependency_overrides[get_db] = lambda: (yield db)
    app.dependency_overrides[get_current_student] = lambda: student_holder["current"]
    return TestClient(app)


def _sample_mcqs(topic_name, prefix, count=5):
    return [
        {
            "topic": topic_name,
            "question_text": f"{prefix} Question {i + 1}?",
            "options": ["Option A", "Option B", "Option C", "Option D"],
            "correct_answer": "Option A",
            "hint": f"Hint {i + 1}",
            "explanation": f"Explanation {i + 1}",
            "source_citation": "Notes p. 1",
        }
        for i in range(count)
    ]


def test_canonical_targeted_guidelines_hit_prewarmed_topic_pool():
    fake_redis = _FakeRedis()
    sid = str(uuid.uuid4())
    qs = _sample_mcqs("Dispatcher in OS", "Prewarmed", count=6)

    with patch.object(question_pool_service, "redis_client", fake_redis):
        question_pool_service.save_topic_pool(sid, "Dispatcher in OS", qs)

        # Standard Targeted Practice wrapper from TestPage should hit the canonical pool
        guidelines = question_pool_service.build_targeted_guidelines(
            "Dispatcher in OS", "Operating Systems"
        )
        res = question_pool_service.sample_questions_for_topic(
            sid,
            "Dispatcher in OS",
            num_questions=5,
            min_questions=5,
            include_curated=False,
            guidelines=guidelines,
        )
        assert res is not None
        assert len(res) == 5
        assert all(q["question_text"].startswith("Prewarmed") for q in res)

        # Truly custom guidelines remain isolated from canonical topic pool
        custom = question_pool_service.sample_questions_for_topic(
            sid,
            "Dispatcher in OS",
            num_questions=5,
            min_questions=1,
            include_curated=False,
            guidelines="Only numerical latency calculations",
        )
        assert custom is None


def test_topic_lookup_harvests_matching_student_doc_pools_only():
    fake_redis = _FakeRedis()
    sid_a = str(uuid.uuid4())
    sid_b = str(uuid.uuid4())
    doc_a = SimpleNamespace(document_id=uuid.uuid4(), student_id=sid_a, filename="os.pdf", subject="OS")
    doc_b = SimpleNamespace(document_id=uuid.uuid4(), student_id=sid_b, filename="os.pdf", subject="OS")

    with patch.object(question_pool_service, "redis_client", fake_redis):
        question_pool_service.save_document_question_pool(
            [doc_a], _sample_mcqs("Counting Semaphore", "StudentA", count=5), student_id=sid_a
        )
        question_pool_service.save_document_question_pool(
            [doc_b], _sample_mcqs("Counting Semaphore", "StudentB", count=5), student_id=sid_b
        )

        res_a = question_pool_service.sample_questions_for_topic(
            sid_a, "Counting Semaphore", num_questions=5, min_questions=5, include_curated=False
        )
        assert res_a is not None
        assert all(q["question_text"].startswith("StudentA") for q in res_a)


def test_fast_sql_topic_retrieval_and_cache_first_generate():
    fake_redis = _FakeRedis()
    db = _TopicTestDB()
    sid = uuid.uuid4()
    student = SimpleNamespace(student_id=sid, email="s@example.com", full_name="Student")
    db.students[str(sid)] = student
    doc_id = uuid.uuid4()
    db.documents.append(
        SimpleNamespace(document_id=doc_id, student_id=sid, filename="os.pdf", subject="Operating Systems")
    )
    db.chunks.extend([
        SimpleNamespace(
            chunk_id=uuid.uuid4(),
            student_id=sid,
            document_id=doc_id,
            text_content="Virtual memory uses page tables and swap space.",
        ),
        SimpleNamespace(
            chunk_id=uuid.uuid4(),
            student_id=sid,
            document_id=doc_id,
            text_content="Dispatcher in OS gives control of the CPU to the process selected by the short-term scheduler.",
        ),
    ])

    fast_chunks = rag_service.retrieve_topic_chunks_fast(
        db=db, student_id=sid, topic="Dispatcher in OS", subject="Operating Systems", top_k=5
    )
    assert len(fast_chunks) == 1
    assert "Dispatcher in OS" in fast_chunks[0].text_content

    llm_calls = []

    def _fake_gen(context, num_questions, guidelines=None):
        llm_calls.append((context, num_questions, guidelines))
        return _sample_mcqs("Dispatcher in OS", "Generated", count=num_questions)

    fake_llm = SimpleNamespace(llm=object(), generate_test_questions=_fake_gen)
    client = _make_client(db, {"current": student})

    def _fail_if_called(*args, **kwargs):
        raise AssertionError("Vector embedding retrieval should not run when SQL keywords match or cache hits!")

    with patch.object(question_pool_service, "redis_client", fake_redis), patch(
        "app.api.routes.get_llm_service", return_value=fake_llm
    ), patch("app.api.routes.retrieve_relevant_chunks", side_effect=_fail_if_called):
        # 1. Cold request with fast_start=True generates 5 questions using SQL keyword chunks (no embeddings!)
        r1 = client.post(
            "/api/v1/tests/generate",
            json={
                "student_id": str(sid),
                "topic": "Dispatcher in OS",
                "subject": "Operating Systems",
                "num_questions": 10,
                "fast_start": True,
                "guidelines": question_pool_service.build_targeted_guidelines(
                    "Dispatcher in OS", "Operating Systems"
                ),
            },
        )
        assert r1.status_code == 200, r1.text
        assert len(r1.json()["questions"]) == 5
        assert len(llm_calls) == 1
        assert llm_calls[0][1] == 5
        assert "Dispatcher in OS" in llm_calls[0][0]

        # 2. Second request hits Redis cache immediately BEFORE touching DB chunks or LLM!
        r2 = client.post(
            "/api/v1/tests/generate",
            json={
                "student_id": str(sid),
                "topic": "Dispatcher in OS",
                "subject": "Operating Systems",
                "num_questions": 5,
                "guidelines": question_pool_service.build_targeted_guidelines(
                    "Dispatcher in OS", "Operating Systems"
                ),
            },
        )
        assert r2.status_code == 200, r2.text
        assert len(r2.json()["questions"]) == 5
        assert len(llm_calls) == 1


def test_memory_pool_fallback_when_redis_unavailable():
    with patch.object(question_pool_service, "redis_client", None):
        key = "quiz_pool:v2:topic:test-mem:semaphore"
        question_pool_service.save_cached_pool(key, _sample_mcqs("Semaphore", "Mem", count=5))
        got = question_pool_service.get_cached_pool(key)
        assert len(got) == 5
        assert got[0]["question_text"].startswith("Mem")
        question_pool_service.invalidate_document_pools("doc-1", "test-mem")
        assert question_pool_service.get_cached_pool(key) == []


def test_prewarm_endpoint_enforces_student_access():
    db = _TopicTestDB()
    sid_a = uuid.uuid4()
    sid_b = uuid.uuid4()
    student_a = SimpleNamespace(student_id=sid_a, email="a@example.com", full_name="A")
    student_b = SimpleNamespace(student_id=sid_b, email="b@example.com", full_name="B")
    db.students[str(sid_a)] = student_a
    db.students[str(sid_b)] = student_b

    client = _make_client(db, {"current": student_a})

    ok_resp = client.post(
        "/api/v1/tests/prewarm",
        json={"student_id": str(sid_a), "topics": [{"topic": "Deadlocks", "subject": "OS"}]},
    )
    assert ok_resp.status_code == 200
    assert ok_resp.json()["success"] is True

    forbidden_resp = client.post(
        "/api/v1/tests/prewarm",
        json={"student_id": str(sid_b), "topics": ["Deadlocks"]},
    )
    assert forbidden_resp.status_code == 403


def test_synthesize_questions_from_context_builds_valid_mcqs():
    notes = (
        "Page No:- 03\n"
        "Von Neumann Architecture is based on the stored-program concept where instructions and data share the same memory.\n"
        "The Control Unit fetches instructions from memory and coordinates the Arithmetic Logic Unit.\n"
        "The Program Counter holds the memory address of the next instruction to be executed.\n"
        "Registers provide high-speed temporary storage inside the CPU during execution.\n"
        "System Bus connects the CPU, main memory, and input/output devices for data transfer."
    )
    qs = question_pool_service.synthesize_questions_from_context(
        topic="Von Neumann Architecture",
        context=notes,
        subject="os",
        num_questions=5,
    )
    assert len(qs) == 5
    for q in qs:
        assert len(q["options"]) == 4
        assert len(set(q["options"])) == 4
        assert q["correct_answer"] in q["options"]
        assert q["hint"]
        assert q["explanation"]
        assert q["topic"] == "Von Neumann Architecture"
        assert q["subject"] == "os"


def test_cache_only_and_503_fast_fallback_in_generate():
    fake_redis = _FakeRedis()
    db = _TopicTestDB()
    sid = uuid.uuid4()
    student = SimpleNamespace(student_id=sid, email="s@example.com", full_name="Student")
    db.students[str(sid)] = student
    doc_id = uuid.uuid4()
    db.documents.append(
        SimpleNamespace(document_id=doc_id, student_id=sid, filename="os.pdf", subject="os")
    )
    db.chunks.append(
        SimpleNamespace(
            chunk_id=uuid.uuid4(),
            student_id=sid,
            document_id=doc_id,
            text_content=(
                "Page No:- 03 Von Neumann Architecture stores program instructions and data in the same memory. "
                "The Control Unit coordinates instruction fetch and execution across registers and the ALU. "
                "The Program Counter tracks the address of the next instruction in memory. "
                "System Buses transfer addresses, control signals, and data between CPU and memory. "
                "The Von Neumann bottleneck limits throughput due to shared instruction and data bus bandwidth."
            ),
        )
    )

    llm_calls = []

    def _failing_llm(context, num_questions, guidelines=None):
        llm_calls.append(context)
        raise RuntimeError("503 UNAVAILABLE")

    fake_llm = SimpleNamespace(
        llm=object(),
        generate_test_questions=_failing_llm,
        is_in_cooldown=lambda: False,
        note_timeout_failure=lambda: None,
    )
    client = _make_client(db, {"current": student})

    with patch.object(question_pool_service, "redis_client", fake_redis), patch(
        "app.api.routes.get_llm_service", return_value=fake_llm
    ):
        # 1. cache_only=True returns cache_miss without calling LLM
        miss = client.post(
            "/api/v1/tests/generate",
            json={
                "student_id": str(sid),
                "topic": "Von Neumann Architecture",
                "subject": "os",
                "num_questions": 5,
                "cache_only": True,
            },
        )
        assert miss.status_code == 200
        assert miss.json()["cache_miss"] is True
        assert miss.json()["questions"] == []
        assert len(llm_calls) == 0

        # 2. Live fast_start request falls back gracefully to note-grounded MCQs on 503
        fb = client.post(
            "/api/v1/tests/generate",
            json={
                "student_id": str(sid),
                "topic": "Von Neumann Architecture",
                "subject": "os",
                "num_questions": 5,
                "fast_start": True,
            },
        )
        assert fb.status_code == 200, fb.text
        fb_qs = fb.json()["questions"]
        assert len(fb_qs) == 5
        assert all(len(q["options"]) == 4 and q["correct_answer"] in q["options"] for q in fb_qs)
        # Synthetic fallback must NOT overwrite permanent Redis topic cache
        assert fake_redis.store == {}

        # 3. Once Redis has real LLM questions, cache_only=True serves them immediately
        question_pool_service.save_topic_pool(
            str(sid), "Von Neumann Architecture", _sample_mcqs("Von Neumann Architecture", "LLM", count=5)
        )
        hit = client.post(
            "/api/v1/tests/generate",
            json={
                "student_id": str(sid),
                "topic": "Von Neumann Architecture",
                "subject": "os",
                "num_questions": 5,
                "cache_only": True,
            },
        )
        assert hit.status_code == 200
        assert len(hit.json()["questions"]) == 5
        assert hit.json()["questions"][0]["question_text"].startswith("LLM")


def test_single_doc_pool_question_and_short_notes_top_up_to_five():
    fake_redis = _FakeRedis()
    db = _TopicTestDB()
    sid = uuid.uuid4()
    student = SimpleNamespace(student_id=sid, email="s@example.com", full_name="Student")
    db.students[str(sid)] = student
    doc_id = uuid.uuid4()
    doc = SimpleNamespace(document_id=doc_id, student_id=sid, filename="DAA UNIT-4.pdf", subject="DAA")
    db.documents.append(doc)
    # Short 134-char scanned summary chunk (real failure case!)
    db.chunks.append(
        SimpleNamespace(
            chunk_id=uuid.uuid4(),
            student_id=sid,
            document_id=doc_id,
            text_content=(
                "Course Study Notes: DAA UNIT-4.pdf\n"
                "Subject: DAA\n"
                "This document contains reference materials, diagrams, and scanned study notes for DAA."
            ),
        )
    )

    def _failing_llm(context, num_questions, guidelines=None):
        raise RuntimeError("503 UNAVAILABLE")

    fake_llm = SimpleNamespace(
        llm=object(),
        generate_test_questions=_failing_llm,
        is_in_cooldown=lambda: False,
        note_timeout_failure=lambda: None,
    )
    client = _make_client(db, {"current": student})

    with patch.object(question_pool_service, "redis_client", fake_redis), patch(
        "app.api.routes.get_llm_service", return_value=fake_llm
    ):
        # Doc pool has ONLY 1 question matching "Material Type"
        question_pool_service.save_document_question_pool(
            [doc], _sample_mcqs("Material Type", "DocSingle", count=1), student_id=str(sid)
        )
        # Stale 1-item topic pool also exists
        question_pool_service.save_topic_pool(
            str(sid), "Material Type", _sample_mcqs("Material Type", "DocSingle", count=1)
        )

        # Must NEVER short-circuit at 1 question when 5 were requested!
        resp = client.post(
            "/api/v1/tests/generate",
            json={
                "student_id": str(sid),
                "topic": "Material Type",
                "subject": "DAA",
                "num_questions": 5,
                "fast_start": True,
                "guidelines": question_pool_service.build_targeted_guidelines("Material Type", "DAA"),
            },
        )
        assert resp.status_code == 200, resp.text
        qs = resp.json()["questions"]
        assert len(qs) == 5
        assert qs[0]["question_text"].startswith("DocSingle")
        assert all(len(q["options"]) == 4 and q["correct_answer"] in q["options"] for q in qs)

        # Also test LLM returning only 1 question -> padded to 5, without overwriting topic cache with 1 item
        fake_llm_partial = SimpleNamespace(
            llm=object(),
            generate_test_questions=lambda ctx, n, guidelines=None: _sample_mcqs("Course Overview", "PartialLLM", count=1),
            is_in_cooldown=lambda: False,
            note_timeout_failure=lambda: None,
        )
        with patch("app.api.routes.get_llm_service", return_value=fake_llm_partial):
            resp2 = client.post(
                "/api/v1/tests/generate",
                json={
                    "student_id": str(sid),
                    "topic": "Course Overview",
                    "subject": "DAA",
                    "num_questions": 5,
                    "fast_start": True,
                    "guidelines": question_pool_service.build_targeted_guidelines("Course Overview", "DAA"),
                },
            )
            assert resp2.status_code == 200, resp2.text
            assert len(resp2.json()["questions"]) == 5
            topic_key = question_pool_service.build_topic_pool_key(str(sid), "Course Overview")
            assert topic_key not in fake_redis.store


def test_subject_chunks_used_before_cross_subject_vector_fallback():
    db = _TopicTestDB()
    sid = uuid.uuid4()
    student = SimpleNamespace(student_id=sid, email="s@example.com", full_name="Student")
    db.students[str(sid)] = student
    daa_doc = uuid.uuid4()
    os_doc = uuid.uuid4()
    db.documents.extend([
        SimpleNamespace(document_id=daa_doc, student_id=sid, filename="DAA UNIT-4.pdf", subject="DAA"),
        SimpleNamespace(document_id=os_doc, student_id=sid, filename="Operating-System-.pdf", subject="os"),
    ])
    db.chunks.extend([
        SimpleNamespace(chunk_id=uuid.uuid4(), student_id=sid, document_id=os_doc, text_content="Paging and TLB performance."),
        SimpleNamespace(chunk_id=uuid.uuid4(), student_id=sid, document_id=daa_doc, text_content="Dynamic programming and greedy algorithms in DAA Unit 4."),
    ])

    captured = []

    def _cap_llm(context, num_questions, guidelines=None):
        captured.append(context)
        return _sample_mcqs("Comprehensive Content", "DAA", count=num_questions)

    fake_llm = SimpleNamespace(llm=object(), generate_test_questions=_cap_llm, is_in_cooldown=lambda: False)
    client = _make_client(db, {"current": student})

    def _fail_vector(*args, **kwargs):
        raise AssertionError("Cross-subject vector fallback should not run when subject chunks exist")

    with patch.object(question_pool_service, "redis_client", _FakeRedis()), patch(
        "app.api.routes.get_llm_service", return_value=fake_llm
    ), patch("app.api.routes.retrieve_relevant_chunks", side_effect=_fail_vector):
        resp = client.post(
            "/api/v1/tests/generate",
            json={
                "student_id": str(sid),
                "topic": "Comprehensive Content",
                "subject": "DAA",
                "num_questions": 5,
                "fast_start": True,
            },
        )
        assert resp.status_code == 200, resp.text
        assert len(resp.json()["questions"]) == 5
        assert captured and "Dynamic programming" in captured[0]
        assert "Paging and TLB" not in captured[0]


