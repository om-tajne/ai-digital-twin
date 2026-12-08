import asyncio
import json
import logging
import time
import uuid
from typing import Any, Dict, List, Optional

from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
    Query,
    WebSocket,
    WebSocketDisconnect,
)
from pydantic import BaseModel
from sqlalchemy.orm import Session

from database.session import get_db, SessionLocal
from database.models import (
    Student,
    Document,
    KnowledgeChunk,
    VivaSession,
    VivaExchange,
)

from app.services.auth_service import (
    assert_student_access,
    decode_student_token,
    get_current_student,
)
from app.services.viva_service import get_viva_service
from app.services.stt_service import get_stt_service
from app.services.tts_service import get_tts_service


logger = logging.getLogger(__name__)


# ============================================================
# ROUTER
# ============================================================

router = APIRouter(
    prefix="/viva",
    tags=["Viva"],
)


# ============================================================
# IN-MEMORY VIVA SESSION STORE
# ============================================================

viva_sessions: Dict[str, Dict[str, Any]] = {}


# ============================================================
# CONSTANTS
# ============================================================

MAX_VIVA_MINUTES = 20
MAX_QUESTIONS = 10


# ============================================================
# REQUEST MODELS
# ============================================================

class StartVivaRequest(BaseModel):
    student_id: str
    document_ids: Optional[list[str]] = None
    document_id: Optional[str] = None
    topic: Optional[str] = None
    max_questions: int = 5


class EndVivaRequest(BaseModel):
    session_id: str
    draft_answer: Optional[str] = None


class EvaluateVivaAnswerRequest(BaseModel):
    student_id: Optional[str] = None
    document_ids: Optional[List[str]] = None
    question: str
    answer: str
    topic: Optional[str] = "General"
    subject: Optional[str] = "General"
    expected_answer: Optional[str] = ""
    explanation: Optional[str] = ""
    source_label: Optional[str] = ""


class EvaluateVivaBatchItem(BaseModel):
    question_number: int = 1
    question: str
    answer: str = ""
    topic: Optional[str] = "General"
    subject: Optional[str] = "General"
    expected_answer: Optional[str] = ""
    explanation: Optional[str] = ""
    source_label: Optional[str] = ""


class EvaluateVivaBatchRequest(BaseModel):
    student_id: Optional[str] = None
    document_ids: Optional[List[str]] = None
    items: List[EvaluateVivaBatchItem] = []


class CompleteVivaExchangeItem(BaseModel):
    question_number: int = 1
    question: str
    answer: str = ""
    topic: Optional[str] = "General"
    subject: Optional[str] = "General"
    expected_answer: Optional[str] = ""
    evaluation: Dict[str, Any] = {}


class CompleteVivaRequest(BaseModel):
    student_id: Optional[str] = None
    topic: Optional[str] = "General"
    started_at_ms: Optional[float] = None
    completed_at_ms: Optional[float] = None
    exchanges: List[CompleteVivaExchangeItem] = []


# ============================================================
# CONTEXT / RAG
# ============================================================

def get_context(
    db: Session,
    student_id: str,
    document_ids=None,
    document_id=None,
    topic=None,
) -> str:

    context_parts = []

    selected_ids = list(
        dict.fromkeys(document_ids or [])
    )

    if document_id and document_id not in selected_ids:
        selected_ids.append(document_id)

    # --------------------------------------------------------
    # Selected PDFs
    # --------------------------------------------------------

    if selected_ids:

        documents = (
            db.query(Document)
            .filter(
                Document.student_id == student_id,
                Document.document_id.in_(selected_ids),
            )
            .all()
        )

        found_ids = {
            str(document.document_id)
            for document in documents
        }

        missing = [
            doc_id
            for doc_id in selected_ids
            if str(doc_id) not in found_ids
        ]

        if missing:
            raise HTTPException(
                status_code=404,
                detail=(
                    "One or more selected documents "
                    "were not found for this student."
                ),
            )

        for document in documents:

            chunks = (
                db.query(KnowledgeChunk)
                .filter(
                    KnowledgeChunk.student_id == student_id,
                    KnowledgeChunk.document_id
                    == document.document_id,
                )
                .all()
            )

            if chunks:

                context_parts.append(
                    f"\n[SOURCE: {document.filename}]\n"
                )

                context_parts.extend(
                    chunk.text_content
                    for chunk in chunks
                    if chunk.text_content
                )

    # --------------------------------------------------------
    # Topic fallback
    # --------------------------------------------------------

    elif topic:

        chunks = (
            db.query(KnowledgeChunk)
            .filter(
                KnowledgeChunk.student_id == student_id,
            )
            .limit(20)
            .all()
        )

        context_parts.extend(
            chunk.text_content
            for chunk in chunks
            if chunk.text_content
        )

    return "\n".join(context_parts).strip()


