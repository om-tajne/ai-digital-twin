"""Idempotent presentation & submission demo data seeder.

Populates PostgreSQL with rich, realistic demo accounts and telemetry across
every feature (Library PDFs + RAG vector chunks, BKT Mastery & historical
snapshots, Top Struggles, Tests + Questions, AI Viva sessions, SM-2 Revision
Schedules + History, Guardian linkage, and Pro payment records).

Usage (from repo root):
    python -m database.seed_demo_data
    # or:
    npm run seed
"""

from __future__ import annotations

import hashlib
import math
import os
import secrets
import sys
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Dict, Iterable, List, Optional, Tuple

from sqlalchemy import func
from sqlalchemy.orm import Session

# Ensure project root is importable when invoked as a script or module
ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

from database.models import (  # noqa: E402
    Document,
    Guardian,
    KnowledgeChunk,
    MasterySnapshot,
    Payment,
    RevisionHistory,
    RevisionSchedule,
    Student,
    StudentMastery,
    StudentMasteryHistory,
    StudentRevisionSettings,
    SyllabusWeight,
    Test,
    TestQuestion,
    VivaExchange,
    VivaSession,
)
from database.schema import init_database  # noqa: E402
from database.session import Base, SessionLocal, engine  # noqa: E402

TARGET_VECTOR_DIM = 1536

DEMO_PRO_EMAIL = "demo@aidigitaltwin.com"
DEMO_FREE_EMAIL = "demo.free@aidigitaltwin.com"
DEMO_GUARDIAN_EMAIL = "parent.demo@aidigitaltwin.com"
DEMO_PASSWORD = "Demo@1234"
PRIMARY_USER_EMAIL = os.getenv("PRIMARY_USER_EMAIL", "").strip().lower()


def _deterministic_uuid(name: str) -> uuid.UUID:
    return uuid.uuid5(uuid.NAMESPACE_DNS, f"ai-digital-twin.demo.{name}")


def _hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    hashed = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt.encode("utf-8"),
        100000,
    )
    return f"{salt}${hashed.hex()}"


def _fallback_embedding(text: str) -> List[float]:
    """Deterministic 1536-dim normalized vector matching FallbackEmbeddings."""
    hash_bytes = hashlib.sha256(text.encode("utf-8")).digest()
    vector = []
    for i in range(TARGET_VECTOR_DIM):
        byte_idx = (i * 2) % len(hash_bytes)
        val = (
            hash_bytes[byte_idx]
            + hash_bytes[(byte_idx + 1) % len(hash_bytes)] * 256
        ) / 65535.0
        angle = (i * 0.1) + val * math.pi
        vector.append(math.sin(angle) * math.cos(i * 0.05))
    magnitude = math.sqrt(sum(x * x for x in vector))
    if magnitude > 0:
        vector = [x / magnitude for x in vector]
    return vector


def _upsert_syllabus_weights(db: Session, weights: Iterable[Tuple[str, str, float]]) -> int:
    added = 0
    for subject, topic, weight in weights:
        existing = (
            db.query(SyllabusWeight)
            .filter(
                func.lower(SyllabusWeight.subject) == subject.lower(),
                func.lower(SyllabusWeight.topic) == topic.lower(),
            )
            .first()
        )
        if existing:
            if float(existing.weight or 0.0) < weight:
                existing.weight = weight
            continue
        db.add(
            SyllabusWeight(
                weight_id=_deterministic_uuid(f"weight.{subject}.{topic}"),
                subject=subject,
                topic=topic,
                weight=weight,
            )
        )
        added += 1
    db.flush()
    return added


def _ensure_guardian(db: Session, email: str, full_name: str, password: str) -> Guardian:
    clean_email = email.strip().lower()
    guardian = (
        db.query(Guardian)
        .filter(func.lower(func.trim(Guardian.email)) == clean_email)
        .first()
    )
    if guardian:
        return guardian
    guardian = Guardian(
        guardian_id=_deterministic_uuid(f"guardian.{clean_email}"),
        email=clean_email,
        full_name=full_name,
        password_hash=_hash_password(password),
    )
    db.add(guardian)
    db.flush()
    return guardian


def _ensure_student(
    db: Session,
    *,
    email: str,
    full_name: str,
    password: str,
    board: str,
    grade: str,
    dob: date,
    guardian_email: str,
    is_pro: bool,
) -> Student:
    clean_email = email.strip().lower()
    student = (
        db.query(Student)
        .filter(func.lower(func.trim(Student.email)) == clean_email)
        .first()
    )
    if student:
        if not student.password_hash:
            student.password_hash = _hash_password(password)
        if not student.guardian_email:
            student.guardian_email = guardian_email
        return student

    student = Student(
        student_id=_deterministic_uuid(f"student.{clean_email}"),
        email=clean_email,
        full_name=full_name,
        password_hash=_hash_password(password),
        board=board,
        grade=grade,
        date_of_birth=dob,
        guardian_email=guardian_email,
        is_pro=is_pro,
        pro_plan_expires_at=(
            datetime.now(timezone.utc) + timedelta(days=365) if is_pro else None
        ),
    )
    db.add(student)
    db.flush()
    return student


def _seed_documents(
    db: Session,
    student_id: uuid.UUID,
    docs: List[dict],
) -> int:
    added_docs = 0
    now = datetime.now(timezone.utc)
    for idx, spec in enumerate(docs):
        existing = (
            db.query(Document)
            .filter(
                Document.student_id == student_id,
                Document.filename == spec["filename"],
            )
            .first()
        )
        if existing:
            chunk_count = (
                db.query(KnowledgeChunk)
                .filter(KnowledgeChunk.document_id == existing.document_id)
                .count()
            )
            if chunk_count == 0:
                for chunk_text in spec["chunks"]:
                    db.add(
                        KnowledgeChunk(
                            student_id=student_id,
                            document_id=existing.document_id,
                            text_content=chunk_text,
                            topic_tags=spec["tags"],
                            embedding=_fallback_embedding(chunk_text),
                        )
                    )
            continue

        doc_id = _deterministic_uuid(f"doc.{student_id}.{spec['filename']}")
        doc = Document(
            document_id=doc_id,
            student_id=student_id,
            filename=spec["filename"],
            subject=spec["subject"],
            created_at=now - timedelta(days=max(1, 18 - idx * 3)),
        )
        db.add(doc)
        db.flush()

        for c_idx, chunk_text in enumerate(spec["chunks"]):
            db.add(
                KnowledgeChunk(
                    chunk_id=_deterministic_uuid(f"chunk.{doc_id}.{c_idx}"),
                    student_id=student_id,
                    document_id=doc_id,
                    text_content=chunk_text,
                    topic_tags=spec["tags"],
                    embedding=_fallback_embedding(chunk_text),
                )
            )
        added_docs += 1
    db.flush()
    return added_docs


