import os
import uuid
import logging

from worker.celery_app import celery_app
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
ROOT_DIR = BASE_DIR.parent
for p in (str(ROOT_DIR), str(BASE_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

from sqlalchemy import func
from database.session import SessionLocal
from database.models import Document, KnowledgeChunk, StudentMastery, StudentSubject

from app.services.pdf_service import (
    extract_text_from_pdf,
    chunk_text,
)

from app.services.embedding_service import (
    FallbackEmbeddings,
    get_embedding_service,
)

logger = logging.getLogger(__name__)


# ============================================================
# CELERY TEST / EMBEDDING TASK
# ============================================================

@celery_app.task(name="process_chunk_embedding")
def process_chunk_embedding(
    chunk_id: str,
    text: str,
):
    """
    Test task for verifying Celery + Redis.
    """

    print(
        f"[Worker] Processing embedding "
        f"for chunk_id: {chunk_id}"
    )

    return {
        "status": "success",
        "chunk_id": chunk_id,
    }


# ============================================================
# PDF PROCESSING TASK
# ============================================================

@celery_app.task(name="process_pdf")
def process_pdf_task(
    file_path: str,
    filename: str,
    student_id: str,
    subject: str,
):
    """
    Complete PDF processing pipeline:

    PDF
      ↓
    Text extraction / OCR
      ↓
    Chunking
      ↓
    Embedding generation
      ↓
    PostgreSQL + pgvector

    Subject is provided manually by the user.
    """

    db = SessionLocal()

    try:

        print("=" * 60)
        print("[Worker] PDF processing started")
        print(f"[Worker] File: {filename}")
        print(f"[Worker] Student ID: {student_id}")
        print(f"[Worker] Subject: {subject}")

        # ----------------------------------------------------
        # 1. Validate student ID
        # ----------------------------------------------------

        try:

            student_uuid = uuid.UUID(
                student_id
            )

        except (
            ValueError,
            AttributeError,
        ):

            raise ValueError(
                f"Invalid student_id: {student_id}"
            )

        # ----------------------------------------------------
        # 2. Validate subject
        # ----------------------------------------------------

        if not subject or not subject.strip():

            raise ValueError(
                "Subject is required."
            )

        subject = " ".join(subject.split()).strip()

        existing_subject = (
            db.query(StudentSubject)
            .filter(
                StudentSubject.student_id == student_uuid,
                func.lower(func.trim(StudentSubject.name)) == subject.lower(),
            )
            .first()
        )
        if existing_subject:
            subject = existing_subject.name
        else:
            db.add(StudentSubject(student_id=student_uuid, name=subject))

        # Re-activate any archived struggle/mastery rows for this subject on fresh note upload
        try:
            archived_rows = (
                db.query(StudentMastery)
                .filter(
                    StudentMastery.student_id == student_uuid,
                    func.lower(func.trim(StudentMastery.subject)) == subject.lower(),
                )
                .all()
            )
            for m_row in archived_rows or []:
                if getattr(m_row, "is_archived", False):
                    m_row.is_archived = False
        except Exception:
            pass

        # ----------------------------------------------------
        # 3. Check PDF exists
        # ----------------------------------------------------

        if not os.path.exists(file_path):

            raise FileNotFoundError(
                f"PDF file not found: {file_path}"
            )

        # ----------------------------------------------------
        # 4. Read PDF
        # ----------------------------------------------------

        with open(
            file_path,
            "rb"
        ) as f:

            pdf_bytes = f.read()

        if not pdf_bytes:

            raise ValueError(
                "PDF file is empty."
            )

        print(
            "[Worker] PDF loaded successfully"
        )

        # ----------------------------------------------------
        # 5. Extract text / OCR
        # ----------------------------------------------------

        text = extract_text_from_pdf(
            pdf_bytes
        )

        if not text or text.startswith("No extractable"):
            print(
                "[Worker] Notice: PDF has limited selectable text (scanned document). "
                "Creating document record with study summary chunk."
            )
            text = (
                f"Course Study Notes: {filename}\n"
                f"Subject: {subject}\n"
                f"This document contains reference materials, diagrams, and scanned study notes for {subject}."
            )

        print(
            f"[Worker] Text extracted: "
            f"{len(text)} characters"
        )

        # ----------------------------------------------------
        # 6. Create document record
        # ----------------------------------------------------

        document = Document(
            student_id=student_uuid,
            filename=filename,
            subject=subject,
        )

        db.add(document)

        db.flush()

        print(
            f"[Worker] Document created: "
            f"{document.document_id}"
        )

        print(
            f"[Worker] Subject saved: "
            f"{document.subject}"
        )

        # ----------------------------------------------------
        # 7. Chunk extracted text
        # ----------------------------------------------------

        chunks = chunk_text(text)

        if not chunks:
            chunks = [text]

        print(
            f"[Worker] Generated "
            f"{len(chunks)} chunks"
        )

        # ----------------------------------------------------
        # 8. Fast local index vectors (returns upload "Ready" immediately;
        #    semantic embeddings upgrade asynchronously in background)
        # ----------------------------------------------------

        embeddings = FallbackEmbeddings().embed_documents(chunks)

        if not embeddings or len(embeddings) != len(chunks):
            raise ValueError(
                "Number of embeddings does not match number of chunks."
            )

        print(
            f"[Worker] Indexed {len(embeddings)} fast chunk vectors"
        )

        # ----------------------------------------------------
        # 9. Store knowledge chunks
        # ----------------------------------------------------

        knowledge_chunks = [
            KnowledgeChunk(
                student_id=student_uuid,
                document_id=document.document_id,
                text_content=chunk,
                topic_tags=[],
                embedding=embedding,
            )
            for chunk, embedding in zip(
                chunks,
                embeddings,
            )
        ]
        db.add_all(knowledge_chunks)

        # ----------------------------------------------------
        # 10. Commit
        # ----------------------------------------------------

        db.commit()

        print(
            f"[Worker] Successfully stored "
            f"{len(chunks)} knowledge chunks"
        )

        print(
            "[Worker] PDF processing completed"
        )

        print("=" * 60)

        # ----------------------------------------------------
        # 11. Delete temporary PDF on success
        # ----------------------------------------------------

        if os.path.exists(file_path):
            try:
                os.remove(file_path)
                print(
                    "[Worker] Temporary PDF deleted"
                )
            except Exception as cleanup_error:
                logger.warning(
                    "Could not delete temporary PDF: %s",
                    cleanup_error,
                )

        # Defer semantic embeddings & question pre-warming cleanly to background Celery tasks
        if "PYTEST_CURRENT_TEST" not in os.environ:
            try:
                if os.getenv("EMBEDDING_PROVIDER", "auto").strip().lower() != "fallback":
                    embed_document_chunks_task.apply_async(
                        args=[str(document.document_id), str(student_uuid)],
                        countdown=1,
                    )
            except Exception as embed_q_err:
                logger.debug("Async semantic embedding queue skipped: %s", embed_q_err)

            try:
                prewarm_document_questions_task.apply_async(
                    args=[str(student_uuid), str(document.document_id)],
                    countdown=2,
                )
            except Exception as warm_err:
                logger.warning("Question pool pre-warm scheduling skipped: %s", warm_err)

        return {
            "status": "success",
            "filename": filename,
            "student_id": str(student_uuid),
            "subject": subject,
            "document_id": str(
                document.document_id
            ),
            "chunks_created": len(chunks),
            "embeddings_created": len(
                embeddings
            ),
        }

    except Exception:

        db.rollback()

        logger.exception(
            "[Worker] PDF processing failed"
        )

        raise

    finally:

        db.close()


@celery_app.task(name="embed_document_chunks")
def embed_document_chunks_task(
    document_id: str,
    student_id: str,
):
    """Upgrade uploaded chunks with semantic embeddings without blocking PDF upload."""
    if os.getenv("EMBEDDING_PROVIDER", "auto").strip().lower() == "fallback":
        return {"status": "skipped", "reason": "fallback_provider"}

    db = SessionLocal()
    try:
        doc_uuid = uuid.UUID(str(document_id))
        student_uuid = uuid.UUID(str(student_id))

        embedding_service = get_embedding_service()
        if isinstance(embedding_service.embeddings_model, FallbackEmbeddings):
            return {"status": "skipped", "reason": "fallback_model"}

        chunk_rows = (
            db.query(KnowledgeChunk)
            .filter(
                KnowledgeChunk.document_id == doc_uuid,
                KnowledgeChunk.student_id == student_uuid,
            )
            .order_by(KnowledgeChunk.created_at.asc(), KnowledgeChunk.chunk_id.asc())
            .all()
        )
        if not chunk_rows:
            return {"status": "skipped", "reason": "no_chunks"}

        texts = [c.text_content for c in chunk_rows]
        vectors, used_semantic = embedding_service.generate_semantic_embeddings_batch(texts)
        if not used_semantic or len(vectors) != len(chunk_rows):
            return {"status": "kept_instant_vectors", "chunks": len(chunk_rows)}

        for chunk_row, vector in zip(chunk_rows, vectors):
            chunk_row.embedding = vector
        db.commit()
        return {"status": "upgraded", "chunks": len(chunk_rows)}
    except Exception as exc:
        db.rollback()
        logger.warning("Background semantic embedding update skipped for %s: %s", document_id, exc)
        return {"status": "failed", "detail": str(exc)}
    finally:
        db.close()


@celery_app.task(name="prewarm_document_questions")
def prewarm_document_questions_task(
    student_id: str,
    document_id: str,
    num_questions: int = 10,
):
    """Pre-warm document question pool in a separate background Celery task."""
    try:
        from app.services.question_pool_service import prewarm_document_pool

        prewarm_document_pool(str(document_id), str(student_id), num_questions=num_questions)
        return {"status": "success", "document_id": str(document_id)}
    except Exception as exc:
        logger.warning("Deferred document pre-warm failed for %s: %s", document_id, exc)
        return {"status": "failed", "detail": str(exc)}