# ============================================================
# PERSIST SESSION TO DB
# ============================================================

def persist_viva_session_to_db(session: Dict[str, Any], summary: Dict[str, Any]):
    if session.get("_persisted") or not session.get("exchanges"):
        return
    db = SessionLocal()
    try:
        from datetime import datetime, timezone

        student_uuid = uuid.UUID(str(session["student_id"]))
        student = db.query(Student).filter(Student.student_id == student_uuid).first()
        if not student:
            return

        session_uuid = uuid.UUID(str(session["session_id"]))
        started_ts = session.get("started_at") or time.time()
        completed_ts = session.get("completed_at") or time.time()

        db_session = VivaSession(
            session_id=session_uuid,
            student_id=student_uuid,
            topic=session.get("topic") or "General",
            status="completed",
            started_at=datetime.fromtimestamp(started_ts, tz=timezone.utc),
            completed_at=datetime.fromtimestamp(completed_ts, tz=timezone.utc),
            average_score=summary.get("average_score", 0),
            performance_label=summary.get("performance_label", ""),
            summary_feedback=json.dumps({
                "strengths": summary.get("strengths", []),
                "areas_to_improve": summary.get("areas_to_improve", []),
                "weak_topics": summary.get("weak_topics", []),
            }),
        )
        db.add(db_session)

        for exchange in session.get("exchanges", []):
            ev = exchange.get("evaluation") or {}
            db_exchange = VivaExchange(
                session_id=session_uuid,
                question_number=exchange.get("question_number", 0),
                question=exchange.get("question", ""),
                answer=exchange.get("answer", ""),
                topic=exchange.get("topic") or "General",
                score=ev.get("score", 0),
                feedback=ev.get("feedback", ""),
            )
            db.add(db_exchange)

        db.commit()
        session["_persisted"] = True
    except Exception as e:
        logger.exception("Failed to persist viva session to DB: %s", e)
        db.rollback()
    finally:
        db.close()

# ============================================================
# CREATE SESSION
# ============================================================

def create_session(
    student_id: str,
    context: str,
    max_questions: int,
    topic: Optional[str] = None,
):

    session_id = str(uuid.uuid4())

    session = {
        "session_id": session_id,
        "student_id": student_id,
        "topic": topic or "General",
        "context": context,
        "status": "active",

        "started_at": time.time(),
        "last_activity": time.time(),

        "question_number": 0,
        "current_question": None,
        "current_topic": topic or "General",

        "exchanges": [],

        "max_questions": min(
            max(1, max_questions),
            MAX_QUESTIONS,
        ),

        "websocket": None,
    }

    viva_sessions[session_id] = session

    return session


# ============================================================
# SESSION TIMEOUT
# ============================================================

def session_expired(session):

    elapsed = (
        time.time()
        - session["started_at"]
    )

    return elapsed >= MAX_VIVA_MINUTES * 60


# ============================================================
# SAFE WEBSOCKET SEND
# ============================================================

async def safe_send(
    websocket: WebSocket,
    payload: Dict[str, Any],
):

    try:

        await websocket.send_json(payload)

        return True

    except Exception as exc:

        logger.warning(
            "WebSocket send failed: %s",
            exc,
        )

        return False


# ============================================================
# TTS HELPER
# Attaches base64 examiner-voice audio to a question payload.
# Soft-fails (adds tts_error instead of raising) so a missing
# OPENAI_API_KEY never blocks the viva flow -- frontend falls
# back to browser speechSynthesis when audio_base64 is absent.
# ============================================================

async def attach_tts(payload: Dict[str, Any], text: str) -> Dict[str, Any]:

    tts_service = get_tts_service()

    try:
        result = await asyncio.to_thread(
            tts_service.synthesize_to_base64,
            text,
        )
    except Exception as exc:
        logger.exception("TTS synthesis error: %s", exc)
        result = {"success": False, "error": "TTS_SYNTHESIS_FAILED"}

    if result.get("success"):
        payload["audio_base64"] = result["audio_base64"]
        payload["audio_format"] = result.get("format", "mp3")
    else:
        payload["tts_error"] = result.get("error", "TTS_UNAVAILABLE")

    return payload