def _seed_mastery_and_history(
    db: Session,
    student_id: uuid.UUID,
    topics: List[dict],
) -> Dict[Tuple[str, str], StudentMastery]:
    now = datetime.now(timezone.utc)
    mastery_map: Dict[Tuple[str, str], StudentMastery] = {}

    for item in topics:
        subject = item["subject"]
        topic = item["topic"]
        existing = (
            db.query(StudentMastery)
            .filter(
                StudentMastery.student_id == student_id,
                func.lower(StudentMastery.subject) == subject.lower(),
                func.lower(StudentMastery.topic) == topic.lower(),
            )
            .first()
        )
        if existing:
            mastery_map[(subject, topic)] = existing
            continue

        updated_at = now - timedelta(days=item["days_ago"])
        created_at = now - timedelta(days=item["days_ago"] + 10)
        mastery_id = _deterministic_uuid(f"mastery.{student_id}.{subject}.{topic}")
        rec = StudentMastery(
            mastery_id=mastery_id,
            student_id=student_id,
            subject=subject,
            topic=topic,
            correct_answers=item["correct"],
            total_questions=item["total"],
            mastery_score=item["score"],
            created_at=created_at,
            updated_at=updated_at,
        )
        db.add(rec)
        db.flush()
        mastery_map[(subject, topic)] = rec

        has_snapshots = (
            db.query(MasterySnapshot)
            .filter(
                MasterySnapshot.student_id == student_id,
                func.lower(MasterySnapshot.subject) == subject.lower(),
                func.lower(MasterySnapshot.topic) == topic.lower(),
            )
            .count()
        )
        if has_snapshots == 0:
            for step_idx, (snap_days, snap_score, snap_c, snap_t, src_type) in enumerate(
                item["timeline"]
            ):
                snap_at = now - timedelta(days=snap_days)
                db.add(
                    MasterySnapshot(
                        snapshot_id=_deterministic_uuid(
                            f"snap.{mastery_id}.{step_idx}"
                        ),
                        student_id=student_id,
                        subject=subject,
                        topic=topic,
                        correct_answers=snap_c,
                        total_questions=snap_t,
                        mastery_score=snap_score,
                        snapshot_at=snap_at,
                    )
                )
                db.add(
                    StudentMasteryHistory(
                        history_id=_deterministic_uuid(
                            f"mhist.{mastery_id}.{step_idx}"
                        ),
                        student_id=student_id,
                        mastery_id=mastery_id,
                        subject=subject,
                        topic=topic,
                        mastery_score=snap_score,
                        source_type=src_type,
                        source_id=f"demo-{src_type}-{step_idx + 1}",
                        timestamp=snap_at,
                    )
                )

    db.flush()
    return mastery_map


def _seed_tests(
    db: Session,
    student_id: uuid.UUID,
    tests_spec: List[dict],
) -> int:
    added = 0
    now = datetime.now(timezone.utc)
    for t_idx, spec in enumerate(tests_spec):
        existing = (
            db.query(Test)
            .filter(
                Test.student_id == student_id,
                Test.title == spec["title"],
            )
            .first()
        )
        if existing:
            continue

        test_id = _deterministic_uuid(f"test.{student_id}.{spec['title']}")
        test = Test(
            test_id=test_id,
            student_id=student_id,
            title=spec["title"],
            subject=spec["subject"],
            created_at=now - timedelta(days=spec.get("days_ago", t_idx + 2)),
        )
        db.add(test)
        db.flush()

        for q_idx, q in enumerate(spec["questions"]):
            db.add(
                TestQuestion(
                    question_id=_deterministic_uuid(f"tq.{test_id}.{q_idx}"),
                    test_id=test_id,
                    topic=q["topic"],
                    question_text=q["question"],
                    correct_answer=q["answer"],
                    created_at=now - timedelta(days=spec.get("days_ago", t_idx + 2)),
                )
            )
        added += 1
    db.flush()
    return added


def _seed_viva_sessions(
    db: Session,
    student_id: uuid.UUID,
    sessions_spec: List[dict],
) -> int:
    added = 0
    now = datetime.now(timezone.utc)
    for s_idx, spec in enumerate(sessions_spec):
        session_id = _deterministic_uuid(f"viva.{student_id}.{spec['key']}")
        existing = (
            db.query(VivaSession)
            .filter(VivaSession.session_id == session_id)
            .first()
        )
        if existing:
            continue

        started_at = now - timedelta(days=spec["days_ago"], minutes=12)
        completed_at = now - timedelta(days=spec["days_ago"])
        session = VivaSession(
            session_id=session_id,
            student_id=student_id,
            topic=spec["topic"],
            status="completed",
            started_at=started_at,
            completed_at=completed_at,
            average_score=spec["average_score"],
            performance_label=spec["performance_label"],
            summary_feedback=spec["summary_feedback"],
        )
        db.add(session)
        db.flush()

        for ex_idx, ex in enumerate(spec["exchanges"], start=1):
            db.add(
                VivaExchange(
                    exchange_id=_deterministic_uuid(f"vivaex.{session_id}.{ex_idx}"),
                    session_id=session_id,
                    question_number=ex_idx,
                    question=ex["question"],
                    answer=ex["answer"],
                    topic=spec["topic"],
                    score=ex["score"],
                    feedback=ex["feedback"],
                )
            )
        added += 1
    db.flush()
    return added


