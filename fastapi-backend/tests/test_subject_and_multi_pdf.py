import os
import sys
import uuid
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import patch

sys.path.append(os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
sys.path.append(os.path.abspath(os.path.join(os.path.dirname(__file__), "../..")))

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.routes import router as api_router
from app.services.auth_service import get_current_student
from app.services.rag_service import retrieve_subject_chunks_fast
from app.services.revision_service import (
    balance_workload,
    record_topic_review,
    update_revision_settings,
)
from app.services.struggle_service import get_top_struggles
from database.models import (
    Document,
    KnowledgeChunk,
    MasterySnapshot,
    RevisionHistory,
    RevisionSchedule,
    Student,
    StudentMastery,
    StudentMasteryHistory,
    StudentRevisionSettings,
    StudentSubject,
    SyllabusWeight,
    Test,
    TestQuestion,
)
from database.session import get_db


def _norm_cmp(a, b):
    if isinstance(a, uuid.UUID) or isinstance(b, uuid.UUID):
        return str(a) == str(b)
    return a == b


class _FakeQuery:
    """Minimal SQLAlchemy query stub that evaluates equality/IN/ilike/UUID filters."""

    def __init__(self, rows, db_ref, entities):
        self._rows = list(rows)
        self._db = db_ref
        self._entities = entities
        self._limit = None
        self._offset = 0

    def _extract_attr_name(self, expr):
        if hasattr(expr, "key") and expr.key:
            return expr.key
        clause_list = getattr(expr, "clauses", None)
        if clause_list is not None:
            inner = getattr(clause_list, "clauses", None)
            if inner:
                return self._extract_attr_name(inner[0])
            try:
                inner_list = list(clause_list)
                if inner_list:
                    return self._extract_attr_name(inner_list[0])
            except TypeError:
                pass
        element = getattr(expr, "element", None)
        if element is not None:
            return self._extract_attr_name(element)
        return None

    def _unwrap_val(self, node):
        val = getattr(node, "value", None)
        if val is not None:
            return val
        element = getattr(node, "element", None)
        if element is not None:
            return self._unwrap_val(element)
        clauses = getattr(node, "clauses", None)
        if clauses is not None:
            inner = getattr(clauses, "clauses", clauses)
            return [self._unwrap_val(c) for c in inner]
        return None

    def _eval_criterion(self, row, crit):
        op_name = getattr(getattr(crit, "operator", None), "__name__", "")
        left = getattr(crit, "left", None)
        right = getattr(crit, "right", None)
        if left is None or right is None:
            clauses = getattr(crit, "clauses", None)
            if clauses is not None:
                cls_name = type(crit).__name__.lower()
                if "or" in cls_name:
                    return any(self._eval_criterion(row, c) for c in clauses)
                return all(self._eval_criterion(row, c) for c in clauses)
            return True

        attr = self._extract_attr_name(left)
        if not attr or not hasattr(row, attr):
            return True
        row_val = getattr(row, attr)
        val = self._unwrap_val(right)

        if op_name in ("eq", "__eq__"):
            if isinstance(row_val, str) and isinstance(val, str):
                if "lower" in str(left).lower() or "lower" in str(right).lower():
                    return row_val.strip().lower() == val.strip().lower()
                return row_val == val
            return _norm_cmp(row_val, val)
        if op_name in ("ilike_op", "ilike"):
            needle = str(val or "").replace("%", "").lower()
            return needle in str(row_val or "").lower()
        if op_name in ("in_op", "in"):
            vals = val if isinstance(val, (list, tuple, set)) else [val]
            return any(_norm_cmp(row_val, v) for v in vals)
        if op_name in ("is_", "is_op") and val is None:
            return row_val is None
        return True

    def filter(self, *criteria):
        filtered = self._rows
        for crit in criteria:
            filtered = [r for r in filtered if self._eval_criterion(r, crit)]
        self._rows = filtered
        return self

    def filter_by(self, **kwargs):
        self._rows = [
            r for r in self._rows if all(_norm_cmp(getattr(r, k, None), v) for k, v in kwargs.items())
        ]
        return self

    def join(self, *args, **kwargs):
        return self

    def outerjoin(self, *args, **kwargs):
        return self

    def distinct(self):
        return self

    def order_by(self, *args, **kwargs):
        return self

    def offset(self, n):
        self._offset = int(n or 0)
        return self

    def limit(self, n):
        self._limit = int(n)
        return self

    def _sliced(self):
        items = self._rows[self._offset :]
        if self._limit is not None:
            items = items[: self._limit]
        if (
            len(self._entities) == 1
            and hasattr(self._entities[0], "key")
            and hasattr(self._entities[0], "class_")
        ):
            attr = self._entities[0].key
            return [(getattr(r, attr),) for r in items]
        return items

    def all(self):
        return self._sliced()

    def first(self):
        items = self._sliced()
        return items[0] if items else None

    def count(self):
        return len(self._rows)

    def delete(self, synchronize_session=False):
        target = self._entities[0]
        model = getattr(target, "class_", target)
        to_remove = {id(r) for r in self._rows}
        if model in self._db.tables:
            before = len(self._db.tables[model])
            self._db.tables[model] = [
                r for r in self._db.tables[model] if id(r) not in to_remove
            ]
            return before - len(self._db.tables[model])
        return 0


class _FakeDB:
    def __init__(self, tables=None):
        self.tables = {
            Student: [],
            StudentSubject: [],
            Document: [],
            KnowledgeChunk: [],
            StudentMastery: [],
            StudentMasteryHistory: [],
            MasterySnapshot: [],
            RevisionSchedule: [],
            RevisionHistory: [],
            StudentRevisionSettings: [],
            Test: [],
            TestQuestion: [],
            SyllabusWeight: [],
        }
        if tables:
            self.tables.update(tables)
        self.added = []
        self.commits = 0

    def query(self, *entities):
        target = entities[0]
        model = getattr(target, "class_", target)
        rows = self.tables.get(model, [])
        return _FakeQuery(rows, self, entities)

    def add(self, obj):
        self.added.append(obj)
        cls = type(obj)
        if cls in self.tables:
            self.tables[cls].append(obj)

    def add_all(self, objs):
        for obj in objs or []:
            self.add(obj)

    def delete(self, obj):
        for model, rows in self.tables.items():
            if obj in rows:
                self.tables[model] = [r for r in rows if r is not obj]

    def commit(self):
        self.commits += 1

    def flush(self):
        for obj in self.added:
            if isinstance(obj, Document) and getattr(obj, "document_id", None) is None:
                obj.document_id = uuid.uuid4()
            if isinstance(obj, KnowledgeChunk) and getattr(obj, "chunk_id", None) is None:
                obj.chunk_id = uuid.uuid4()

    def refresh(self, obj):
        pass

    def rollback(self):
        pass


def _make_client(db_stub, student_uuid):
    test_app = FastAPI()
    test_app.include_router(api_router, prefix="/api/v1")

    def _override_get_db():
        yield db_stub

    def _override_current_student():
        return SimpleNamespace(
            student_id=student_uuid,
            email="student@example.com",
            full_name="Test Student",
        )

    test_app.dependency_overrides[get_db] = _override_get_db
    test_app.dependency_overrides[get_current_student] = _override_current_student
    return TestClient(test_app)


def test_subjects_endpoints_persist_and_resolve_canonical_case():
    student_id = uuid.uuid4()
    other_id = uuid.uuid4()
    db = _FakeDB(
        {
            Student: [
                SimpleNamespace(student_id=student_id, full_name="Student"),
                SimpleNamespace(student_id=other_id, full_name="Other Student"),
            ],
            Document: [
                SimpleNamespace(
                    document_id=uuid.uuid4(),
                    student_id=student_id,
                    filename="os_notes.pdf",
                    subject="Operating Systems",
                    processing_status="completed",
                )
            ],
            StudentSubject: [],
            StudentMastery: [
                SimpleNamespace(
                    mastery_id=uuid.uuid4(),
                    student_id=student_id,
                    subject="Orphan Mastery Subject",
                    topic="Old Topic",
                    mastery_score=0.5,
                )
            ],
        }
    )
    client = _make_client(db, student_id)

    # Orphan mastery rows must not pollute the upload subject dropdown before any PDF/subject is added
    res_initial = client.get(f"/api/v1/subjects/{student_id}")
    assert res_initial.status_code == 200
    assert res_initial.json()["subjects"] == ["Operating Systems"]

    # Case-insensitive match against existing Document subject resolves canonically and persists once
    res_dup = client.post(
        "/api/v1/subjects",
        json={"student_id": str(student_id), "name": "  operating systems  "},
    )
    assert res_dup.status_code == 200
    body_dup = res_dup.json()
    assert body_dup["subject"] == "Operating Systems"
    assert body_dup["subjects"] == ["Operating Systems"]
    assert len(db.tables[StudentSubject]) == 1
    assert db.tables[StudentSubject][0].name == "Operating Systems"

    # Repeating with another casing should not create a duplicate row
    res_dup_again = client.post(
        "/api/v1/subjects",
        json={"student_id": str(student_id), "name": "OPERATING SYSTEMS"},
    )
    assert res_dup_again.status_code == 200
    assert res_dup_again.json()["subject"] == "Operating Systems"
    assert len(db.tables[StudentSubject]) == 1

    # Adding a brand-new subject persists a second StudentSubject row
    res_new = client.post(
        "/api/v1/subjects",
        json={"student_id": str(student_id), "name": "Computer Networks"},
    )
    assert res_new.status_code == 200
    body_new = res_new.json()
    assert body_new["subject"] == "Computer Networks"
    assert set(body_new["subjects"]) == {"Operating Systems", "Computer Networks"}
    assert len(db.tables[StudentSubject]) == 2

    # Listing returns persisted subjects
    res_list = client.get(f"/api/v1/subjects/{student_id}")
    assert res_list.status_code == 200
    assert set(res_list.json()["subjects"]) == {"Operating Systems", "Computer Networks"}

    # Cannot read another student's subjects
    res_forbidden = client.get(f"/api/v1/subjects/{other_id}")
    assert res_forbidden.status_code == 403


def test_multi_pdf_same_subject_interleaves_chunks_and_preserves_subject():
    student_id = uuid.uuid4()
    doc1_id = uuid.uuid4()
    doc2_id = uuid.uuid4()

    doc1 = SimpleNamespace(
        document_id=doc1_id,
        student_id=student_id,
        filename="os_unit1.pdf",
        subject="Operating Systems",
        processing_status="completed",
    )
    doc2 = SimpleNamespace(
        document_id=doc2_id,
        student_id=student_id,
        filename="os_unit2.pdf",
        subject="Operating Systems",
        processing_status="completed",
    )
    chunks = [
        SimpleNamespace(
            chunk_id=uuid.uuid4(),
            student_id=student_id,
            document_id=doc1_id,
            chunk_index=0,
            text_content="UNIT1_SCHEDULING Round robin and SJF CPU scheduling algorithms.",
        ),
        SimpleNamespace(
            chunk_id=uuid.uuid4(),
            student_id=student_id,
            document_id=doc1_id,
            chunk_index=1,
            text_content="UNIT1_PROCESS Process control block stores registers and state.",
        ),
        SimpleNamespace(
            chunk_id=uuid.uuid4(),
            student_id=student_id,
            document_id=doc2_id,
            chunk_index=0,
            text_content="UNIT2_DEADLOCKS Coffman conditions for deadlock prevention.",
        ),
        SimpleNamespace(
            chunk_id=uuid.uuid4(),
            student_id=student_id,
            document_id=doc2_id,
            chunk_index=1,
            text_content="UNIT2_PAGING Virtual memory page replacement algorithms.",
        ),
    ]
    db = _FakeDB(
        {
            Student: [SimpleNamespace(student_id=student_id, full_name="Student")],
            Document: [doc1, doc2],
            KnowledgeChunk: chunks,
        }
    )
    client = _make_client(db, student_id)

    captured = {}

    def _fake_generate_questions(context, num_questions=5, difficulty="medium", **kwargs):
        captured["context"] = context
        return [
            {
                "question_text": "What does Round Robin scheduling use?",
                "options": ["A) Time quantum", "B) Stack", "C) Cache", "D) Semaphore"],
                "correct_option": "A",
                "topic": "CPU Scheduling",
                "explanation": "Round robin gives each ready process a fixed time slice.",
                "source_citation": "os_unit1.pdf",
            },
            {
                "question_text": "Which conditions cause deadlock?",
                "options": ["A) Coffman conditions", "B) Thrashing", "C) Spooling", "D) Swapping"],
                "correct_option": "A",
                "topic": "Deadlocks",
                "explanation": "Mutual exclusion, hold and wait, no preemption, circular wait.",
                "source_citation": "os_unit2.pdf",
            },
        ]

    with patch(
        "app.services.question_pool_service.sample_questions_for_documents",
        return_value=[],
    ), patch(
        "app.api.routes.get_llm_service",
        return_value=SimpleNamespace(
            llm=object(),
            generate_test_questions=_fake_generate_questions,
        ),
    ):
        res = client.post(
            "/api/v1/tests/generate",
            json={
                "student_id": str(student_id),
                "document_ids": [str(doc1_id), str(doc2_id)],
                "num_questions": 2,
                "difficulty": "medium",
                "mode": "quiz",
            },
        )

    assert res.status_code == 200
    payload = res.json()
    assert payload["success"] is True
    assert "[SOURCE DOCUMENT: os_unit1.pdf]" in captured["context"]
    assert "[SOURCE DOCUMENT: os_unit2.pdf]" in captured["context"]
    assert "UNIT1_SCHEDULING" in captured["context"]
    assert "UNIT2_DEADLOCKS" in captured["context"]
    assert all(q["subject"] == "Operating Systems" for q in payload["questions"])


def test_struggles_endpoint_filters_by_subject():
    student_id = uuid.uuid4()
    db = _FakeDB({Student: [SimpleNamespace(student_id=student_id, full_name="Student")]})
    client = _make_client(db, student_id)

    struggle_rows = [
        {"topic": "Deadlocks", "subject": "Operating Systems", "mastery_probability": 0.25},
        {"topic": "TCP Congestion", "subject": "Computer Networks", "mastery_probability": 0.30},
        {"topic": "Paging", "subject": "Operating Systems", "mastery_probability": 0.35},
    ]

    with patch("app.services.mastery_service.redis_client", None), patch(
        "app.api.routes.get_top_struggles", return_value=struggle_rows
    ), patch("app.services.question_pool_service.schedule_topic_prewarm"):
        res_filtered = client.get(
            f"/api/v1/struggles/{student_id}?subject=operating%20systems&limit=10"
        )
        res_all = client.get(f"/api/v1/struggles/{student_id}")

    assert res_filtered.status_code == 200
    filtered = res_filtered.json()
    assert filtered["count"] == 2
    assert [item["topic"] for item in filtered["top_struggles"]] == ["Deadlocks", "Paging"]

    assert res_all.status_code == 200
    assert len(res_all.json()["top_struggles"]) == 3


def test_retrieve_subject_chunks_fast_balances_across_multiple_pdfs():
    student_id = uuid.uuid4()
    doc1_id = uuid.uuid4()
    doc2_id = uuid.uuid4()

    db = _FakeDB(
        {
            Document: [
                SimpleNamespace(
                    document_id=doc1_id,
                    student_id=student_id,
                    subject="Operating Systems",
                    filename="os_part1.pdf",
                ),
                SimpleNamespace(
                    document_id=doc2_id,
                    student_id=student_id,
                    subject="Operating Systems",
                    filename="os_part2.pdf",
                ),
            ],
            KnowledgeChunk: [
                SimpleNamespace(
                    chunk_id=uuid.uuid4(),
                    student_id=student_id,
                    document_id=doc1_id,
                    chunk_index=i,
                    text_content=f"Part1 chunk {i}",
                )
                for i in range(4)
            ]
            + [
                SimpleNamespace(
                    chunk_id=uuid.uuid4(),
                    student_id=student_id,
                    document_id=doc2_id,
                    chunk_index=i,
                    text_content=f"Part2 chunk {i}",
                )
                for i in range(4)
            ],
        }
    )

    chunks = retrieve_subject_chunks_fast(db, str(student_id), "Operating Systems", top_k=4)
    assert len(chunks) == 4
    doc1_count = sum(1 for c in chunks if c.document_id == doc1_id)
    doc2_count = sum(1 for c in chunks if c.document_id == doc2_id)
    assert doc1_count == 2
    assert doc2_count == 2


def test_record_topic_review_updates_sm2_without_mutating_mastery():
    student_id = uuid.uuid4()
    schedule_id = uuid.uuid4()
    wrong_mastery_id = uuid.uuid4()
    right_mastery_id = uuid.uuid4()

    schedule = SimpleNamespace(
        id=schedule_id,
        student_id=student_id,
        subject="Operating Systems",
        topic="Scheduling",
        repetition_number=0,
        easiness_factor=2.5,
        interval_days=1,
        next_review_date=datetime.now(timezone.utc).date(),
        last_reviewed_at=None,
        status="PENDING",
    )
    wrong_mastery = SimpleNamespace(
        mastery_id=wrong_mastery_id,
        student_id=student_id,
        subject="Cloud Computing",
        topic="Scheduling",
        total_questions=10,
        correct_answers=5,
        mastery_score=0.5,
    )
    right_mastery = SimpleNamespace(
        mastery_id=right_mastery_id,
        student_id=student_id,
        subject="Operating Systems",
        topic="Scheduling",
        total_questions=10,
        correct_answers=5,
        mastery_score=0.5,
    )

    db = _FakeDB(
        {
            RevisionSchedule: [schedule],
            StudentMastery: [wrong_mastery, right_mastery],
        }
    )

    updated_schedule = record_topic_review(db, student_id, schedule_id, quality_score=5)

    assert updated_schedule.id == schedule_id
    assert updated_schedule.status == "COMPLETED"
    assert updated_schedule.repetition_number == 1
    assert right_mastery.mastery_score == 0.5
    assert right_mastery.total_questions == 10
    assert right_mastery.correct_answers == 5
    assert wrong_mastery.mastery_score == 0.5


def test_process_pdf_task_stores_chunks_without_blocking_on_remote_api(tmp_path):
    from worker.tasks import process_pdf_task

    student_id = uuid.uuid4()
    pdf_file = tmp_path / "os_notes.pdf"
    pdf_file.write_bytes(b"%PDF-1.4\n%fake content")

    db = _FakeDB({Student: [SimpleNamespace(student_id=student_id, full_name="Student")]})
    db.close = lambda: None

    def _boom_remote(*args, **kwargs):
        raise AssertionError("Remote embedding/LLM must not block process_pdf_task")

    with patch("worker.tasks.SessionLocal", return_value=db), patch(
        "worker.tasks.extract_text_from_pdf",
        return_value="Process scheduling and memory management notes in operating systems.",
    ), patch("worker.tasks.chunk_text", return_value=["Process scheduling notes", "Memory management notes"]), patch(
        "worker.tasks.get_embedding_service", side_effect=_boom_remote
    ), patch(
        "app.services.question_pool_service.prewarm_document_pool", side_effect=_boom_remote
    ):
        result = process_pdf_task(
            str(pdf_file),
            "os_notes.pdf",
            str(student_id),
            "Operating Systems",
        )

    assert result["status"] == "success"
    assert result["chunks_created"] == 2
    assert len(db.tables[Document]) == 1
    assert len(db.tables[KnowledgeChunk]) == 2
    assert all(len(c.embedding) == 1536 for c in db.tables[KnowledgeChunk])
    assert not pdf_file.exists()


def test_embed_document_chunks_upgrades_only_when_semantic_succeeds():
    from worker.tasks import embed_document_chunks_task

    student_id = uuid.uuid4()
    doc_id = uuid.uuid4()
    initial_vec = [0.1] * 1536
    semantic_vec = [0.9] * 1536
    chunk = SimpleNamespace(
        chunk_id=uuid.uuid4(),
        student_id=student_id,
        document_id=doc_id,
        text_content="Virtual memory paging",
        embedding=initial_vec,
        created_at=datetime.now(timezone.utc),
    )
    db = _FakeDB({KnowledgeChunk: [chunk]})
    db.close = lambda: None

    # 1. When semantic generation fails/times out (used_semantic=False), keep instant vector
    fake_svc_fail = SimpleNamespace(
        embeddings_model=object(),
        generate_semantic_embeddings_batch=lambda texts: ([], False),
    )
    with patch("worker.tasks.SessionLocal", return_value=db), patch(
        "worker.tasks.get_embedding_service", return_value=fake_svc_fail
    ):
        res_skip = embed_document_chunks_task(str(doc_id), str(student_id))

    assert res_skip["status"] == "kept_instant_vectors"
    assert chunk.embedding == initial_vec

    # 2. When semantic generation succeeds, upgrade vector in place
    fake_svc_ok = SimpleNamespace(
        embeddings_model=object(),
        generate_semantic_embeddings_batch=lambda texts: ([semantic_vec], True),
    )
    with patch("worker.tasks.SessionLocal", return_value=db), patch(
        "worker.tasks.get_embedding_service", return_value=fake_svc_ok
    ):
        res_ok = embed_document_chunks_task(str(doc_id), str(student_id))

    assert res_ok == {"status": "upgraded", "chunks": 1}
    assert chunk.embedding == semantic_vec


def test_delete_document_deletes_only_pdf_and_keeps_subject_and_progress():
    student_id = uuid.uuid4()
    doc_id = uuid.uuid4()
    sched_id = uuid.uuid4()
    mastery_id = uuid.uuid4()

    db = _FakeDB(
        {
            Student: [SimpleNamespace(student_id=student_id, full_name="Student")],
            StudentSubject: [
                SimpleNamespace(subject_id=uuid.uuid4(), student_id=student_id, name="Operating Systems")
            ],
            Document: [
                SimpleNamespace(
                    document_id=doc_id,
                    student_id=student_id,
                    filename="os.pdf",
                    subject="Operating Systems",
                )
            ],
            KnowledgeChunk: [
                SimpleNamespace(chunk_id=uuid.uuid4(), student_id=student_id, document_id=doc_id, text_content="Locks")
            ],
            StudentMastery: [
                SimpleNamespace(
                    mastery_id=mastery_id,
                    student_id=student_id,
                    subject="Operating Systems",
                    topic="Lock Variables",
                    mastery_score=0.15,
                    correct_answers=1,
                    total_questions=6,
                    is_archived=False,
                    created_at=datetime.now(timezone.utc),
                    updated_at=datetime.now(timezone.utc),
                )
            ],
            RevisionSchedule: [
                SimpleNamespace(
                    id=sched_id,
                    student_id=student_id,
                    subject="Operating Systems",
                    topic="Lock Variables",
                    status="PENDING",
                )
            ],
            RevisionHistory: [
                SimpleNamespace(id=1, schedule_id=sched_id, quality=2, was_success=False)
            ],
        }
    )
    client = _make_client(db, student_id)

    with patch("app.services.question_pool_service.invalidate_document_pools"), patch(
        "app.services.mastery_service.redis_client", None
    ):
        resp = client.delete(f"/api/v1/documents/{doc_id}")

    assert resp.status_code == 200
    body = resp.json()
    assert body["cleanup_mode"] is None
    assert body["remaining_subject_docs"] == 0
    assert db.tables[Document] == []
    assert db.tables[KnowledgeChunk] == []
    # Subject, study planner items, and mastery progress remain intact when only the PDF is removed
    assert len(db.tables[StudentSubject]) == 1
    assert len(db.tables[RevisionSchedule]) == 1
    assert len(db.tables[RevisionHistory]) == 1
    assert len(db.tables[StudentMastery]) == 1
    assert db.tables[StudentMastery][0].is_archived is False
    assert len(get_top_struggles(db, student_id, top_n=5)) == 1


def test_delete_subject_notes_only_clears_struggles_and_planner_keeps_history():
    student_id = uuid.uuid4()
    doc_id = uuid.uuid4()
    sched_id = uuid.uuid4()
    mastery_id = uuid.uuid4()

    db = _FakeDB(
        {
            Student: [SimpleNamespace(student_id=student_id, full_name="Student")],
            StudentSubject: [
                SimpleNamespace(subject_id=uuid.uuid4(), student_id=student_id, name="Operating Systems")
            ],
            Document: [
                SimpleNamespace(
                    document_id=doc_id,
                    student_id=student_id,
                    filename="os.pdf",
                    subject="Operating Systems",
                )
            ],
            KnowledgeChunk: [
                SimpleNamespace(chunk_id=uuid.uuid4(), student_id=student_id, document_id=doc_id, text_content="Locks")
            ],
            StudentMastery: [
                SimpleNamespace(
                    mastery_id=mastery_id,
                    student_id=student_id,
                    subject="Operating Systems",
                    topic="Lock Variables",
                    mastery_score=0.15,
                    correct_answers=1,
                    total_questions=6,
                    is_archived=False,
                    created_at=datetime.now(timezone.utc),
                    updated_at=datetime.now(timezone.utc),
                )
            ],
            RevisionSchedule: [
                SimpleNamespace(
                    id=sched_id,
                    student_id=student_id,
                    subject="Operating Systems",
                    topic="Lock Variables",
                    status="PENDING",
                )
            ],
            RevisionHistory: [
                SimpleNamespace(id=1, schedule_id=sched_id, quality=2, was_success=False)
            ],
        }
    )
    client = _make_client(db, student_id)

    with patch("app.services.question_pool_service.invalidate_document_pools"), patch(
        "app.services.mastery_service.redis_client", None
    ):
        resp = client.delete(
            f"/api/v1/subjects/{student_id}?subject=Operating%20Systems&mode=notes_only"
        )

    assert resp.status_code == 200
    body = resp.json()
    assert body["mode"] == "notes_only"
    assert db.tables[Document] == []
    assert db.tables[KnowledgeChunk] == []
    assert db.tables[StudentSubject] == []
    assert db.tables[RevisionSchedule] == []
    assert db.tables[RevisionHistory] == []
    # Mastery stays in Profile & Parents Dashboard, while Top Struggles skips archived rows
    assert len(db.tables[StudentMastery]) == 1
    assert db.tables[StudentMastery][0].is_archived is True
    assert get_top_struggles(db, student_id, top_n=5) == []

    res_mastery = client.get(f"/api/v1/mastery/{student_id}")
    assert res_mastery.status_code == 200
    assert len(res_mastery.json()["mastery"]) == 1


def test_delete_subject_reset_progress_wipes_all_records_and_isolates_other_subjects():
    student_id = uuid.uuid4()
    os_doc_id = uuid.uuid4()
    cn_doc_id = uuid.uuid4()
    os_test_id = uuid.uuid4()
    os_sched_id = uuid.uuid4()
    os_mastery_id = uuid.uuid4()

    db = _FakeDB(
        {
            Student: [SimpleNamespace(student_id=student_id, full_name="Student")],
            StudentSubject: [
                SimpleNamespace(subject_id=uuid.uuid4(), student_id=student_id, name="Operating Systems"),
                SimpleNamespace(subject_id=uuid.uuid4(), student_id=student_id, name="Computer Networks"),
            ],
            Document: [
                SimpleNamespace(document_id=os_doc_id, student_id=student_id, filename="os1.pdf", subject="Operating Systems"),
                SimpleNamespace(document_id=cn_doc_id, student_id=student_id, filename="cn1.pdf", subject="Computer Networks"),
            ],
            KnowledgeChunk: [
                SimpleNamespace(chunk_id=uuid.uuid4(), student_id=student_id, document_id=os_doc_id, text_content="OS"),
                SimpleNamespace(chunk_id=uuid.uuid4(), student_id=student_id, document_id=cn_doc_id, text_content="CN"),
            ],
            StudentMastery: [
                SimpleNamespace(
                    mastery_id=os_mastery_id,
                    student_id=student_id,
                    subject="Operating Systems",
                    topic="Deadlocks",
                    mastery_score=0.2,
                    correct_answers=1,
                    total_questions=5,
                    is_archived=False,
                    created_at=datetime.now(timezone.utc),
                    updated_at=datetime.now(timezone.utc),
                ),
                SimpleNamespace(
                    mastery_id=uuid.uuid4(),
                    student_id=student_id,
                    subject="Computer Networks",
                    topic="TCP",
                    mastery_score=0.8,
                    correct_answers=4,
                    total_questions=5,
                    is_archived=False,
                    created_at=datetime.now(timezone.utc),
                    updated_at=datetime.now(timezone.utc),
                ),
            ],
            StudentMasteryHistory: [
                SimpleNamespace(
                    history_id=uuid.uuid4(),
                    student_id=student_id,
                    mastery_id=os_mastery_id,
                    subject="Operating Systems",
                    topic="Deadlocks",
                    mastery_score=0.2,
                )
            ],
            MasterySnapshot: [
                SimpleNamespace(
                    snapshot_id=uuid.uuid4(),
                    student_id=student_id,
                    subject="Operating Systems",
                    topic="Deadlocks",
                    correct_answers=1,
                    total_questions=5,
                    mastery_score=0.2,
                )
            ],
            RevisionSchedule: [
                SimpleNamespace(
                    id=os_sched_id,
                    student_id=student_id,
                    subject="Operating Systems",
                    topic="Deadlocks",
                    status="PENDING",
                )
            ],
            RevisionHistory: [
                SimpleNamespace(id=10, schedule_id=os_sched_id, quality=2, was_success=False)
            ],
            Test: [
                SimpleNamespace(test_id=os_test_id, student_id=student_id, title="OS Quiz", subject="Operating Systems")
            ],
            TestQuestion: [
                SimpleNamespace(question_id=uuid.uuid4(), test_id=os_test_id, topic="Deadlocks")
            ],
        }
    )
    client = _make_client(db, student_id)

    with patch("app.services.question_pool_service.invalidate_document_pools"), patch(
        "app.services.mastery_service.redis_client", None
    ):
        resp = client.delete(
            f"/api/v1/subjects/{student_id}?subject=operating%20systems"
        )

    assert resp.status_code == 200
    body = resp.json()
    assert body["mode"] == "reset_subject"
    assert body["deleted_documents"] == 1
    assert body["subjects"] == ["Computer Networks"]

    assert [d.subject for d in db.tables[Document]] == ["Computer Networks"]
    assert len(db.tables[KnowledgeChunk]) == 1
    assert [m.subject for m in db.tables[StudentMastery]] == ["Computer Networks"]
    assert db.tables[StudentMasteryHistory] == []
    assert db.tables[MasterySnapshot] == []
    assert db.tables[RevisionSchedule] == []
    assert db.tables[RevisionHistory] == []
    assert db.tables[Test] == []
    assert db.tables[TestQuestion] == []


def test_get_top_struggles_excludes_mastered_and_perfect_scores():
    student_id = uuid.uuid4()
    now = datetime.now(timezone.utc)
    db = _FakeDB(
        {
            StudentMastery: [
                SimpleNamespace(
                    mastery_id=uuid.uuid4(),
                    student_id=student_id,
                    subject="Operating Systems",
                    topic="Mastered Topic",
                    mastery_score=0.90,
                    correct_answers=3,
                    total_questions=4,
                    is_archived=False,
                    created_at=now,
                    updated_at=now,
                ),
                SimpleNamespace(
                    mastery_id=uuid.uuid4(),
                    student_id=student_id,
                    subject="Operating Systems",
                    topic="Perfect 1of1 Topic",
                    mastery_score=0.6461,
                    correct_answers=1,
                    total_questions=1,
                    is_archived=False,
                    created_at=now,
                    updated_at=now,
                ),
                SimpleNamespace(
                    mastery_id=uuid.uuid4(),
                    student_id=student_id,
                    subject="Operating Systems",
                    topic="Missed Topic",
                    mastery_score=0.1486,
                    correct_answers=0,
                    total_questions=1,
                    is_archived=False,
                    created_at=now,
                    updated_at=now,
                ),
            ]
        }
    )

    struggles = get_top_struggles(db, student_id, top_n=5)
    assert [s["topic"] for s in struggles] == ["Missed Topic"]


def test_sync_struggles_ignores_archived_fallback_and_balances_subjects():
    from app.services.revision_service import (
        _select_subject_balanced_struggles,
        sync_struggles_to_revision_schedule,
    )

    student_id = uuid.uuid4()
    now = datetime.now(timezone.utc)
    # Only subject is archived via Delete notes only -> Study Planner sync must produce 0 tasks
    db = _FakeDB(
        {
            StudentMastery: [
                SimpleNamespace(
                    mastery_id=uuid.uuid4(),
                    student_id=student_id,
                    subject="Operating Systems",
                    topic="Deadlocks",
                    mastery_score=0.15,
                    correct_answers=0,
                    total_questions=1,
                    is_archived=True,
                    created_at=now,
                    updated_at=now,
                )
            ]
        }
    )

    sync_struggles_to_revision_schedule(db, student_id)
    assert db.tables[RevisionSchedule] == []

    # Round-robin subject balancing ensures CN gets slots alongside OS
    mixed = [
        {"subject": "Operating Systems", "topic": "OS1", "struggle_score": 0.90},
        {"subject": "Operating Systems", "topic": "OS2", "struggle_score": 0.88},
        {"subject": "Operating Systems", "topic": "OS3", "struggle_score": 0.86},
        {"subject": "Computer Networks", "topic": "CN1", "struggle_score": 0.80},
        {"subject": "Computer Networks", "topic": "CN2", "struggle_score": 0.78},
    ]
    balanced = _select_subject_balanced_struggles(mixed, max_total=4)
    subjects_chosen = [item["subject"] for item in balanced]
    assert subjects_chosen.count("Operating Systems") == 2
    assert subjects_chosen.count("Computer Networks") == 2


def test_select_chunks_for_document_diversifies_across_sections():
    from app.api.routes import _select_chunks_for_document

    student_id = uuid.uuid4()
    doc_id = uuid.uuid4()
    db = _FakeDB(
        {
            KnowledgeChunk: [
                SimpleNamespace(
                    chunk_id=uuid.uuid4(),
                    student_id=student_id,
                    document_id=doc_id,
                    text_content=f"Section chunk index {i} content",
                )
                for i in range(16)
            ]
        }
    )

    picked = _select_chunks_for_document(
        db, student_id, doc_id, guidelines=None, limit=4, diversify=True
    )
    assert len(picked) == 4
    # Must span from early section through later sections (not all 0..3)
    indices = [int(text.split()[3]) for text in picked]
    assert indices == sorted(indices)
    assert indices[-1] >= 12


def test_determine_priority_thresholds_show_high_on_day_one_miss():
    from app.services.revision_service import determine_priority

    assert determine_priority(0.85, is_overdue=False) == "HIGH"
    assert determine_priority(0.75, is_overdue=False) == "HIGH"
    assert determine_priority(0.50, is_overdue=False) == "MEDIUM"
    assert determine_priority(0.45, is_overdue=False) == "MEDIUM"
    assert determine_priority(0.35, is_overdue=False) == "LOW"
    assert determine_priority(0.20, is_overdue=True) == "HIGH"


def test_mastering_topic_auto_completes_study_planner_tasks():
    from datetime import date, timedelta
    from app.services.mastery_service import update_mastery_score
    from app.services.revision_service import sync_struggles_to_revision_schedule

    student_id = uuid.uuid4()
    now = datetime.now(timezone.utc)
    today = date.today()
    tomorrow = today + timedelta(days=1)

    pending_today = SimpleNamespace(
        id=uuid.uuid4(),
        student_id=student_id,
        subject="Operating Systems",
        topic="Semaphores",
        struggle_score=0.85,
        priority="HIGH",
        repetition_number=0,
        easiness_factor=2.5,
        interval_days=1,
        estimated_minutes=20,
        next_review_date=today,
        last_reviewed_at=None,
        status="PENDING",
        created_at=now,
    )
    still_hard_tomorrow = SimpleNamespace(
        id=uuid.uuid4(),
        student_id=student_id,
        subject="Operating Systems",
        topic="Lock Variables",
        struggle_score=0.75,
        priority="HIGH",
        repetition_number=0,
        easiness_factor=2.18,
        interval_days=1,
        estimated_minutes=20,
        next_review_date=tomorrow,
        last_reviewed_at=now,
        status="COMPLETED",
        created_at=now,
    )
    revised_today_tomorrow = SimpleNamespace(
        id=uuid.uuid4(),
        student_id=student_id,
        subject="Operating Systems",
        topic="Threads & Multithreading",
        struggle_score=0.33,
        priority="LOW",
        repetition_number=1,
        easiness_factor=2.60,
        interval_days=1,
        estimated_minutes=18,
        next_review_date=tomorrow,
        last_reviewed_at=now,
        status="COMPLETED",
        created_at=now,
    )

    db = _FakeDB(
        {
            StudentMastery: [
                SimpleNamespace(
                    mastery_id=uuid.uuid4(),
                    student_id=student_id,
                    subject="Operating Systems",
                    topic="Semaphores",
                    mastery_score=0.77,
                    correct_answers=2,
                    total_questions=3,
                    is_archived=False,
                    created_at=now,
                    updated_at=now,
                ),
                SimpleNamespace(
                    mastery_id=uuid.uuid4(),
                    student_id=student_id,
                    subject="Operating Systems",
                    topic="Lock Variables",
                    mastery_score=0.90,
                    correct_answers=4,
                    total_questions=5,
                    is_archived=False,
                    created_at=now,
                    updated_at=now,
                ),
                SimpleNamespace(
                    mastery_id=uuid.uuid4(),
                    student_id=student_id,
                    subject="Operating Systems",
                    topic="Threads & Multithreading",
                    mastery_score=0.9702,
                    correct_answers=10,
                    total_questions=14,
                    is_archived=False,
                    created_at=now,
                    updated_at=now,
                ),
            ],
            RevisionSchedule: [pending_today, still_hard_tomorrow, revised_today_tomorrow],
        }
    )

    # Answering correctly crosses 0.85 -> update_mastery_score auto-completes the pending card
    with patch("app.services.mastery_service.redis_client", None):
        updated_mastery = update_mastery_score(
            db, student_id, "Operating Systems", "Semaphores", True
        )

    assert updated_mastery.mastery_score >= 0.85
    assert pending_today.status == "COMPLETED"
    assert pending_today.next_review_date == today

    # sync_struggles_to_revision_schedule also clears mastered Still Hard & Revised future cards
    sync_struggles_to_revision_schedule(db, student_id)
    assert still_hard_tomorrow.status == "COMPLETED"
    assert still_hard_tomorrow.next_review_date == today
    assert still_hard_tomorrow.last_reviewed_at is None
    assert still_hard_tomorrow.repetition_number == 1
    assert revised_today_tomorrow.status == "COMPLETED"
    assert revised_today_tomorrow.next_review_date == today
    assert revised_today_tomorrow.struggle_score == 0.0298
    assert revised_today_tomorrow.last_reviewed_at == now


def test_fallback_questions_strip_pdf_bullets_and_box_glyphs():
    from app.services.question_pool_service import synthesize_questions_from_context

    raw_context = (
        "[SOURCE DOCUMENT: os.pdf, Page 5]\n"
        "• Prevents starvation by gradually moving low□priority processes into priority queues.\n"
        "□ Job Queue consists of all processes entered into the operating system.\n"
        "\uf0b7 Ready Queue holds processes residing in main memory waiting for CPU execution.\n"
    )

    items = synthesize_questions_from_context(
        topic="Custom CPU Scheduling Queues",
        subject="Operating Systems",
        context=raw_context,
        num_questions=3,
    )
    assert len(items) == 3
    joined = " ".join(
        q["question_text"] + " " + " ".join(q["options"]) + " " + q.get("explanation", "")
        for q in items
    )
    for bad in ("•", "□", "\uf0b7"):
        assert bad not in joined
    assert "low-priority" in joined or "Priority" in joined or "Ready Queue" in joined


def test_balance_workload_pulls_overflow_back_when_daily_limit_increases():
    student_uuid = uuid.uuid4()
    today = date.today()
    tomorrow = today + timedelta(days=1)

    settings = StudentRevisionSettings(student_id=student_uuid, max_daily_minutes=60)
    t1 = RevisionSchedule(
        id=uuid.uuid4(),
        student_id=student_uuid,
        subject="operating system",
        topic="Process Scheduling Queues",
        struggle_score=0.88,
        priority="HIGH",
        estimated_minutes=22,
        repetition_number=0,
        interval_days=1,
        easiness_factor=2.5,
        last_reviewed_at=None,
        next_review_date=today,
        status="PENDING",
    )
    t2 = RevisionSchedule(
        id=uuid.uuid4(),
        student_id=student_uuid,
        subject="operating system",
        topic="Common System Components",
        struggle_score=0.85,
        priority="HIGH",
        estimated_minutes=21,
        repetition_number=0,
        interval_days=1,
        easiness_factor=2.5,
        last_reviewed_at=None,
        next_review_date=today,
        status="PENDING",
    )
    t3 = RevisionSchedule(
        id=uuid.uuid4(),
        student_id=student_uuid,
        subject="operating system",
        topic="Operating System Definitions",
        struggle_score=0.81,
        priority="HIGH",
        estimated_minutes=21,
        repetition_number=0,
        interval_days=1,
        easiness_factor=2.5,
        last_reviewed_at=None,
        next_review_date=today,
        status="PENDING",
    )

    db = _FakeDB(
        tables={
            StudentRevisionSettings: [settings],
            RevisionSchedule: [t1, t2, t3],
        }
    )

    balance_workload(db, str(student_uuid))
    assert t1.next_review_date == today
    assert t2.next_review_date == today
    assert t3.next_review_date == tomorrow

    update_revision_settings(db, str(student_uuid), 90)
    assert settings.max_daily_minutes == 90
    assert t1.next_review_date == today
    assert t2.next_review_date == today
    assert t3.next_review_date == today


def test_balance_workload_keeps_future_sm2_due_and_counts_completed_today():
    student_uuid = uuid.uuid4()
    today = date.today()
    tomorrow = today + timedelta(days=1)
    later = today + timedelta(days=3)
    now_utc = datetime.now(timezone.utc)

    settings = StudentRevisionSettings(student_id=student_uuid, max_daily_minutes=60)
    completed_today = RevisionSchedule(
        id=uuid.uuid4(),
        student_id=student_uuid,
        subject="operating system",
        topic="Already Revised Topic",
        struggle_score=0.70,
        priority="MEDIUM",
        estimated_minutes=45,
        repetition_number=1,
        interval_days=1,
        easiness_factor=2.5,
        last_reviewed_at=now_utc,
        next_review_date=tomorrow,
        status="COMPLETED",
    )
    overflow_pending = RevisionSchedule(
        id=uuid.uuid4(),
        student_id=student_uuid,
        subject="operating system",
        topic="Overflow Topic",
        struggle_score=0.82,
        priority="HIGH",
        estimated_minutes=21,
        repetition_number=0,
        interval_days=1,
        easiness_factor=2.5,
        last_reviewed_at=None,
        next_review_date=tomorrow,
        status="PENDING",
    )
    future_sm2_pending = RevisionSchedule(
        id=uuid.uuid4(),
        student_id=student_uuid,
        subject="operating system",
        topic="Future Spaced Topic",
        struggle_score=0.60,
        priority="MEDIUM",
        estimated_minutes=15,
        repetition_number=2,
        interval_days=3,
        easiness_factor=2.5,
        last_reviewed_at=now_utc,
        next_review_date=later,
        status="PENDING",
    )

    db = _FakeDB(
        tables={
            StudentRevisionSettings: [settings],
            RevisionSchedule: [completed_today, overflow_pending, future_sm2_pending],
        }
    )

    # 45m completed today leaves 15m on today and 15m on tomorrow under a 60m limit,
    # so the 21m pending task overflows to day+2 without exceeding tomorrow's 60m cap.
    balance_workload(db, str(student_uuid))
    assert completed_today.next_review_date == tomorrow
    assert overflow_pending.next_review_date == today + timedelta(days=2)
    assert future_sm2_pending.next_review_date == later

    # Increasing to 90m (45 + 21 <= 90) pulls the overflow task back to today
    # without pulling the COMPLETED review or the +3d SM-2 future review.
    update_revision_settings(db, str(student_uuid), 90)
    assert completed_today.next_review_date == tomorrow
    assert overflow_pending.next_review_date == today
    assert future_sm2_pending.next_review_date == later
