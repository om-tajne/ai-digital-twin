import re
from typing import List, Any, Optional

from sqlalchemy import or_
from sqlalchemy.orm import Session

from langchain_core.documents import Document as LCDocument
from langchain_core.retrievers import BaseRetriever

from database.models import Document, KnowledgeChunk
from app.services.embedding_service import get_embedding_service


# ============================================================
# LANGCHAIN + PGVECTOR RETRIEVER
# ============================================================

class StudentPGVectorRetriever(BaseRetriever):
    """
    LangChain-compatible retriever using the existing
    PostgreSQL + pgvector KnowledgeChunk table.

    Flow:

        Query
          ↓
        LangChain Retriever
          ↓
        Embedding Service
          ↓
        Query Embedding
          ↓
        PostgreSQL + pgvector
          ↓
        Cosine Similarity
          ↓
        Top-K Relevant Chunks
          ↓
        LangChain Documents
    """

    db: Any
    student_id: Any
    top_k: int = 5

    class Config:
        arbitrary_types_allowed = True

    def _get_relevant_documents(
        self,
        query: str,
        *,
        run_manager=None,
    ) -> List[LCDocument]:

        if not query or not query.strip():
            return []

        # ----------------------------------------------------
        # Get embedding service
        # ----------------------------------------------------

        embedding_service = get_embedding_service()

        # ----------------------------------------------------
        # Convert query into embedding
        # ----------------------------------------------------

        query_embedding = (
            embedding_service.generate_embedding(
                query.strip()
            )
        )

        # ----------------------------------------------------
        # PostgreSQL + pgvector similarity search
        # ----------------------------------------------------

        chunks = (
            self.db.query(KnowledgeChunk)
            .filter(
                KnowledgeChunk.student_id == self.student_id,
                KnowledgeChunk.embedding.isnot(None),
            )
            .order_by(
                KnowledgeChunk.embedding.cosine_distance(
                    query_embedding
                )
            )
            .limit(self.top_k)
            .all()
        )

        # ----------------------------------------------------
        # Convert database records to LangChain Documents
        # ----------------------------------------------------

        documents = []

        for chunk in chunks:

            metadata = {
                "chunk_id": str(chunk.chunk_id),
                "student_id": str(chunk.student_id),
                "document_id": (
                    str(chunk.document_id)
                    if chunk.document_id
                    else None
                ),
                "topic_tags": chunk.topic_tags or [],
            }

            documents.append(
                LCDocument(
                    page_content=chunk.text_content,
                    metadata=metadata,
                )
            )

        return documents


# ============================================================
# CREATE STUDENT RETRIEVER
# ============================================================

def get_student_retriever(
    db: Session,
    student_id,
    top_k: int = 5,
):
    """
    Create a LangChain retriever for one student.
    """

    return StudentPGVectorRetriever(
        db=db,
        student_id=student_id,
        top_k=top_k,
    )


# ============================================================
# RETRIEVE RELEVANT CHUNKS
# ============================================================

def retrieve_relevant_chunks(
    db: Session,
    student_id,
    query: str,
    top_k: int = 5,
):
    """
    Retrieve relevant student knowledge chunks using:

        LangChain
        +
        PostgreSQL
        +
        pgvector
        +
        cosine similarity

    This function keeps the same interface already used
    by routes.py.
    """

    if not query or not query.strip():
        return []

    # --------------------------------------------------------
    # Create LangChain retriever
    # --------------------------------------------------------

    retriever = get_student_retriever(
        db=db,
        student_id=student_id,
        top_k=top_k,
    )

    # --------------------------------------------------------
    # LangChain retrieval
    # --------------------------------------------------------

    documents = retriever.invoke(
        query.strip()
    )

    if not documents:
        return []

    # --------------------------------------------------------
    # Get original database chunk IDs
    # --------------------------------------------------------

    chunk_ids = []

    for document in documents:

        chunk_id = document.metadata.get(
            "chunk_id"
        )

        if chunk_id:
            chunk_ids.append(
                str(chunk_id)
            )

    if not chunk_ids:
        return []

    # --------------------------------------------------------
    # Fetch original KnowledgeChunk objects
    #
    # routes.py expects:
    #
    # chunk.text_content
    # --------------------------------------------------------

    chunks = (
        db.query(KnowledgeChunk)
        .filter(
            KnowledgeChunk.student_id == student_id,
            KnowledgeChunk.chunk_id.in_(chunk_ids),
        )
        .all()
    )

    # --------------------------------------------------------
    # Preserve LangChain retrieval ranking
    # --------------------------------------------------------

    chunk_map = {
        str(chunk.chunk_id): chunk
        for chunk in chunks
    }

    ordered_chunks = []

    for chunk_id in chunk_ids:

        chunk = chunk_map.get(
            str(chunk_id)
        )

        if chunk:
            ordered_chunks.append(
                chunk
            )

    return ordered_chunks


_TOPIC_STOPWORDS = frozenset({
    "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "in",
    "into", "is", "it", "of", "on", "only", "or", "question", "questions",
    "quiz", "notes", "the", "this", "to", "topic", "with", "about",
})