# ============================================================
# SHARED ANSWER PROCESSING
# Used by both the "answer"/"transcript" (typed) path and the
# "audio" (Whisper) path so evaluation logic lives in one place.
# Returns True if the caller's message loop should break
# (session completed).
# ============================================================

async def process_student_answer(
    websocket: WebSocket,
    session: Dict[str, Any],
    answer: str,
) -> bool:

    if not session["current_question"]:

        await safe_send(
            websocket,
            {
                "type": "error",
                "code": "NO_ACTIVE_QUESTION",
                "message": "There is no active viva question.",
            },
        )

        return False

    question = session["current_question"]
    topic = session["current_topic"]
    question_number = session["question_number"]

    await safe_send(
        websocket,
        {
            "type": "evaluation_started",
            "question_number": question_number,
        },
    )

    viva_service = get_viva_service()

    try:

        evaluation = await asyncio.to_thread(
            viva_service.evaluate_answer,
            session["context"],
            question,
            answer,
            topic,
        )

    except Exception as exc:

        logger.exception("Viva evaluation error: %s", exc)

        await safe_send(
            websocket,
            {
                "type": "error",
                "code": "EVALUATION_FAILED",
                "message": "Unable to evaluate the answer.",
            },
        )

        return False

    exchange = {
        "question_number": question_number,
        "question": question,
        "answer": answer,
        "topic": topic,
        "evaluation": evaluation,
        "timestamp": time.time(),
    }

    session["exchanges"].append(exchange)

    await safe_send(
        websocket,
        {
            "type": "evaluation",
            "question_number": question_number,
            "question": question,
            "answer": answer,
            "evaluation": evaluation,
        },
    )

    if question_number >= session["max_questions"]:

        session["status"] = "completed"

        try:
            summary = viva_service.generate_summary(
                session["exchanges"]
            )
        except Exception:
            summary = {"message": "Viva completed."}

        persist_viva_session_to_db(session, summary)

        await safe_send(
            websocket,
            {
                "type": "session_completed",
                "status": "completed",
                "summary": summary,
                "transcript": session["exchanges"],
            },
        )

        return True

    next_question_number = question_number + 1

    try:

        next_question = await asyncio.to_thread(
            viva_service.generate_question,
            context=session["context"],
            previous_question=question,
            previous_answer=answer,
            question_number=next_question_number,
        )

    except TypeError:

        try:
            next_question = await asyncio.to_thread(
                viva_service.generate_question,
                session["context"],
                question,
                answer,
                next_question_number,
            )
        except Exception as exc:
            logger.exception("Follow-up generation error: %s", exc)

            await safe_send(
                websocket,
                {
                    "type": "error",
                    "code": "QUESTION_GENERATION_FAILED",
                    "message": "Unable to generate the next question.",
                },
            )

            return False

    except Exception as exc:

        logger.exception("Follow-up generation error: %s", exc)

        await safe_send(
            websocket,
            {
                "type": "error",
                "code": "QUESTION_GENERATION_FAILED",
                "message": "Unable to generate the next question.",
            },
        )

        return False

    if not isinstance(next_question, dict):

        await safe_send(
            websocket,
            {
                "type": "error",
                "code": "INVALID_QUESTION_RESPONSE",
                "message": "Examiner returned an invalid question.",
            },
        )

        return False

    generated_question = next_question.get("question")

    if not generated_question:

        await safe_send(
            websocket,
            {
                "type": "error",
                "code": "EMPTY_QUESTION",
                "message": "Examiner generated an empty question.",
            },
        )

        return False

    session["question_number"] = next_question_number
    session["current_question"] = generated_question
    session["current_topic"] = next_question.get("topic", "General")

    question_payload = {
        "type": "question",
        "question": generated_question,
        "question_number": next_question_number,
        "topic": session["current_topic"],
        "status": "waiting_for_answer",
    }

    question_payload = await attach_tts(
        question_payload, generated_question
    )

    await safe_send(websocket, question_payload)

    return False


# ============================================================
# START VIVA
# ============================================================