def _seed_revisions(
    db: Session,
    student_id: uuid.UUID,
    *,
    max_daily_minutes: int,
    schedules_spec: List[dict],
) -> int:
    settings = (
        db.query(StudentRevisionSettings)
        .filter(StudentRevisionSettings.student_id == student_id)
        .first()
    )
    if not settings:
        db.add(
            StudentRevisionSettings(
                student_id=student_id,
                max_daily_minutes=max_daily_minutes,
            )
        )
        db.flush()

    today = date.today()
    now_naive = datetime.now(timezone.utc).replace(tzinfo=None)
    added = 0

    for item in schedules_spec:
        existing = (
            db.query(RevisionSchedule)
            .filter(
                RevisionSchedule.student_id == student_id,
                func.lower(RevisionSchedule.subject) == item["subject"].lower(),
                func.lower(RevisionSchedule.topic) == item["topic"].lower(),
            )
            .first()
        )
        if existing:
            continue

        sched_id = _deterministic_uuid(
            f"rev.{student_id}.{item['subject']}.{item['topic']}"
        )
        last_rev = (
            now_naive - timedelta(days=item["last_reviewed_days_ago"])
            if item.get("last_reviewed_days_ago") is not None
            else None
        )
        sched = RevisionSchedule(
            id=sched_id,
            student_id=student_id,
            subject=item["subject"],
            topic=item["topic"],
            struggle_score=item["struggle_score"],
            priority=item["priority"],
            estimated_minutes=item["estimated_minutes"],
            status=item["status"],
            repetition_number=item["repetition"],
            easiness_factor=item["ef"],
            interval_days=item["interval_days"],
            next_review_date=today + timedelta(days=item["due_offset_days"]),
            last_reviewed_at=last_rev,
        )
        db.add(sched)
        db.flush()

        for h_idx, h in enumerate(item.get("history", [])):
            db.add(
                RevisionHistory(
                    schedule_id=sched_id,
                    quality=h["quality"],
                    was_success=h["quality"] >= 3,
                    easiness_factor_before=h["ef_before"],
                    interval_days_before=h["int_before"],
                    repetition_number_before=h["rep_before"],
                    easiness_factor_after=h["ef_after"],
                    interval_days_after=h["int_after"],
                    repetition_number_after=h["rep_after"],
                    reviewed_at=now_naive - timedelta(days=h["days_ago"]),
                )
            )
        added += 1

    db.flush()
    return added


def _ensure_payment(
    db: Session,
    student_id: uuid.UUID,
    order_id: str,
    payment_id: str,
) -> None:
    existing = (
        db.query(Payment)
        .filter(Payment.razorpay_order_id == order_id)
        .first()
    )
    if existing:
        return
    db.add(
        Payment(
            payment_id=_deterministic_uuid(f"payment.{order_id}"),
            student_id=student_id,
            razorpay_order_id=order_id,
            razorpay_payment_id=payment_id,
            razorpay_signature="demo_verified_signature",
            amount=49900,
            currency="INR",
            status="captured",
        )
    )
    db.flush()


def _enrich_primary_user(db: Session) -> Optional[uuid.UUID]:
    """Safely polish and enrich the primary developer/presenter account if configured."""
    if not PRIMARY_USER_EMAIL:
        return None
    student = (
        db.query(Student)
        .filter(func.lower(func.trim(Student.email)) == PRIMARY_USER_EMAIL)
        .first()
    )
    if not student:
        return None

    sid = student.student_id

    # Normalize the legacy typo 'Opearting system' -> 'Operating Systems' safely
    typo_docs = (
        db.query(Document)
        .filter(
            Document.student_id == sid,
            func.lower(Document.subject) == "opearting system",
        )
        .all()
    )
    for d in typo_docs:
        d.subject = "Operating Systems"

    typo_snaps = (
        db.query(MasterySnapshot)
        .filter(
            MasterySnapshot.student_id == sid,
            func.lower(MasterySnapshot.subject) == "opearting system",
        )
        .all()
    )
    for snap in typo_snaps:
        snap.subject = "Operating Systems"

    typo_hist = (
        db.query(StudentMasteryHistory)
        .filter(
            StudentMasteryHistory.student_id == sid,
            func.lower(StudentMasteryHistory.subject) == "opearting system",
        )
        .all()
    )
    for h in typo_hist:
        h.subject = "Operating Systems"

    typo_mastery = (
        db.query(StudentMastery)
        .filter(
            StudentMastery.student_id == sid,
            func.lower(StudentMastery.subject) == "opearting system",
        )
        .all()
    )
    for m in typo_mastery:
        clash = (
            db.query(StudentMastery)
            .filter(
                StudentMastery.student_id == sid,
                func.lower(StudentMastery.subject) == "operating systems",
                func.lower(StudentMastery.topic) == m.topic.lower(),
            )
            .first()
        )
        if not clash:
            m.subject = "Operating Systems"

    typo_scheds = (
        db.query(RevisionSchedule)
        .filter(
            RevisionSchedule.student_id == sid,
            func.lower(RevisionSchedule.subject) == "opearting system",
        )
        .all()
    )
    for rs in typo_scheds:
        clash = (
            db.query(RevisionSchedule)
            .filter(
                RevisionSchedule.student_id == sid,
                func.lower(RevisionSchedule.subject) == "operating systems",
                func.lower(RevisionSchedule.topic) == rs.topic.lower(),
            )
            .first()
        )
        if not clash:
            rs.subject = "Operating Systems"

    db.flush()

    # Add sample completed Tests if this student has 0 tests
    if db.query(Test).filter(Test.student_id == sid).count() == 0:
        _seed_tests(
            db,
            sid,
            [
                {
                    "title": "Operating Systems - Kernel & Sync Quiz",
                    "subject": "Operating Systems",
                    "days_ago": 5,
                    "questions": [
                        {
                            "topic": "Dual Mode Operations",
                            "question": "Which hardware bit distinguishes execution between user mode and kernel mode?",
                            "answer": "Mode bit (0 for kernel mode, 1 for user mode)",
                        },
                        {
                            "topic": "Counting Semaphore",
                            "question": "Which two atomic operations modify a counting semaphore?",
                            "answer": "wait() (P) and signal() (V)",
                        },
                        {
                            "topic": "Context Switching",
                            "question": "Where does the OS save process state during a context switch?",
                            "answer": "Process Control Block (PCB)",
                        },
                    ],
                },
                {
                    "title": "DAA Unit 3 - Greedy Algorithms Quiz",
                    "subject": "DAA",
                    "days_ago": 3,
                    "questions": [
                        {
                            "topic": "Minimum Spanning Trees",
                            "question": "What criterion do both Prim's and Kruskal's algorithms use?",
                            "answer": "Safe light-edge greedy selection without forming cycles",
                        },
                        {
                            "topic": "Huffman Coding",
                            "question": "What property guarantees unambiguous decoding in Huffman codes?",
                            "answer": "Prefix-free binary tree property",
                        },
                    ],
                },
                {
                    "title": "Physics & Calculus Readiness Check",
                    "subject": "Physics",
                    "days_ago": 1,
                    "questions": [
                        {
                            "topic": "Electromagnetism",
                            "question": "According to Lenz's law, what opposes the change in magnetic flux?",
                            "answer": "The direction of the induced current/EMF",
                        },
                        {
                            "topic": "Waves",
                            "question": "What condition produces constructive interference between coherent waves?",
                            "answer": "Path difference is an integer multiple of wavelength",
                        },
                    ],
                },
            ],
        )

    # Add 2 more Viva sessions alongside existing session if fewer than 3
    if db.query(VivaSession).filter(VivaSession.student_id == sid).count() < 3:
        _seed_viva_sessions(
            db,
            sid,
            [
                {
                    "key": "primary_os_viva",
                    "topic": "Operating Systems",
                    "days_ago": 4,
                    "average_score": 8.2,
                    "performance_label": "Strong Conceptual Mastery",
                    "summary_feedback": (
                        "Clear articulation of dual-mode transitions, PCB saves during context "
                        "switches, and semaphore synchronization primitives."
                    ),
                    "exchanges": [
                        {
                            "question": "How does the mode bit protect privileged CPU instructions?",
                            "answer": "Hardware checks the mode bit: kernel instructions execute only when mode bit is 0; user attempts trap to the OS.",
                            "score": 8.5,
                            "feedback": "Accurate explanation of trap generation on privileged instruction violations.",
                        },
                        {
                            "question": "Why must wait() and signal() execute atomically?",
                            "answer": "Non-atomic updates risk race conditions where two processes simultaneously decrement past zero.",
                            "score": 7.9,
                            "feedback": "Good grasp of mutual exclusion invariants on semaphore counters.",
                        },
                    ],
                },
                {
                    "key": "primary_daa_viva",
                    "topic": "Minimum Spanning Trees",
                    "days_ago": 2,
                    "average_score": 7.6,
                    "performance_label": "Solid Conceptual Base",
                    "summary_feedback": (
                        "Understands Kruskal's Union-Find cycle detection well; strengthen time "
                        "complexity comparison on dense vs sparse graphs."
                    ),
                    "exchanges": [
                        {
                            "question": "When is Prim's algorithm preferred over Kruskal's?",
                            "answer": "Prim's with adjacency representations works better on dense graphs, whereas Kruskal's excels on sparse edge lists.",
                            "score": 7.6,
                            "feedback": "Solid intuition; remember E log V vs V^2 trade-offs explicitly.",
                        },
                    ],
                },
            ],
        )

    # Seed RevisionHistory entries on existing RevisionSchedules if history is empty
    existing_scheds = (
        db.query(RevisionSchedule)
        .filter(RevisionSchedule.student_id == sid)
        .order_by(RevisionSchedule.struggle_score.asc())
        .all()
    )
    if existing_scheds:
        hist_count = (
            db.query(RevisionHistory)
            .join(RevisionSchedule, RevisionHistory.schedule_id == RevisionSchedule.id)
            .filter(RevisionSchedule.student_id == sid)
            .count()
        )
        if hist_count == 0:
            now_naive = datetime.now(timezone.utc).replace(tzinfo=None)
            today = date.today()
            sample_logs = [
                (4, 2.5, 1, 0, 2.5, 6, 2, 3),
                (5, 2.5, 6, 2, 2.6, 15, 3, 0),
                (3, 2.5, 1, 0, 2.36, 4, 1, 2),
                (2, 2.5, 6, 2, 2.18, 1, 0, 5),
            ]
            for idx, sched in enumerate(existing_scheds[:4]):
                q, ef_b, int_b, rep_b, ef_a, int_a, rep_a, days_ago = sample_logs[idx]
                db.add(
                    RevisionHistory(
                        schedule_id=sched.id,
                        quality=q,
                        was_success=q >= 3,
                        easiness_factor_before=ef_b,
                        interval_days_before=int_b,
                        repetition_number_before=rep_b,
                        easiness_factor_after=ef_a,
                        interval_days_after=int_a,
                        repetition_number_after=rep_a,
                        reviewed_at=now_naive - timedelta(days=days_ago),
                    )
                )
                if days_ago == 0:
                    sched.last_reviewed_at = now_naive
                    sched.status = "COMPLETED"
                    sched.next_review_date = today + timedelta(days=int_a)

    db.flush()
    return sid