def _extract_topic_keywords(topic: str) -> List[str]:
    """Extract ordered, deduplicated keywords from a topic name."""
    raw_tokens = re.findall(r"[a-z0-9]+", (topic or "").lower())
    keywords = [
        tok for tok in dict.fromkeys(raw_tokens)
        if len(tok) >= 2 and tok not in _TOPIC_STOPWORDS
    ]
    if not keywords:
        keywords = [tok for tok in dict.fromkeys(raw_tokens) if len(tok) >= 2]
    # Prefer longer, more discriminative words first when slicing for SQL filters
    return sorted(keywords, key=lambda w: (-len(w), keywords.index(w)))


def retrieve_topic_chunks_fast(
    db: Session,
    student_id: Any,
    topic: str,
    subject: Optional[str] = None,
    top_k: int = 5,
) -> List[Any]:
    """Fast SQL keyword retrieval for a student's topic chunks without external embedding latency.

    Returns empty list when no keyword-matching chunks exist so callers can decide
    whether to fall back to vector similarity retrieval.
    """
    clean_topic = " ".join(str(topic or "").split()).strip()
    if not clean_topic:
        return []

    keywords = _extract_topic_keywords(clean_topic)
    if not keywords:
        return []

    try:
        ilike_filters = [
            KnowledgeChunk.text_content.ilike(f"%{kw}%")
            for kw in keywords[:6]
        ]
        candidates = (
            db.query(KnowledgeChunk)
            .filter(
                KnowledgeChunk.student_id == student_id,
                or_(*ilike_filters),
            )
            .limit(80)
            .all()
        )
    except Exception:
        return []

    if not candidates:
        return []

    # Optional subject document lookup for tie-breaking only (never substitutes for topic match)
    matching_doc_ids = set()
    clean_subject = (subject or "").strip().lower()
    if clean_subject and clean_subject != "general":
        try:
            docs = (
                db.query(Document)
                .filter(Document.student_id == student_id)
                .all()
            )
            for doc in docs or []:
                doc_subj = (getattr(doc, "subject", None) or "").lower()
                doc_name = (getattr(doc, "filename", None) or "").lower()
                if clean_subject in doc_subj or doc_subj in clean_subject or clean_subject in doc_name:
                    matching_doc_ids.add(str(getattr(doc, "document_id", "")))
        except Exception:
            pass

    phrase_lower = clean_topic.lower()
    scored = []
    for idx, chunk in enumerate(candidates):
        text = getattr(chunk, "text_content", None)
        if not isinstance(text, str) or not text.strip():
            continue
        lower_text = text.lower()

        score = 0
        if phrase_lower in lower_text:
            score += 100

        keyword_hits = 0
        for kw in keywords:
            if re.search(rf"\b{re.escape(kw)}s?\b", lower_text):
                score += 15 if len(kw) >= 4 else 8
                keyword_hits += 1
            elif len(kw) >= 4 and kw in lower_text:
                score += 5
                keyword_hits += 1

        if keyword_hits == 0:
            continue

        if matching_doc_ids and str(getattr(chunk, "document_id", "")) in matching_doc_ids:
            score += 4

        scored.append((score, -idx, chunk))

    if not scored:
        return []

    scored.sort(key=lambda item: (item[0], item[1]), reverse=True)
    return [item[2] for item in scored[:top_k]]


def retrieve_subject_chunks_fast(
    db: Session,
    student_id: Any,
    subject: Optional[str] = None,
    top_k: int = 5,
) -> List[Any]:
    """Return chunks belonging to the student's documents for the given subject (0 external API calls).

    Used when topic keywords are generic (e.g. 'Course Overview', 'Comprehensive Content') so
    subject-specific notes are preferred before falling back to cross-subject vector similarity.
    """
    clean_subject = (subject or "").strip().lower()
    if not clean_subject or clean_subject == "general":
        return []

    try:
        docs = (
            db.query(Document)
            .filter(Document.student_id == student_id)
            .all()
        )
    except Exception:
        return []

    matching_doc_ids = set()
    for doc in docs or []:
        doc_subj = (getattr(doc, "subject", None) or "").strip().lower()
        doc_name = (getattr(doc, "filename", None) or "").strip().lower()
        if doc_subj == clean_subject or (
            len(clean_subject) >= 2
            and (clean_subject in doc_subj or doc_subj in clean_subject or clean_subject in doc_name)
        ):
            doc_id = getattr(doc, "document_id", None)
            if doc_id is not None:
                matching_doc_ids.add(str(doc_id))

    if not matching_doc_ids:
        return []

    try:
        all_chunks = (
            db.query(KnowledgeChunk)
            .filter(KnowledgeChunk.student_id == student_id)
            .all()
        )
    except Exception:
        return []

    by_doc = {doc_id: [] for doc_id in matching_doc_ids}
    for c in all_chunks or []:
        doc_id = str(getattr(c, "document_id", ""))
        text = getattr(c, "text_content", None)
        if doc_id in by_doc and isinstance(text, str) and text.strip():
            by_doc[doc_id].append(c)

    # Round-robin across all PDFs of this subject so multi-PDF subjects stay balanced
    interleaved = []
    buckets = [items for items in by_doc.values() if items]
    idx = 0
    while len(interleaved) < top_k and buckets:
        added = False
        for bucket in buckets:
            if idx < len(bucket):
                interleaved.append(bucket[idx])
                added = True
                if len(interleaved) >= top_k:
                    break
        if not added:
            break
        idx += 1

    return interleaved[:top_k]