@router.post("/start")
def start_viva(
    payload: StartVivaRequest,
    current_student: Student = Depends(get_current_student),
    db: Session = Depends(get_db),
):

    # --------------------------------------------------------
    # Validate student UUID & ownership
    # --------------------------------------------------------
    assert_student_access(db, current_student, payload.student_id)

    # --------------------------------------------------------
    # Get RAG context
    # --------------------------------------------------------

    context = get_context(
        db=db,
        student_id=payload.student_id,
        document_ids=payload.document_ids,
        document_id=payload.document_id,
        topic=payload.topic,
    )

    if not context:

        raise HTTPException(
            status_code=404,
            detail=(
                "No processed study material was found. "
                "Please upload and process a PDF first."
            ),
        )

    # --------------------------------------------------------
    # Create session
    # --------------------------------------------------------

    session = create_session(
        student_id=payload.student_id,
        context=context,
        max_questions=payload.max_questions,
        topic=payload.topic,
    )

    # --------------------------------------------------------
    # Generate first question
    # --------------------------------------------------------

    viva_service = get_viva_service()

    try:

        question = viva_service.generate_question(
            context=context,
            question_number=1,
        )

    except Exception as exc:

        logger.exception(
            "Initial viva question generation failed: %s",
            exc,
        )

        viva_sessions.pop(
            session["session_id"],
            None,
        )

        raise HTTPException(
            status_code=500,
            detail="Unable to generate the first viva question.",
        )

    session["question_number"] = 1

    session["current_question"] = (
        question.get("question", "")
    )

    session["current_topic"] = (
        question.get("topic", "General")
    )

    return {
        "success": True,
        "session_id": session["session_id"],
        "status": session["status"],
        "question": question,
        "question_number": 1,
        "message": "Viva session started successfully.",
    }


# ============================================================
# END VIVA
# ============================================================

@router.post("/end")
def end_viva(
    payload: EndVivaRequest,
    current_student: Student = Depends(get_current_student),
):

    session = viva_sessions.get(
        payload.session_id
    )

    if not session:

        raise HTTPException(
            status_code=404,
            detail="Viva session not found.",
        )

    if str(session.get("student_id")) != str(current_student.student_id):
        raise HTTPException(
            status_code=403,
            detail="Forbidden: you do not own this viva session.",
        )

    viva_service = get_viva_service()
    draft_answer = str(getattr(payload, "draft_answer", None) or "").strip()
    if draft_answer and session.get("current_question"):
        q_num = session.get("question_number", 1)
        already_recorded = any(
            ex.get("question_number") == q_num for ex in session.get("exchanges", [])
        )
        if not already_recorded:
            try:
                evaluation = viva_service.evaluate_answer(
                    session["context"],
                    session["current_question"],
                    draft_answer,
                    session.get("current_topic") or "General",
                )
            except Exception as exc:
                logger.warning("Draft evaluation fallback on /viva/end: %s", exc)
                evaluation = {
                    "score": 0,
                    "max_score": 10,
                    "verdict": "incorrect",
                    "is_correct": False,
                    "feedback": "Answer saved on early exit.",
                    "strengths": [],
                    "areas_to_improve": [],
                }
            session["exchanges"].append(
                {
                    "question_number": q_num,
                    "question": session["current_question"],
                    "answer": draft_answer,
                    "topic": session.get("current_topic") or "General",
                    "evaluation": evaluation,
                    "timestamp": time.time(),
                }
            )

    session["status"] = "completed"
    session["completed_at"] = time.time()
    session["websocket"] = None

    try:

        summary = viva_service.generate_summary(
            session["exchanges"]
        )

    except Exception as exc:

        logger.exception(
            "Viva summary generation failed: %s",
            exc,
        )

        summary = {
            "total_questions": len(session.get("exchanges", [])),
            "average_score": 0,
            "accuracy_percentage": 0,
            "performance_label": (
                "No Attempts" if not session.get("exchanges") else "Completed Early"
            ),
            "message": "Viva completed.",
        }

    persist_viva_session_to_db(session, summary)

    return {
        "success": True,
        "session_id": session["session_id"],
        "status": "completed",
        "persisted": bool(session.get("_persisted")),
        "summary": summary,
        "transcript": session["exchanges"],
    }


