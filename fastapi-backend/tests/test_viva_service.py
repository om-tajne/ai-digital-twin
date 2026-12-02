import os
import sys
import uuid
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

sys.path.append(os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
sys.path.append(os.path.abspath(os.path.join(os.path.dirname(__file__), "../..")))

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.routes import router as api_router
from app.routes.viva_routes import router as viva_router
from app.services.auth_service import get_current_student
from app.services.llm_service import LLMService
from app.services.question_pool_service import (
    adapt_question_for_viva,
    sample_viva_questions_for_documents,
)
from app.services.viva_service import VivaService
from database.session import get_db


def _make_test_client(db_mock=None, student_id=None):
    test_app = FastAPI()
    test_app.include_router(api_router, prefix="/api/v1")
    test_app.include_router(viva_router, prefix="/api/v1")

    def _override_get_db():
        yield db_mock if db_mock is not None else MagicMock()

    auth_uuid = uuid.UUID(student_id) if student_id else uuid.uuid4()

    def _override_get_current_student():
        return SimpleNamespace(
            student_id=auth_uuid,
            email="viva_test@example.com",
            full_name="Viva Test Student",
        )

    test_app.dependency_overrides[get_db] = _override_get_db
    test_app.dependency_overrides[get_current_student] = _override_get_current_student
    return TestClient(test_app)


def test_viva_fallback_rejects_empty_and_question_echo_answers():
    svc = VivaService()
    svc.llm = SimpleNamespace()  # Force grounded fallback without external LLM calls

    empty_eval = svc.evaluate_answer(
        context="",
        question="What is the primary job of the dispatcher in an operating system?",
        answer="",
        topic="Dispatcher in OS",
        expected_answer="The dispatcher gives control of the CPU to the process selected by the short-term scheduler.",
    )
    assert empty_eval["score"] == 0
    assert empty_eval["verdict"] == "incorrect"
    assert empty_eval["is_correct"] is False
    assert empty_eval["expected_answer"]

    # Mirrors user's real wrong answer: echoes question + wrong phrase
    wrong_eval = svc.evaluate_answer(
        context="",
        question="What is the primary job of the dispatcher in an operating system?",
        answer="The primary job of the dispatcher is to collect the information",
        topic="Dispatcher in OS",
        expected_answer="The dispatcher gives control of the CPU to the process selected by the short-term scheduler.",
    )
    assert wrong_eval["verdict"] == "incorrect"
    assert wrong_eval["is_correct"] is False
    assert wrong_eval["score"] < 4
    assert len(wrong_eval["areas_to_improve"]) >= 1


def test_viva_fallback_rewards_accurate_conceptual_answer():
    svc = VivaService()
    svc.llm = SimpleNamespace()

    good_eval = svc.evaluate_answer(
        context="",
        question="What action is performed during a context switch regarding the current process state?",
        answer="During a context switch the OS saves the current process state in its PCB and loads the saved state of the next scheduled process.",
        topic="Context Switching",
        expected_answer="Save the current process state in its PCB and load the saved state of the next scheduled process.",
    )
    assert good_eval["verdict"] == "correct"
    assert good_eval["is_correct"] is True
    assert good_eval["score"] >= 7

    # Paraphrased / natural spoken wording without exact textbook formula
    paraphrase_eval = svc.evaluate_answer(
        context="",
        question="In the context of Counting Semaphore operations shown in the notes, what does the Down operation do to s.value?",
        answer="It decreases s value by one and blocks the process if it goes below zero.",
        topic="Semaphores",
        expected_answer=(
            "The Down operation on a counting semaphore decrements the semaphore's value by 1 "
            "(s.value = s.value - 1). If the resulting value is less than 0, the calling process "
            "is blocked and placed on the suspended list."
        ),
    )
    assert paraphrase_eval["verdict"] == "correct"
    assert paraphrase_eval["is_correct"] is True
    assert paraphrase_eval["score"] >= 7

    wrong_semaphore_eval = svc.evaluate_answer(
        context="",
        question="In the context of Counting Semaphore operations shown in the notes, what does the Down operation do to s.value?",
        answer="S dot value helps to downgrade the operating system",
        topic="Semaphores",
        expected_answer=(
            "The Down operation on a counting semaphore decrements the semaphore's value by 1 "
            "(s.value = s.value - 1). If the resulting value is less than 0, the calling process "
            "is blocked and placed on the suspended list."
        ),
    )
    assert wrong_semaphore_eval["verdict"] == "incorrect"
    assert wrong_semaphore_eval["is_correct"] is False
    assert wrong_semaphore_eval["score"] < 4


def test_viva_fallback_marks_repeated_filler_as_partial_not_inflated():
    svc = VivaService()
    svc.llm = SimpleNamespace()

    repeated_eval = svc.evaluate_answer(
        context="",
        question="What action is performed during a context switch regarding the current process state?",
        answer=(
            "In context switching we transfer from one state to another "
            "In context switching we transfer from one state to another "
            "In context switching we transfer from one state to another"
        ),
        topic="Context Switching",
        expected_answer="Save the current process state in its PCB and load the saved state of the next scheduled process.",
    )
    assert repeated_eval["is_correct"] is False
    assert repeated_eval["score"] < 7
    assert repeated_eval["areas_to_improve"]


def test_viva_llm_evaluation_normalizes_consistent_verdicts():
    class FakeLLM:
        def evaluate_viva_answer(self, **kwargs):
            return {
                "score": 5,
                "feedback": "You explained part of context switching, but forgot saving into the PCB.",
                "strengths": ["Identified switching between process states"],
                "areas_to_improve": ["Mention saving and restoring the Process Control Block (PCB)"],
                "missing_concepts": ["PCB", "scheduler"],
            }

    svc = VivaService()
    svc.llm = FakeLLM()

    res = svc.evaluate_answer(
        context="",
        question="What happens during a context switch?",
        answer="It transfers from one state to another.",
        topic="Context Switching",
        expected_answer="Saves current state in PCB and loads next process state.",
    )
    assert res["score"] == 5
    assert res["verdict"] == "partially_correct"
    assert res["is_correct"] is False
    assert res["expected_answer"] == "Saves current state in PCB and loads next process state."
    assert "PCB" in res["missing_concepts"]


def test_viva_summary_reflects_actual_scores_and_weak_topics():
    svc = VivaService()
    summary = svc.generate_summary([
        {
            "question_number": 1,
            "question": "Q1",
            "answer": "wrong",
            "topic": "Dispatcher in OS",
            "evaluation": {
                "score": 2,
                "verdict": "incorrect",
                "is_correct": False,
                "strengths": [],
                "areas_to_improve": ["Mention CPU handover from short-term scheduler."],
            },
        },
        {
            "question_number": 2,
            "question": "Q2",
            "answer": "correct",
            "topic": "Deadlocks",
            "evaluation": {
                "score": 9,
                "verdict": "correct",
                "is_correct": True,
                "strengths": ["Listed all four Coffman conditions accurately."],
                "areas_to_improve": [],
            },
        },
    ])

    assert summary["total_questions"] == 2
    assert summary["correct_count"] == 1
    assert summary["incorrect_count"] == 1
    assert summary["accuracy_percentage"] == 55
    assert summary["performance_label"] == "Developing Understanding"
    assert "Dispatcher in OS" in summary["weak_topics"]
    assert "Deadlocks" not in summary["weak_topics"]
    assert "Listed all four Coffman conditions accurately." in summary["strengths"]


def test_adapt_question_for_viva_and_pool_subject():
    adapted = adapt_question_for_viva({
        "topic": "Deadlocks",
        "question_text": "Which of the following are the four necessary Coffman conditions for a deadlock to occur?",
        "correct_answer": "Mutual Exclusion, Hold & Wait, No Preemption, and Circular Wait",
        "explanation": "All four Coffman conditions must hold simultaneously.",
    })
    assert "of the following" not in adapted["question_text"].lower()
    assert adapted["question_text"].startswith("What are")
    assert "Mutual Exclusion" in adapted["expected_answer"]

    doc = SimpleNamespace(
        document_id="doc-os-1",
        filename="Operating-System-.pdf",
        subject="Operating Systems",
    )
    with patch("app.services.question_pool_service.get_cached_pool", return_value=[]):
        viva_qs = sample_viva_questions_for_documents([doc], num_questions=5)
    assert viva_qs and len(viva_qs) == 5
    assert all(q.get("subject") == "Operating Systems" for q in viva_qs)
    assert all("of the following" not in q["question_text"].lower() for q in viva_qs)


def test_viva_http_evaluate_and_complete_endpoints():
    svc = VivaService()
    svc.llm = SimpleNamespace()  # Keep test offline & deterministic without external API calls
    client = _make_test_client()

    with patch("app.routes.viva_routes.get_viva_service", return_value=svc):
        eval_resp = client.post(
            "/api/v1/viva/evaluate",
            json={
                "question": "What is the primary job of the dispatcher in an operating system?",
                "answer": "The primary job of the dispatcher is to collect the information",
                "topic": "Dispatcher in OS",
                "subject": "Operating Systems",
                "expected_answer": "The dispatcher gives control of the CPU to the process selected by the short-term scheduler.",
            },
        )
        assert eval_resp.status_code == 200
        ev = eval_resp.json()["evaluation"]
        assert ev["verdict"] == "incorrect"
        assert ev["is_correct"] is False
        assert "expected_answer" in ev
        assert len(ev["areas_to_improve"]) >= 1

        complete_resp = client.post(
            "/api/v1/viva/complete",
            json={
                "topic": "Operating Systems",
                "exchanges": [
                    {
                        "question_number": 1,
                        "question": "What is the primary job of the dispatcher?",
                        "answer": "Collects information",
                        "topic": "Dispatcher in OS",
                        "subject": "Operating Systems",
                        "evaluation": ev,
                    }
                ],
            },
        )
        assert complete_resp.status_code == 200
        body = complete_resp.json()
        assert body["success"] is True
        assert body["summary"]["total_questions"] == 1
        assert body["summary"]["incorrect_count"] == 1

        batch_resp = client.post(
            "/api/v1/viva/evaluate-batch",
            json={
                "items": [
                    {
                        "question_number": 1,
                        "question": "What does the Down operation do to s.value?",
                        "answer": "It reduces s value by one",
                        "topic": "Semaphores",
                        "subject": "Operating Systems",
                        "expected_answer": (
                            "The Down operation on a counting semaphore decrements the semaphore's value by 1 "
                            "(s.value = s.value - 1). If the resulting value is less than 0, the calling process "
                            "is blocked and placed on the suspended list."
                        ),
                    },
                    {
                        "question_number": 2,
                        "question": "What does the Down operation do to s.value?",
                        "answer": "S dot value helps to downgrade the operating system",
                        "topic": "Semaphores",
                        "subject": "Operating Systems",
                        "expected_answer": (
                            "The Down operation on a counting semaphore decrements the semaphore's value by 1 "
                            "(s.value = s.value - 1)."
                        ),
                    },
                ]
            },
        )
        assert batch_resp.status_code == 200
        batch_evals = batch_resp.json()["evaluations"]
        assert len(batch_evals) == 2
        assert batch_evals[0]["is_correct"] is True
        assert batch_evals[1]["is_correct"] is False


def test_generate_test_viva_mode_fast_path():
    student_id = str(uuid.uuid4())
    doc_id = str(uuid.uuid4())
    fake_student = SimpleNamespace(student_id=uuid.UUID(student_id))
    fake_doc = SimpleNamespace(
        document_id=uuid.UUID(doc_id),
        filename="Operating-System-.pdf",
        subject="Operating Systems",
    )

    mock_db = MagicMock()
    mock_db.query.return_value.filter.return_value.first.return_value = fake_student
    mock_db.query.return_value.filter.return_value.all.return_value = [fake_doc]

    client = _make_test_client(db_mock=mock_db, student_id=student_id)

    with patch("app.services.question_pool_service.get_cached_pool", return_value=[]):
        resp = client.post(
            "/api/v1/tests/generate",
            json={
                "student_id": student_id,
                "document_ids": [doc_id],
                "num_questions": 5,
                "mode": "viva",
            },
        )
    assert resp.status_code == 200
    data = resp.json()
    assert len(data["questions"]) == 5
    assert all(q.get("subject") == "Operating Systems" for q in data["questions"])
    assert all(q.get("expected_answer") for q in data["questions"])
    assert all("of the following" not in q["question_text"].lower() for q in data["questions"])


def test_llm_extract_json_object_helper():
    llm = LLMService.__new__(LLMService)
    parsed = llm._extract_json_object(
        'Here is the result:\n```json\n{"score": 8, "is_correct": true}\n```'
    )
    assert parsed == {"score": 8, "is_correct": True}
    assert llm._extract_json_object("not json") is None


def test_viva_student_stats_endpoint():
    bad_client = _make_test_client()
    bad_resp = bad_client.get("/api/v1/viva/student/not-a-uuid/stats")
    assert bad_resp.status_code == 400

    student_id = str(uuid.uuid4())
    session_row = SimpleNamespace(
        session_id=uuid.uuid4(),
        topic="Operating Systems",
        average_score=8.0,
        performance_label="Strong Understanding",
        completed_at=None,
    )
    mock_db = MagicMock()
    (
        mock_db.query.return_value
        .filter.return_value
        .order_by.return_value
        .all.return_value
    ) = [session_row]

    client = _make_test_client(db_mock=mock_db, student_id=student_id)
    resp = client.get(f"/api/v1/viva/student/{student_id}/stats")
    assert resp.status_code == 200
    body = resp.json()
    assert body["success"] is True
    assert body["student_id"] == student_id
    assert body["viva_sessions"] == 1
    assert len(body["recent_sessions"]) == 1
    assert body["recent_sessions"][0]["topic"] == "Operating Systems"
    assert body["recent_sessions"][0]["average_score"] == 8.0


def test_viva_ws_early_end_with_zero_attempts_and_draft_answer():
    from app.services.auth_service import create_student_token
    from app.routes.viva_routes import create_session, viva_sessions

    svc = VivaService()
    svc.llm = SimpleNamespace()
    student_id = str(uuid.uuid4())
    token = create_student_token(student_id, "early_end@example.com")
    client = _make_test_client(student_id=student_id)

    # 1. Early end with 0 answers on Q1 ("end" message) should close cleanly without DB persistence
    session_zero = create_session(
        student_id=student_id,
        context="Dual mode operations use a mode bit: 0 for kernel mode, 1 for user mode.",
        max_questions=5,
        topic="Operating Systems",
    )
    session_zero["question_number"] = 1
    session_zero["current_question"] = "What does the mode bit indicate?"
    session_zero["current_topic"] = "Dual Mode Operations"

    # 2. Early end with "end_viva" + unsent draft answer should grade the draft & end cleanly
    session_draft = create_session(
        student_id=student_id,
        context="Dual mode operations use a mode bit: 0 for kernel mode, 1 for user mode.",
        max_questions=5,
        topic="Operating Systems",
    )
    session_draft["question_number"] = 1
    session_draft["current_question"] = "What does the mode bit indicate?"
    session_draft["current_topic"] = "Dual Mode Operations"

    try:
        with patch("app.routes.viva_routes.get_viva_service", return_value=svc), patch(
            "app.routes.viva_routes.attach_tts",
            side_effect=lambda payload, _text: payload,
        ), patch("app.routes.viva_routes.persist_viva_session_to_db") as mock_persist:
            with client.websocket_connect(
                f"/api/v1/viva/ws/{session_zero['session_id']}?token={token}"
            ) as ws:
                conn_msg = ws.receive_json()
                assert conn_msg["type"] == "connection"
                q_msg = ws.receive_json()
                assert q_msg["type"] == "question"

                ws.send_json({"type": "end"})
                ended_msg = ws.receive_json()
                assert ended_msg["type"] == "session_ended"
                assert ended_msg["transcript"] == []
                assert ended_msg["persisted"] is False
                assert ended_msg["summary"]["total_questions"] == 0
                assert ended_msg["summary"]["performance_label"] == "No Attempts"

            with client.websocket_connect(
                f"/api/v1/viva/ws/{session_draft['session_id']}?token={token}"
            ) as ws2:
                assert ws2.receive_json()["type"] == "connection"
                assert ws2.receive_json()["type"] == "question"

                ws2.send_json(
                    {
                        "type": "end_viva",
                        "draft_answer": "Mode bit 0 indicates kernel mode and 1 indicates user mode.",
                    }
                )
                ended_draft = ws2.receive_json()
                assert ended_draft["type"] == "session_ended"
                assert len(ended_draft["transcript"]) == 1
                assert ended_draft["summary"]["total_questions"] == 1
                assert mock_persist.call_count == 2
    finally:
        viva_sessions.pop(session_zero["session_id"], None)
        viva_sessions.pop(session_draft["session_id"], None)