def _clear_struggle_cache(student_ids: Iterable[uuid.UUID]) -> None:
    try:
        import redis

        redis_url = os.getenv("REDIS_URL", "redis://localhost:6379")
        client = redis.from_url(redis_url, decode_responses=True)
        for sid in student_ids:
            client.delete(f"struggles:{sid}")
    except Exception:
        pass


def seed_all() -> dict:
    init_database(engine, Base)
    db = SessionLocal()
    try:
        # 1. Syllabus weights for rich struggle ranking
        _upsert_syllabus_weights(
            db,
            [
                ("Operating Systems", "Deadlock Avoidance & Banker's Algorithm", 1.8),
                ("Operating Systems", "Counting Semaphores & Mutex Locks", 1.5),
                ("Operating Systems", "Context Switching & PCB", 1.3),
                ("Operating Systems", "Dual Mode Operations", 1.1),
                ("Operating Systems", "Counting Semaphore", 1.5),
                ("Operating Systems", "Mode Bit", 1.2),
                ("Operating Systems", "Kernel Mode Characteristics", 1.4),
                ("DAA", "Minimum Spanning Trees (Kruskal & Prim)", 1.7),
                ("DAA", "Huffman Coding & Prefix Trees", 1.4),
                ("DAA", "Greedy Fractional Knapsack", 1.2),
                ("Physics", "Electromagnetic Induction & Lenz's Law", 1.75),
                ("Physics", "Wave Optics & Interference", 1.4),
                ("Physics", "Newton's Laws & Kinematics", 1.2),
                ("Mathematics", "Bayes' Theorem & Conditional Probability", 1.6),
                ("Mathematics", "Integration by Parts", 1.35),
                ("Chemistry", "Chemical Bonding & Hybridization", 1.3),
            ],
        )

        # 2. Guardian account linked to both demo students
        _ensure_guardian(
            db,
            DEMO_GUARDIAN_EMAIL,
            "Rajesh Sharma",
            DEMO_PASSWORD,
        )

        # 3. Primary Presentation Student (Pro)
        pro_student = _ensure_student(
            db,
            email=DEMO_PRO_EMAIL,
            full_name="Aarav Sharma",
            password=DEMO_PASSWORD,
            board="CBSE",
            grade="12",
            dob=date(2008, 5, 14),
            guardian_email=DEMO_GUARDIAN_EMAIL,
            is_pro=True,
        )
        _ensure_payment(
            db,
            pro_student.student_id,
            "order_demo_aarav_pro_2026",
            "pay_demo_aarav_pro_2026",
        )

        _seed_documents(
            db,
            pro_student.student_id,
            [
                {
                    "filename": "OS_Process_Sync_and_Deadlocks.pdf",
                    "subject": "Operating Systems",
                    "tags": ["Operating Systems", "Deadlocks", "Semaphores", "Dual Mode"],
                    "chunks": [
                        (
                            "Dual-mode operation protects the operating system from errant user "
                            "programs using a hardware mode bit: 0 indicates kernel mode (privileged "
                            "instructions allowed) and 1 indicates user mode. System calls trigger a "
                            "software trap that switches to kernel mode safely."
                        ),
                        (
                            "A counting semaphore S tracks available identical resources via atomic "
                            "wait() (P) and signal() (V) operations. Deadlock occurs only when all "
                            "four Coffman conditions hold simultaneously: mutual exclusion, hold and "
                            "wait, no preemption, and circular wait."
                        ),
                        (
                            "Banker's Algorithm prevents unsafe allocations by simulating whether a "
                            "request leaves a safe sequence where every process can complete with "
                            "Available + Allocation resources."
                        ),
                    ],
                },
                {
                    "filename": "DAA_Greedy_and_MST_Notes.pdf",
                    "subject": "DAA",
                    "tags": ["DAA", "Greedy", "MST", "Huffman Coding"],
                    "chunks": [
                        (
                            "In Fractional Knapsack, sorting items by decreasing profit-to-weight "
                            "ratio pi/wi achieves the global optimum in O(n log n) time, whereas 0/1 "
                            "Knapsack requires Dynamic Programming."
                        ),
                        (
                            "Kruskal's algorithm sorts edges by ascending weight and adds safe edges "
                            "that do not create cycles using Disjoint Set Union (Union-Find) in "
                            "O(E log E). Prim's algorithm grows one tree from a root vertex."
                        ),
                        (
                            "Huffman Coding builds an optimal prefix-free binary tree from bottom "
                            "up by repeatedly merging the two lowest-frequency nodes in a min-heap."
                        ),
                    ],
                },
                {
                    "filename": "Physics_Electromagnetism_WaveOptics.pdf",
                    "subject": "Physics",
                    "tags": ["Physics", "Faraday", "Lenz", "Optics"],
                    "chunks": [
                        (
                            "Faraday's Law states the induced EMF equals the negative rate of change "
                            "of magnetic flux: e = -dPhi/dt. Lenz's Law explains the negative sign: "
                            "induced current always opposes the flux change that created it."
                        ),
                        (
                            "In Young's Double Slit Experiment, constructive interference occurs when "
                            "path difference equals n * lambda, yielding fringe width beta = lambda * D / d."
                        ),
                    ],
                },
                {
                    "filename": "Maths_Calculus_and_Probability.pdf",
                    "subject": "Mathematics",
                    "tags": ["Mathematics", "Calculus", "Probability", "Bayes"],
                    "chunks": [
                        (
                            "Bayes' Theorem computes posterior probability P(A|B) = P(B|A) * P(A) / P(B), "
                            "updating prior belief in light of new conditional evidence."
                        ),
                        (
                            "Integration by parts follows Integral(u dv) = u*v - Integral(v du), "
                            "choosing u via the ILATE precedence rule (Inverse, Log, Algebraic, Trig, Exp)."
                        ),
                    ],
                },
            ],
        )

        _seed_mastery_and_history(
            db,
            pro_student.student_id,
            [
                {
                    "subject": "Operating Systems",
                    "topic": "Deadlock Avoidance & Banker's Algorithm",
                    "correct": 2,
                    "total": 9,
                    "score": 0.19,
                    "days_ago": 14,
                    "timeline": [
                        (21, 0.12, 0, 3, "test"),
                        (18, 0.15, 1, 5, "test"),
                        (14, 0.19, 2, 9, "test"),
                    ],
                },
                {
                    "subject": "Physics",
                    "topic": "Electromagnetic Induction & Lenz's Law",
                    "correct": 3,
                    "total": 10,
                    "score": 0.26,
                    "days_ago": 11,
                    "timeline": [
                        (19, 0.15, 1, 5, "test"),
                        (11, 0.26, 3, 10, "viva"),
                    ],
                },
                {
                    "subject": "DAA",
                    "topic": "Minimum Spanning Trees (Kruskal & Prim)",
                    "correct": 4,
                    "total": 10,
                    "score": 0.34,
                    "days_ago": 9,
                    "timeline": [
                        (16, 0.18, 1, 4, "test"),
                        (9, 0.34, 4, 10, "test"),
                    ],
                },
                {
                    "subject": "Mathematics",
                    "topic": "Bayes' Theorem & Conditional Probability",
                    "correct": 5,
                    "total": 11,
                    "score": 0.42,
                    "days_ago": 7,
                    "timeline": [
                        (15, 0.25, 2, 6, "test"),
                        (7, 0.42, 5, 11, "test"),
                    ],
                },
                {
                    "subject": "Operating Systems",
                    "topic": "Counting Semaphores & Mutex Locks",
                    "correct": 4,
                    "total": 8,
                    "score": 0.48,
                    "days_ago": 6,
                    "timeline": [
                        (12, 0.29, 2, 5, "test"),
                        (6, 0.48, 4, 8, "viva"),
                    ],
                },
                {
                    "subject": "DAA",
                    "topic": "Huffman Coding & Prefix Trees",
                    "correct": 7,
                    "total": 10,
                    "score": 0.64,
                    "days_ago": 4,
                    "timeline": [
                        (13, 0.41, 3, 6, "test"),
                        (4, 0.64, 7, 10, "test"),
                    ],
                },
                {
                    "subject": "Physics",
                    "topic": "Wave Optics & Interference",
                    "correct": 7,
                    "total": 10,
                    "score": 0.68,
                    "days_ago": 3,
                    "timeline": [
                        (10, 0.46, 3, 6, "test"),
                        (3, 0.68, 7, 10, "test"),
                    ],
                },
                {
                    "subject": "Mathematics",
                    "topic": "Integration by Parts",
                    "correct": 8,
                    "total": 10,
                    "score": 0.72,
                    "days_ago": 2,
                    "timeline": [
                        (14, 0.51, 4, 7, "test"),
                        (2, 0.72, 8, 10, "viva"),
                    ],
                },
                {
                    "subject": "Operating Systems",
                    "topic": "Context Switching & PCB",
                    "correct": 9,
                    "total": 10,
                    "score": 0.84,
                    "days_ago": 2,
                    "timeline": [
                        (11, 0.62, 5, 7, "test"),
                        (2, 0.84, 9, 10, "viva"),
                    ],
                },
                {
                    "subject": "DAA",
                    "topic": "Greedy Fractional Knapsack",
                    "correct": 11,
                    "total": 12,
                    "score": 0.89,
                    "days_ago": 1,
                    "timeline": [
                        (9, 0.66, 6, 8, "test"),
                        (1, 0.89, 11, 12, "test"),
                    ],
                },
                {
                    "subject": "Physics",
                    "topic": "Newton's Laws & Kinematics",
                    "correct": 12,
                    "total": 13,
                    "score": 0.93,
                    "days_ago": 1,
                    "timeline": [
                        (8, 0.75, 7, 9, "test"),
                        (1, 0.93, 12, 13, "test"),
                    ],
                },
                {
                    "subject": "Operating Systems",
                    "topic": "Dual Mode Operations",
                    "correct": 14,
                    "total": 15,
                    "score": 0.95,
                    "days_ago": 0,
                    "timeline": [
                        (7, 0.78, 8, 10, "test"),
                        (0, 0.95, 14, 15, "viva"),
                    ],
                },
            ],
        )

        _seed_tests(
            db,
            pro_student.student_id,
            [
                {
                    "title": "Operating Systems: Synchronization & Deadlocks",
                    "subject": "Operating Systems",
                    "days_ago": 8,
                    "questions": [
                        {
                            "topic": "Deadlock Avoidance & Banker's Algorithm",
                            "question": "Which four Coffman conditions must all hold for a deadlock to occur?",
                            "answer": "Mutual exclusion, hold and wait, no preemption, circular wait",
                        },
                        {
                            "topic": "Dual Mode Operations",
                            "question": "What value of the hardware mode bit signifies kernel mode execution?",
                            "answer": "0",
                        },
                        {
                            "topic": "Counting Semaphores & Mutex Locks",
                            "question": "What distinguishes a binary semaphore from a counting semaphore?",
                            "answer": "Range restricted to 0 and 1 vs non-negative resource counts",
                        },
                        {
                            "topic": "Context Switching & PCB",
                            "question": "Which registers and metadata are preserved in the Process Control Block?",
                            "answer": "Program counter, CPU registers, scheduling state, memory pointers",
                        },
                    ],
                },
                {
                    "title": "DAA Mastery Check: Greedy & MST",
                    "subject": "DAA",
                    "days_ago": 5,
                    "questions": [
                        {
                            "topic": "Greedy Fractional Knapsack",
                            "question": "How does Fractional Knapsack sort items before greedy selection?",
                            "answer": "Descending order of profit-to-weight ratio (pi/wi)",
                        },
                        {
                            "topic": "Minimum Spanning Trees (Kruskal & Prim)",
                            "question": "Which data structure accelerates cycle checks in Kruskal's algorithm?",
                            "answer": "Disjoint Set Union (Union-Find)",
                        },
                        {
                            "topic": "Huffman Coding & Prefix Trees",
                            "question": "Why are variable-length Huffman codes uniquely decodable?",
                            "answer": "No codeword is a prefix of another codeword",
                        },
                    ],
                },
                {
                    "title": "Physics Mid-Term: Induction & Wave Optics",
                    "subject": "Physics",
                    "days_ago": 3,
                    "questions": [
                        {
                            "topic": "Electromagnetic Induction & Lenz's Law",
                            "question": "What conservation principle underlies Lenz's Law?",
                            "answer": "Conservation of energy",
                        },
                        {
                            "topic": "Wave Optics & Interference",
                            "question": "How does fringe width beta change if screen distance D doubles?",
                            "answer": "Fringe width doubles (beta = lambda * D / d)",
                        },
                        {
                            "topic": "Newton's Laws & Kinematics",
                            "question": "What is the net force on an object moving at constant velocity?",
                            "answer": "Zero",
                        },
                    ],
                },
                {
                    "title": "Mathematics: Probability & Integration",
                    "subject": "Mathematics",
                    "days_ago": 2,
                    "questions": [
                        {
                            "topic": "Bayes' Theorem & Conditional Probability",
                            "question": "Write Bayes' formula relating P(A|B) to prior P(A) and likelihood P(B|A).",
                            "answer": "P(A|B) = P(B|A) * P(A) / P(B)",
                        },
                        {
                            "topic": "Integration by Parts",
                            "question": "Which heuristic guides selecting u in Integration by Parts?",
                            "answer": "ILATE rule",
                        },
                    ],
                },
                {
                    "title": "Cumulative Weekly Sprint Assessment",
                    "subject": "Operating Systems",
                    "days_ago": 1,
                    "questions": [
                        {
                            "topic": "Dual Mode Operations",
                            "question": "What happens when a user-space program attempts a privileged I/O instruction?",
                            "answer": "Hardware raises a trap/exception to kernel mode",
                        },
                        {
                            "topic": "Greedy Fractional Knapsack",
                            "question": "What is the time complexity of Fractional Knapsack for n items?",
                            "answer": "O(n log n)",
                        },
                    ],
                },
            ],
        )

        _seed_viva_sessions(
            db,
            pro_student.student_id,
            [
                {
                    "key": "aarav_os_viva",
                    "topic": "Operating Systems",
                    "days_ago": 5,
                    "average_score": 8.4,
                    "performance_label": "Strong Conceptual Mastery",
                    "summary_feedback": (
                        "Excellent command over dual-mode privilege isolation and PCB state saving; "
                        "continue drilling Banker's safety sequence edge cases."
                    ),
                    "exchanges": [
                        {
                            "question": "Explain the transition from user mode to kernel mode during read().",
                            "answer": "The C library invokes a system call trap, flips mode bit from 1 to 0, executes the kernel handler, then restores user mode.",
                            "score": 8.8,
                            "feedback": "Crisp walkthrough of trap handling and mode bit restoration.",
                        },
                        {
                            "question": "Which deadlock condition does Banker's Algorithm target?",
                            "answer": "Deadlock avoidance dynamically verifies whether granting a request preserves a safe execution sequence.",
                            "score": 8.0,
                            "feedback": "Correct distinction between prevention and avoidance.",
                        },
                    ],
                },
                {
                    "key": "aarav_daa_viva",
                    "topic": "DAA",
                    "days_ago": 3,
                    "average_score": 7.8,
                    "performance_label": "Solid Conceptual Base",
                    "summary_feedback": (
                        "Strong grasp of greedy choice proofs for Knapsack and Huffman coding; "
                        "review cut property proof for MST."
                    ),
                    "exchanges": [
                        {
                            "question": "Why does greedy fail on 0/1 Knapsack yet succeed on Fractional Knapsack?",
                            "answer": "Divisibility lets Fractional Knapsack exploit unit value density completely without wasted knapsack space.",
                            "score": 8.2,
                            "feedback": "Clear contrast with capacity remainder trade-offs.",
                        },
                        {
                            "question": "State Kruskal's algorithm time complexity with path compression.",
                            "answer": "Sorting E edges takes O(E log E), dominating the near-constant amortized Union-Find steps.",
                            "score": 7.4,
                            "feedback": "Accurate complexity analysis.",
                        },
                    ],
                },
                {
                    "key": "aarav_physics_viva",
                    "topic": "Physics",
                    "days_ago": 2,
                    "average_score": 6.1,
                    "performance_label": "Developing Clarity",
                    "summary_feedback": (
                        "Understands wave interference well; reinforce directional sign conventions in "
                        "Faraday-Lenz electromagnetic induction problems."
                    ),
                    "exchanges": [
                        {
                            "question": "Why does an induced current oppose the magnet moving toward a coil?",
                            "answer": "By Lenz's law, mechanical work must overcome opposition so energy is conserved rather than created freely.",
                            "score": 6.1,
                            "feedback": "Right physical reasoning; connect explicitly to magnetic flux derivative sign.",
                        },
                    ],
                },
                {
                    "key": "aarav_maths_viva",
                    "topic": "Mathematics",
                    "days_ago": 1,
                    "average_score": 8.9,
                    "performance_label": "Excellent Examiner Readiness",
                    "summary_feedback": (
                        "Confident derivation of posterior probability updates and ILATE substitution steps."
                    ),
                    "exchanges": [
                        {
                            "question": "When updating a medical test probability, what role does base rate P(A) play?",
                            "answer": "P(A) sets the prior weight in Bayes' theorem, preventing base-rate fallacy when false positives occur.",
                            "score": 8.9,
                            "feedback": "Insightful conceptual answer with practical grounding.",
                        },
                    ],
                },
            ],
        )

        _seed_revisions(
            db,
            pro_student.student_id,
            max_daily_minutes=60,
            schedules_spec=[
                {
                    "subject": "Operating Systems",
                    "topic": "Deadlock Avoidance & Banker's Algorithm",
                    "struggle_score": 1.68,
                    "priority": "HIGH",
                    "estimated_minutes": 25,
                    "status": "PENDING",
                    "repetition": 0,
                    "ef": 2.32,
                    "interval_days": 1,
                    "due_offset_days": 0,
                    "last_reviewed_days_ago": 6,
                    "history": [
                        {
                            "quality": 2,
                            "ef_before": 2.5,
                            "int_before": 1,
                            "rep_before": 0,
                            "ef_after": 2.32,
                            "int_after": 1,
                            "rep_after": 0,
                            "days_ago": 6,
                        },
                    ],
                },
                {
                    "subject": "Physics",
                    "topic": "Electromagnetic Induction & Lenz's Law",
                    "struggle_score": 1.44,
                    "priority": "HIGH",
                    "estimated_minutes": 20,
                    "status": "PENDING",
                    "repetition": 1,
                    "ef": 2.36,
                    "interval_days": 1,
                    "due_offset_days": 0,
                    "last_reviewed_days_ago": 4,
                    "history": [
                        {
                            "quality": 3,
                            "ef_before": 2.5,
                            "int_before": 1,
                            "rep_before": 0,
                            "ef_after": 2.36,
                            "int_after": 1,
                            "rep_after": 1,
                            "days_ago": 4,
                        },
                    ],
                },
                {
                    "subject": "DAA",
                    "topic": "Minimum Spanning Trees (Kruskal & Prim)",
                    "struggle_score": 1.18,
                    "priority": "HIGH",
                    "estimated_minutes": 20,
                    "status": "PENDING",
                    "repetition": 1,
                    "ef": 2.4,
                    "interval_days": 6,
                    "due_offset_days": 1,
                    "last_reviewed_days_ago": 5,
                    "history": [
                        {
                            "quality": 4,
                            "ef_before": 2.4,
                            "int_before": 1,
                            "rep_before": 0,
                            "ef_after": 2.4,
                            "int_after": 6,
                            "rep_after": 1,
                            "days_ago": 5,
                        },
                    ],
                },
                {
                    "subject": "Mathematics",
                    "topic": "Bayes' Theorem & Conditional Probability",
                    "struggle_score": 0.92,
                    "priority": "MEDIUM",
                    "estimated_minutes": 15,
                    "status": "PENDING",
                    "repetition": 2,
                    "ef": 2.5,
                    "interval_days": 6,
                    "due_offset_days": 1,
                    "last_reviewed_days_ago": 3,
                    "history": [],
                },
                {
                    "subject": "Operating Systems",
                    "topic": "Counting Semaphores & Mutex Locks",
                    "struggle_score": 0.78,
                    "priority": "MEDIUM",
                    "estimated_minutes": 15,
                    "status": "PENDING",
                    "repetition": 2,
                    "ef": 2.55,
                    "interval_days": 6,
                    "due_offset_days": 2,
                    "last_reviewed_days_ago": 2,
                    "history": [],
                },
                {
                    "subject": "DAA",
                    "topic": "Huffman Coding & Prefix Trees",
                    "struggle_score": 0.45,
                    "priority": "MEDIUM",
                    "estimated_minutes": 15,
                    "status": "PENDING",
                    "repetition": 2,
                    "ef": 2.6,
                    "interval_days": 10,
                    "due_offset_days": 3,
                    "last_reviewed_days_ago": 3,
                    "history": [
                        {
                            "quality": 5,
                            "ef_before": 2.5,
                            "int_before": 6,
                            "rep_before": 2,
                            "ef_after": 2.6,
                            "int_after": 15,
                            "rep_after": 3,
                            "days_ago": 3,
                        },
                    ],
                },
                {
                    "subject": "Operating Systems",
                    "topic": "Dual Mode Operations",
                    "struggle_score": 0.08,
                    "priority": "LOW",
                    "estimated_minutes": 10,
                    "status": "COMPLETED",
                    "repetition": 4,
                    "ef": 2.7,
                    "interval_days": 14,
                    "due_offset_days": 14,
                    "last_reviewed_days_ago": 0,
                    "history": [
                        {
                            "quality": 5,
                            "ef_before": 2.6,
                            "int_before": 6,
                            "rep_before": 3,
                            "ef_after": 2.7,
                            "int_after": 14,
                            "rep_after": 4,
                            "days_ago": 0,
                        },
                    ],
                },
                {
                    "subject": "DAA",
                    "topic": "Greedy Fractional Knapsack",
                    "struggle_score": 0.14,
                    "priority": "LOW",
                    "estimated_minutes": 10,
                    "status": "COMPLETED",
                    "repetition": 3,
                    "ef": 2.65,
                    "interval_days": 12,
                    "due_offset_days": 12,
                    "last_reviewed_days_ago": 0,
                    "history": [
                        {
                            "quality": 5,
                            "ef_before": 2.55,
                            "int_before": 6,
                            "rep_before": 2,
                            "ef_after": 2.65,
                            "int_after": 12,
                            "rep_after": 3,
                            "days_ago": 0,
                        },
                    ],
                },
            ],
        )

        # 4. Secondary Free-Tier Demo Student (ideal for showcasing Pro upgrade checkout)
        free_student = _ensure_student(
            db,
            email=DEMO_FREE_EMAIL,
            full_name="Ananya Patel",
            password=DEMO_PASSWORD,
            board="CBSE",
            grade="11",
            dob=date(2009, 9, 22),
            guardian_email=DEMO_GUARDIAN_EMAIL,
            is_pro=False,
        )

        _seed_documents(
            db,
            free_student.student_id,
            [
                {
                    "filename": "Physics_Kinematics_Motion.pdf",
                    "subject": "Physics",
                    "tags": ["Physics", "Kinematics"],
                    "chunks": [
                        (
                            "Equations of uniformly accelerated motion along a straight line: "
                            "v = u + at, s = ut + 1/2 at^2, and v^2 = u^2 + 2as."
                        ),
                        (
                            "Projectile range on horizontal ground is maximized at 45 degrees "
                            "when air resistance is neglected: R = u^2 sin(2*theta) / g."
                        ),
                    ],
                },
                {
                    "filename": "Chemistry_Chemical_Bonding.pdf",
                    "subject": "Chemistry",
                    "tags": ["Chemistry", "Bonding", "VSEPR"],
                    "chunks": [
                        (
                            "VSEPR theory predicts molecular geometry by minimizing electron-pair "
                            "repulsion around the central atom: lone-pair-lone-pair repulsion "
                            "exceeds bond-pair-bond-pair repulsion."
                        ),
                    ],
                },
            ],
        )

        _seed_mastery_and_history(
            db,
            free_student.student_id,
            [
                {
                    "subject": "Chemistry",
                    "topic": "Chemical Bonding & Hybridization",
                    "correct": 2,
                    "total": 7,
                    "score": 0.28,
                    "days_ago": 8,
                    "timeline": [
                        (12, 0.16, 1, 4, "test"),
                        (8, 0.28, 2, 7, "test"),
                    ],
                },
                {
                    "subject": "Physics",
                    "topic": "Newton's Laws & Kinematics",
                    "correct": 6,
                    "total": 8,
                    "score": 0.74,
                    "days_ago": 2,
                    "timeline": [
                        (9, 0.52, 3, 5, "test"),
                        (2, 0.74, 6, 8, "test"),
                    ],
                },
            ],
        )

        _seed_tests(
            db,
            free_student.student_id,
            [
                {
                    "title": "Kinematics & Bonding Starter Check",
                    "subject": "Physics",
                    "days_ago": 2,
                    "questions": [
                        {
                            "topic": "Newton's Laws & Kinematics",
                            "question": "At what launch angle is horizontal projectile range maximum?",
                            "answer": "45 degrees",
                        },
                        {
                            "topic": "Chemical Bonding & Hybridization",
                            "question": "Which geometry corresponds to sp3 hybridization with no lone pairs?",
                            "answer": "Tetrahedral",
                        },
                    ],
                },
            ],
        )

        _seed_viva_sessions(
            db,
            free_student.student_id,
            [
                {
                    "key": "ananya_physics_viva",
                    "topic": "Physics",
                    "days_ago": 2,
                    "average_score": 7.5,
                    "performance_label": "Solid Conceptual Base",
                    "summary_feedback": "Accurate explanation of kinematics graphs and free-fall acceleration.",
                    "exchanges": [
                        {
                            "question": "What does the slope of a velocity-time graph represent?",
                            "answer": "Instantaneous acceleration of the body.",
                            "score": 7.5,
                            "feedback": "Concise and accurate.",
                        },
                    ],
                },
            ],
        )

        _seed_revisions(
            db,
            free_student.student_id,
            max_daily_minutes=45,
            schedules_spec=[
                {
                    "subject": "Chemistry",
                    "topic": "Chemical Bonding & Hybridization",
                    "struggle_score": 1.15,
                    "priority": "HIGH",
                    "estimated_minutes": 20,
                    "status": "PENDING",
                    "repetition": 0,
                    "ef": 2.5,
                    "interval_days": 1,
                    "due_offset_days": 0,
                    "last_reviewed_days_ago": None,
                    "history": [],
                },
                {
                    "subject": "Physics",
                    "topic": "Newton's Laws & Kinematics",
                    "struggle_score": 0.35,
                    "priority": "LOW",
                    "estimated_minutes": 15,
                    "status": "PENDING",
                    "repetition": 1,
                    "ef": 2.5,
                    "interval_days": 6,
                    "due_offset_days": 3,
                    "last_reviewed_days_ago": 3,
                    "history": [
                        {
                            "quality": 4,
                            "ef_before": 2.5,
                            "int_before": 1,
                            "rep_before": 0,
                            "ef_after": 2.5,
                            "int_after": 6,
                            "rep_after": 1,
                            "days_ago": 3,
                        },
                    ],
                },
            ],
        )

        # 5. Enrich primary account if present
        primary_sid = _enrich_primary_user(db)

        db.commit()

        touched_ids = [pro_student.student_id, free_student.student_id]
        if primary_sid:
            touched_ids.append(primary_sid)
        _clear_struggle_cache(touched_ids)

        summary = {
            "pro_demo_student": {
                "email": DEMO_PRO_EMAIL,
                "password": DEMO_PASSWORD,
                "student_id": str(pro_student.student_id),
                "is_pro": True,
            },
            "free_demo_student": {
                "email": DEMO_FREE_EMAIL,
                "password": DEMO_PASSWORD,
                "student_id": str(free_student.student_id),
                "is_pro": False,
            },
            "guardian_demo": {
                "email": DEMO_GUARDIAN_EMAIL,
                "password": DEMO_PASSWORD,
            },
            "primary_account_enriched": PRIMARY_USER_EMAIL if primary_sid else None,
        }
        return summary
    finally:
        db.close()


if __name__ == "__main__":
    result = seed_all()
    print("Seeded presentation & submission demo data:")
    for key, val in result.items():
        print(f"  - {key}: {val}")