def _collect_doc_chunks(
    db: Session,
    student_uuid: uuid.UUID,
    doc_uuids: List[uuid.UUID],
    max_total: int = 8,
) -> List[str]:
    """Gather chunks evenly across multiple selected PDFs for viva evaluation context."""
    if not doc_uuids:
        return []
    per_doc_limit = max(2, min(4, max_total // max(1, len(doc_uuids)) + 1))
    buckets: List[List[str]] = []
    for doc_uuid in doc_uuids:
        rows = (
            db.query(KnowledgeChunk)
            .filter(
                KnowledgeChunk.student_id == student_uuid,
                KnowledgeChunk.document_id == doc_uuid,
            )
            .limit(per_doc_limit)
            .all()
        )
        texts = [c.text_content for c in rows if getattr(c, "text_content", None)]
        if texts:
            buckets.append(texts)

    out: List[str] = []
    idx = 0
    while len(out) < max_total and buckets:
        added = False
        for b in buckets:
            if idx < len(b):
                out.append(b[idx])
                added = True
                if len(out) >= max_total:
                    break
        if not added:
            break
        idx += 1
    return out


# ============================================================
# EVALUATE SINGLE VIVA ANSWER (HTTP REST)
# Used by the React VivaRoom UI so each spoken/typed answer
# gets real, immediate AI/grounded grading and feedback.
# ============================================================

@router.post("/evaluate")
def evaluate_viva_answer_endpoint(
    payload: EvaluateVivaAnswerRequest,
    current_student: Student = Depends(get_current_student),
    db: Session = Depends(get_db),
):
    if payload.student_id:
        assert_student_access(db, current_student, payload.student_id)
    context_parts: List[str] = []

    if payload.student_id:
        try:
            student_uuid = uuid.UUID(payload.student_id)
            doc_uuids = []
            for raw_doc_id in payload.document_ids or []:
                try:
                    doc_uuids.append(uuid.UUID(str(raw_doc_id)))
                except (ValueError, AttributeError):
                    continue

            if doc_uuids:
                context_parts.extend(
                    _collect_doc_chunks(db, student_uuid, doc_uuids, max_total=6)
                )
            elif not (payload.expected_answer or payload.explanation or "").strip():
                chunks = (
                    db.query(KnowledgeChunk)
                    .filter(KnowledgeChunk.student_id == student_uuid)
                    .limit(4)
                    .all()
                )
                context_parts.extend(
                    c.text_content for c in chunks if c.text_content
                )
        except (ValueError, AttributeError):
            pass
        except Exception as exc:
            logger.warning("Viva context lookup skipped: %s", exc)

    context = "\n".join(context_parts).strip()
    viva_service = get_viva_service()

    evaluation = viva_service.evaluate_answer(
        context=context,
        question=payload.question,
        answer=payload.answer,
        topic=payload.topic or "General",
        expected_answer=payload.expected_answer or "",
        explanation=payload.explanation or "",
    )

    return {
        "success": True,
        "evaluation": evaluation,
    }


@router.post("/evaluate-batch")
async def evaluate_viva_batch_endpoint(
    payload: EvaluateVivaBatchRequest,
    current_student: Student = Depends(get_current_student),
    db: Session = Depends(get_db),
):
    if payload.student_id:
        assert_student_access(db, current_student, payload.student_id)
    context_parts: List[str] = []

    if payload.student_id:
        try:
            student_uuid = uuid.UUID(payload.student_id)
            doc_uuids = []
            for raw_doc_id in payload.document_ids or []:
                try:
                    doc_uuids.append(uuid.UUID(str(raw_doc_id)))
                except (ValueError, AttributeError):
                    continue

            if doc_uuids:
                context_parts.extend(
                    _collect_doc_chunks(db, student_uuid, doc_uuids, max_total=10)
                )
        except (ValueError, AttributeError):
            pass
        except Exception as exc:
            logger.warning("Viva batch context lookup skipped: %s", exc)

    context = "\n".join(context_parts).strip()
    viva_service = get_viva_service()

    async def _grade_one(item: EvaluateVivaBatchItem):
        return await asyncio.to_thread(
            viva_service.evaluate_answer,
            context=context,
            question=item.question,
            answer=item.answer,
            topic=item.topic or "General",
            expected_answer=item.expected_answer or "",
            explanation=item.explanation or "",
        )

    evaluations = await asyncio.gather(*(_grade_one(it) for it in payload.items))

    return {
        "success": True,
        "evaluations": list(evaluations),
    }


# ============================================================
# COMPLETE & PERSIST VIVA SESSION (HTTP REST)
# ============================================================

@router.post("/complete")
def complete_viva_session(
    payload: CompleteVivaRequest,
    current_student: Student = Depends(get_current_student),
    db: Session = Depends(get_db),
):
    if payload.student_id:
        assert_student_access(db, current_student, payload.student_id)
    viva_service = get_viva_service()
    exchange_dicts = [item.model_dump() for item in payload.exchanges]
    summary = viva_service.generate_summary(exchange_dicts)

    session_id = str(uuid.uuid4())
    started_at = (
        payload.started_at_ms / 1000.0
        if payload.started_at_ms
        else time.time()
    )
    completed_at = (
        payload.completed_at_ms / 1000.0
        if payload.completed_at_ms
        else time.time()
    )

    if payload.student_id:
        session_record = {
            "session_id": session_id,
            "student_id": payload.student_id,
            "topic": payload.topic or "General",
            "started_at": started_at,
            "completed_at": completed_at,
            "exchanges": exchange_dicts,
        }
        persist_viva_session_to_db(session_record, summary)

    return {
        "success": True,
        "session_id": session_id,
        "summary": summary,
    }


# ============================================================
# STUDENT VIVA STATS
# ============================================================

@router.get("/student/{student_id}/stats")
def get_student_viva_stats(
    student_id: str,
    current_student: Student = Depends(get_current_student),
    db: Session = Depends(get_db),
):
    try:
        student_uuid = uuid.UUID(student_id)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid student_id.")

    if str(current_student.student_id) != str(student_uuid):
        raise HTTPException(
            status_code=403,
            detail="Forbidden: you can only access your own viva stats.",
        )

    sessions = (
        db.query(VivaSession)
        .filter(VivaSession.student_id == student_uuid)
        .order_by(VivaSession.completed_at.desc())
        .all()
    )

    return {
        "success": True,
        "student_id": str(student_uuid),
        "viva_sessions": len(sessions),
        "recent_sessions": [
            {
                "session_id": str(s.session_id),
                "topic": s.topic,
                "average_score": s.average_score,
                "performance_label": s.performance_label,
                "completed_at": s.completed_at.isoformat() if s.completed_at else None,
            }
            for s in sessions[:10]
        ],
    }


# ============================================================
# GET VIVA SESSION
# ============================================================

@router.get("/{session_id}")
def get_viva_session(
    session_id: str,
    current_student: Student = Depends(get_current_student),
):

    session = viva_sessions.get(
        session_id
    )

    if not session:

        raise HTTPException(
            status_code=404,
            detail="Viva session not found.",
        )

    if str(session.get("student_id")) != str(current_student.student_id):
        raise HTTPException(
            status_code=403,
            detail="Forbidden: you do not own this viva session.",
        )

    return {
        "success": True,
        "session_id": session_id,
        "status": session["status"],
        "question_number": session["question_number"],
        "current_question": session["current_question"],
        "current_topic": session["current_topic"],
        "exchanges": session["exchanges"],
    }


# ============================================================
# WEBSOCKET
# ============================================================

@router.websocket("/ws/{session_id}")
async def viva_websocket(
    websocket: WebSocket,
    session_id: str,
    token: Optional[str] = Query(None),
):

    # --------------------------------------------------------
    # Validate session & JWT BEFORE accepting WebSocket
    # --------------------------------------------------------

    session = viva_sessions.get(
        session_id
    )

    if not session:

        await websocket.close(
            code=4004,
            reason="Viva session not found",
        )

        return

    raw_token = token
    if not raw_token:
        auth_header = websocket.headers.get("authorization") or ""
        if auth_header.startswith("Bearer "):
            raw_token = auth_header.split(" ", 1)[1].strip()

    if not raw_token:
        await websocket.close(code=4001, reason="Missing authentication token")
        return

    try:
        token_payload = decode_student_token(raw_token)
    except Exception:
        await websocket.close(code=4001, reason="Invalid or expired authentication token")
        return

    if str(token_payload.get("student_id")) != str(session.get("student_id")):
        await websocket.close(code=4003, reason="Forbidden: session belongs to another student")
        return

    # --------------------------------------------------------
    # Accept connection
    # --------------------------------------------------------

    await websocket.accept()

    # --------------------------------------------------------
    # Handle reconnect
    # --------------------------------------------------------

    old_websocket = session.get(
        "websocket"
    )

    if old_websocket is not None:

        try:
            await old_websocket.close(
                code=4000,
                reason="Replaced by new connection",
            )
        except Exception:
            pass

    session["websocket"] = websocket
    session["last_activity"] = time.time()

    logger.info(
        "Viva WebSocket connected: %s",
        session_id,
    )

    # --------------------------------------------------------
    # Connection confirmation
    # --------------------------------------------------------

    await safe_send(
        websocket,
        {
            "type": "connection",
            "status": "connected",
            "session_id": session_id,
            "message": "Viva WebSocket connected successfully.",
        },
    )

    # --------------------------------------------------------
    # Send current question
    # Useful after reconnect
    # --------------------------------------------------------

    if (
        session["status"] == "active"
        and session["current_question"]
    ):

        initial_payload = {
            "type": "question",
            "question": session["current_question"],
            "question_number": session["question_number"],
            "topic": session["current_topic"],
            "status": "waiting_for_answer",
        }

        initial_payload = await attach_tts(
            initial_payload, session["current_question"]
        )

        await safe_send(websocket, initial_payload)

    # ========================================================
    # MESSAGE LOOP
    # ========================================================

    try:

        while True:

            # ------------------------------------------------
            # Timeout
            # ------------------------------------------------

            if session_expired(session):

                session["status"] = "completed"

                viva_service = get_viva_service()

                try:

                    summary = (
                        viva_service.generate_summary(
                            session["exchanges"]
                        )
                    )

                except Exception:

                    summary = {
                        "message": "Viva timed out."
                    }

                persist_viva_session_to_db(session, summary)

                await safe_send(
                    websocket,
                    {
                        "type": "session_timeout",
                        "status": "completed",
                        "summary": summary,
                        "transcript": session[
                            "exchanges"
                        ],
                    },
                )

                break

            # ------------------------------------------------
            # Receive message
            # ------------------------------------------------

            raw_message = (
                await websocket.receive_text()
            )

            session["last_activity"] = time.time()

            # ------------------------------------------------
            # Parse JSON
            # ------------------------------------------------

            try:

                message = json.loads(
                    raw_message
                )

            except json.JSONDecodeError:

                await safe_send(
                    websocket,
                    {
                        "type": "error",
                        "code": "INVALID_JSON",
                        "message": (
                            "Message must be valid JSON."
                        ),
                    },
                )

                continue

            if not isinstance(message, dict):

                await safe_send(
                    websocket,
                    {
                        "type": "error",
                        "code": "INVALID_MESSAGE",
                        "message": (
                            "WebSocket message must be a JSON object."
                        ),
                    },
                )

                continue

            message_type = message.get(
                "type"
            )

            # =================================================
            # PING
            # =================================================

            if message_type == "ping":

                await safe_send(
                    websocket,
                    {
                        "type": "pong",
                        "timestamp": time.time(),
                    },
                )

                continue

            # =================================================
            # END SESSION (supports both "end" and "end_viva")
            # =================================================

            if message_type in ("end", "end_viva"):

                viva_service = get_viva_service()
                draft_answer = str(
                    message.get("draft_answer")
                    or message.get("text")
                    or message.get("answer")
                    or ""
                ).strip()

                if draft_answer and session.get("current_question"):
                    q_num = session.get("question_number", 1)
                    already_recorded = any(
                        ex.get("question_number") == q_num
                        for ex in session.get("exchanges", [])
                    )
                    if not already_recorded:
                        try:
                            evaluation = await asyncio.to_thread(
                                viva_service.evaluate_answer,
                                session["context"],
                                session["current_question"],
                                draft_answer,
                                session.get("current_topic") or "General",
                            )
                        except Exception as eval_exc:
                            logger.warning(
                                "Draft answer evaluation failed on early end: %s",
                                eval_exc,
                            )
                            evaluation = {
                                "score": 0,
                                "max_score": 10,
                                "verdict": "incorrect",
                                "is_correct": False,
                                "feedback": "Answer recorded before ending the Viva.",
                                "strengths": [],
                                "areas_to_improve": [],
                            }

                        session["exchanges"].append(
                            {
                                "question_number": q_num,
                                "question": session["current_question"],
                                "answer": draft_answer,
                                "topic": session.get("current_topic") or "General",
                                "evaluation": evaluation,
                                "timestamp": time.time(),
                            }
                        )

                session["status"] = "completed"
                session["completed_at"] = time.time()

                try:

                    summary = (
                        viva_service.generate_summary(
                            session["exchanges"]
                        )
                    )

                except Exception:

                    summary = {
                        "total_questions": len(session.get("exchanges", [])),
                        "average_score": 0,
                        "accuracy_percentage": 0,
                        "performance_label": (
                            "No Attempts"
                            if not session.get("exchanges")
                            else "Completed Early"
                        ),
                        "message": "Viva completed.",
                    }

                persist_viva_session_to_db(session, summary)

                await safe_send(
                    websocket,
                    {
                        "type": "session_ended",
                        "status": "completed",
                        "persisted": bool(session.get("_persisted")),
                        "summary": summary,
                        "transcript": session[
                            "exchanges"
                        ],
                    },
                )

                break

            # =================================================
            # STUDENT ANSWER / TRANSCRIPT
            # =================================================

            if message_type in (
                "answer",
                "transcript",
            ):

                answer = str(
                    message.get(
                        "text",
                        message.get(
                            "answer",
                            "",
                        ),
                    )
                ).strip()

                if not answer:

                    await safe_send(
                        websocket,
                        {
                            "type": "error",
                            "code": "EMPTY_ANSWER",
                            "message": (
                                "No answer was received."
                            ),
                        },
                    )

                    continue

                should_break = await process_student_answer(
                    websocket, session, answer
                )

                if should_break:
                    break

                continue

            # =================================================
            # AUDIO  (Whisper STT integration point)
            # =================================================

            if message_type == "audio":

                audio_data = message.get(
                    "data"
                )

                if not audio_data:

                    await safe_send(
                        websocket,
                        {
                            "type": "error",
                            "code": "EMPTY_AUDIO",
                            "message": (
                                "Audio data was not received."
                            ),
                        },
                    )

                    continue

                await safe_send(
                    websocket,
                    {
                        "type": "audio_received",
                        "message": (
                            "Audio received. Transcribing..."
                        ),
                    },
                )

                stt_service = get_stt_service()

                try:

                    stt_result = await asyncio.to_thread(
                        stt_service.transcribe_base64_audio,
                        audio_data,
                        message.get("filename", "answer.webm"),
                    )

                except Exception as exc:

                    logger.exception(
                        "STT transcription error: %s", exc
                    )

                    stt_result = {
                        "success": False,
                        "error": "TRANSCRIPTION_FAILED",
                    }

                if not stt_result.get("success"):

                    error_code = stt_result.get(
                        "error", "TRANSCRIPTION_FAILED"
                    )

                    error_messages = {
                        "STT_NOT_CONFIGURED": (
                            "Speech-to-text is not configured on "
                            "the server (missing OPENAI_API_KEY). "
                            "Please type your answer instead."
                        ),
                        "EMPTY_AUDIO": (
                            "No audio was captured. Please try "
                            "recording again."
                        ),
                        "UNCLEAR_AUDIO": (
                            "Could not understand the audio. "
                            "Please speak clearly and try again."
                        ),
                        "INVALID_AUDIO_ENCODING": (
                            "Audio data was corrupted in transit. "
                            "Please try recording again."
                        ),
                    }

                    await safe_send(
                        websocket,
                        {
                            "type": "error",
                            "code": error_code,
                            "message": error_messages.get(
                                error_code,
                                "Unable to transcribe audio.",
                            ),
                        },
                    )

                    continue

                transcript_text = stt_result["text"]

                await safe_send(
                    websocket,
                    {
                        "type": "transcript_ready",
                        "text": transcript_text,
                    },
                )

                should_break = await process_student_answer(
                    websocket, session, transcript_text
                )

                if should_break:
                    break

                continue

            # =================================================
            # UNKNOWN MESSAGE
            # =================================================

            await safe_send(
                websocket,
                {
                    "type": "error",
                    "code": "UNKNOWN_MESSAGE_TYPE",
                    "message": (
                        f"Unsupported message type: "
                        f"{message_type}"
                    ),
                },
            )

    # ========================================================
    # DISCONNECT
    # ========================================================

    except WebSocketDisconnect:

        logger.info(
            "Viva WebSocket disconnected: %s",
            session_id,
        )

        # Keep active session alive so React can reconnect.
        if session["status"] == "active":

            session["websocket"] = None

            logger.info(
                "Viva session kept alive for reconnect: %s",
                session_id,
            )

    # ========================================================
    # UNEXPECTED ERROR
    # ========================================================

    except Exception as exc:

        logger.exception(
            "Unexpected Viva WebSocket error: %s",
            exc,
        )

        session["websocket"] = None

        try:

            await safe_send(
                websocket,
                {
                    "type": "error",
                    "code": "WEBSOCKET_ERROR",
                    "message": (
                        "Unexpected server error."
                    ),
                },
            )

        except Exception:
            pass

    # ========================================================
    # CLEANUP
    # ========================================================

    finally:

        # Only clear the socket if this connection is still
        # the active connection.
        if session.get("websocket") is websocket:

            session["websocket"] = None
