from datetime import date, datetime, timedelta, timezone

from sqlalchemy import func
from sqlalchemy.orm import Session

from database.models import (
    RevisionHistory,
    RevisionSchedule,
    StudentRevisionSettings,
    StudentMastery,
    StudentMasteryHistory,
)

from app.services.sm2_service import SM2State, review as sm2_review
from app.services.struggle_service import (
    MASTERY_EXCLUDE_THRESHOLD,
    get_top_struggles,
)


# ============================================================
# SM-2 SPACED REPETITION ALGORITHM (delegates to sm2_service)
# ============================================================

def calculate_sm2(
    repetition: int,
    ease_factor: float,
    interval_days: int,
    quality: int,
):
    """Execute SM-2 calculation via the shared sm2_service engine."""
    quality_clamped = max(0, min(5, int(quality)))
    result = sm2_review(
        SM2State(
            repetition_number=repetition,
            easiness_factor=ease_factor,
            interval_days=interval_days,
        ),
        quality=quality_clamped,
    )
    ns = result.new_state
    return ns.repetition_number, round(ns.easiness_factor, 3), max(1, ns.interval_days)


# ============================================================
# PRIORITY & STUDY TIME
# ============================================================

def determine_priority(
    struggle_score: float,
    is_overdue: bool = False,
) -> str:
    """
    Assign priority level to a revision topic.
    """

    if struggle_score >= 0.75 or is_overdue:
        return "HIGH"

    elif struggle_score >= 0.45:
        return "MEDIUM"

    else:
        return "LOW"


def estimate_study_minutes(
    struggle_score: float,
    syllabus_weight: float = 1.0,
) -> int:
    """
    Estimate study duration in minutes.

    Range:
        Minimum = 10 minutes
        Maximum = 30 minutes
        Default = 15 minutes
    """

    base_mins = 15

    adjusted = (
        base_mins
        * (1.0 + (struggle_score * 0.5))
        * syllabus_weight
    )

    return min(
        30,
        max(10, int(round(adjusted))),
    )


# ============================================================
# REVISION SETTINGS
# ============================================================

def get_or_create_settings(
    db: Session,
    student_id: str,
) -> StudentRevisionSettings:
    """
    Get student's revision settings.

    If settings do not exist, create default settings.
    """

    settings = (
        db.query(StudentRevisionSettings)
        .filter(
            StudentRevisionSettings.student_id == student_id
        )
        .first()
    )

    if not settings:
        settings = StudentRevisionSettings(
            student_id=student_id,
            max_daily_minutes=60,
        )

        db.add(settings)
        db.commit()
        db.refresh(settings)

    return settings


# ============================================================
# SYNC STRUGGLES TO REVISION SCHEDULE
# ============================================================

def _normalize_topic_key(subject: str, topic: str) -> tuple[str, str]:
    subj = " ".join(str(subject or "").split()) or "General"
    top = " ".join(str(topic or "").split())
    return (subj.lower(), top.lower())


def _is_active_struggle_record(record) -> bool:
    if bool(getattr(record, "is_archived", False)):
        return False
    score = max(0.0, min(1.0, float(getattr(record, "mastery_score", 0.0) or 0.0)))
    if score >= MASTERY_EXCLUDE_THRESHOLD:
        return False
    total_q = int(getattr(record, "total_questions", 0) or 0)
    correct_q = int(getattr(record, "correct_answers", 0) or 0)
    if total_q > 0 and correct_q >= total_q:
        return False
    return True


def _complete_mastered_schedule_row(
    row: RevisionSchedule,
    mastery_score: float,
    today: date,
) -> bool:
    """Clear a pending or still-hard Study Planner card once its topic is mastered."""
    score = max(0.0, min(1.0, float(mastery_score or 0.0)))
    new_struggle = round(max(0.0, 1.0 - score), 4)
    was_pending = getattr(row, "status", None) != "COMPLETED"
    was_still_hard = (
        getattr(row, "status", None) == "COMPLETED"
        and int(getattr(row, "repetition_number", 0) or 0) == 0
        and getattr(row, "last_reviewed_at", None) is not None
    )
    if not was_pending and not was_still_hard:
        return False

    row.status = "COMPLETED"
    row.struggle_score = new_struggle
    if row.next_review_date and row.next_review_date > today:
        row.next_review_date = today
    if was_still_hard:
        row.last_reviewed_at = None
        row.repetition_number = 1
    return True


def complete_mastered_revision_tasks(
    db: Session,
    student_id,
    subject: str,
    topic: str,
    mastery_score: float,
) -> int:
    """Mark any pending/retry Study Planner cards for a newly mastered topic as COMPLETED."""
    if float(mastery_score or 0.0) < MASTERY_EXCLUDE_THRESHOLD:
        return 0

    target_key = _normalize_topic_key(subject, topic)
    if not target_key[1]:
        return 0

    today = date.today()
    rows = (
        db.query(RevisionSchedule)
        .filter(RevisionSchedule.student_id == student_id)
        .all()
        or []
    )
    updated = 0
    for row in rows:
        if (
            _normalize_topic_key(
                getattr(row, "subject", "General"),
                getattr(row, "topic", ""),
            )
            != target_key
        ):
            continue
        if _complete_mastered_schedule_row(row, mastery_score, today):
            updated += 1
    return updated


def _select_subject_balanced_struggles(struggles: list, max_total: int = 20) -> list:
    """Pick top struggles round-robin across subjects so one subject doesn't starve others."""
    if not struggles:
        return []
    buckets = {}
    for item in struggles:
        subj = " ".join(str(item.get("subject") or "General").split()).lower() or "general"
        buckets.setdefault(subj, []).append(item)
    for items in buckets.values():
        items.sort(key=lambda it: float(it.get("struggle_score", 0.0)), reverse=True)

    ordered_subjects = sorted(
        buckets.keys(),
        key=lambda k: float(buckets[k][0].get("struggle_score", 0.0)),
        reverse=True,
    )

    selected = []
    idx = 0
    while len(selected) < max_total:
        added_in_round = False
        for subj in ordered_subjects:
            items = buckets[subj]
            if idx < len(items):
                selected.append(items[idx])
                added_in_round = True
                if len(selected) >= max_total:
                    break
        if not added_in_round:
            break
        idx += 1
    return selected


def sync_struggles_to_revision_schedule(
    db: Session,
    student_id: str,
):
    """
    Fetch weak/struggling topics from the Struggle Predictor
    and synchronize them with RevisionSchedule across active subjects.
    """

    today = date.today()

    # --------------------------------------------------------
    # Get struggling topics (balanced across active subjects)
    # --------------------------------------------------------

    struggles = _select_subject_balanced_struggles(
        get_top_struggles(
            db,
            student_id,
            top_n=60,
        ),
        max_total=20,
    )

    mastery_records = (
        db.query(StudentMastery)
        .filter(
            StudentMastery.student_id == student_id
        )
        .all()
        or []
    )

    # --------------------------------------------------------
    # Fallback to active non-archived, unmastered StudentMastery
    # --------------------------------------------------------

    if not struggles:

        raw_fallback = []
        for record in mastery_records:
            if not _is_active_struggle_record(record):
                continue
            raw_fallback.append(
                {
                    "topic": record.topic,
                    "subject": record.subject,
                    "struggle_score": round(
                        1.0 - float(record.mastery_score or 0.0),
                        4,
                    ),
                    "syllabus_weight": 1.0,
                }
            )
        struggles = _select_subject_balanced_struggles(raw_fallback, max_total=20)

    # --------------------------------------------------------
    # Normalise + de-duplicate struggles
    # --------------------------------------------------------
    # The same topic can appear several times (different casing, stray
    # spaces, blank vs "General" subject). The table is unique on
    # (student, subject, topic), so merge duplicates first and keep the
    # worst (highest) struggle score.

    def _clean(value, default=""):
        return " ".join(str(value or "").split()) or default

    def _key(subject_name, topic_name):
        return (subject_name.lower(), topic_name.lower())

    unique_items = {}

    for item in struggles:
        topic_name = _clean(item.get("topic"))
        subject_name = _clean(item.get("subject"), "General")

        if not topic_name:
            continue

        key = _key(subject_name, topic_name)
        score = float(item.get("struggle_score", 0.5))

        if key not in unique_items or score > unique_items[key]["struggle_score"]:
            unique_items[key] = {
                "topic": topic_name,
                "subject": subject_name,
                "struggle_score": score,
                "syllabus_weight": float(item.get("syllabus_weight", 1.0)),
            }

    # --------------------------------------------------------
    # Existing schedules, indexed by the same normalised key
    # --------------------------------------------------------

    existing_by_key = {}

    for row in (
        db.query(RevisionSchedule)
        .filter(RevisionSchedule.student_id == student_id)
        .order_by(RevisionSchedule.created_at.asc())
        .all()
    ):
        existing_by_key.setdefault(
            _key(_clean(row.subject, "General"), _clean(row.topic)),
            row,
        )

    # --------------------------------------------------------
    # Create/update revision schedules
    # --------------------------------------------------------

    for key, item in unique_items.items():

        topic_name = item["topic"]
        subject_name = item["subject"]
        struggle_score = item["struggle_score"]
        syllabus_weight = item["syllabus_weight"]

        existing = existing_by_key.get(key)

        estimated_mins = estimate_study_minutes(
            struggle_score,
            syllabus_weight,
        )

        # ----------------------------------------------------
        # Create new schedule
        # ----------------------------------------------------

        if not existing:

            priority = determine_priority(
                struggle_score,
                is_overdue=True,
            )

            new_schedule = RevisionSchedule(
                student_id=student_id,
                subject=subject_name,
                topic=topic_name,
                struggle_score=struggle_score,
                priority=priority,
                repetition_number=0,
                easiness_factor=2.5,
                interval_days=1,
                estimated_minutes=estimated_mins,
                next_review_date=today,
                status="PENDING",
            )

            db.add(new_schedule)
            existing_by_key[key] = new_schedule

        # ----------------------------------------------------
        # Update existing schedule
        # ----------------------------------------------------

        else:

            existing.struggle_score = struggle_score
            existing.estimated_minutes = estimated_mins

            is_overdue = (
                existing.next_review_date <= today
                and existing.status == "PENDING"
            )

            existing.priority = determine_priority(
                struggle_score,
                is_overdue,
            )

            # A task that is due (including a COMPLETED one whose
            # spaced-repetition interval has elapsed) goes back to PENDING.
            # Without this, a reviewed topic never came back for revision.
            if existing.next_review_date <= today:
                existing.status = "PENDING"

    # Auto-complete any already-pending or still-hard cards whose topic has since crossed
    # mastery threshold (>= 0.85) or been archived so Study Planner clears with Top Struggles.
    mastery_by_key = {}
    for rec in mastery_records:
        m_key = _normalize_topic_key(
            getattr(rec, "subject", "General"),
            getattr(rec, "topic", ""),
        )
        if m_key[1] and m_key not in mastery_by_key:
            mastery_by_key[m_key] = rec

    for key, row in existing_by_key.items():
        if key in unique_items:
            continue
        mastery_rec = mastery_by_key.get(key)
        if not mastery_rec:
            continue
        m_score = float(getattr(mastery_rec, "mastery_score", 0.0) or 0.0)
        if bool(getattr(mastery_rec, "is_archived", False)) or m_score >= MASTERY_EXCLUDE_THRESHOLD:
            _complete_mastered_schedule_row(row, m_score, today)

    db.commit()


# ============================================================
# WORKLOAD BALANCING
# ============================================================

def _reviewed_local_date(last_reviewed_at):
    """Return local calendar date for a naive-UTC or tz-aware review timestamp."""
    if not last_reviewed_at:
        return None
    if last_reviewed_at.tzinfo is None:
        last_reviewed_at = last_reviewed_at.replace(tzinfo=timezone.utc)
    return last_reviewed_at.astimezone().date()


def _earliest_eligible_date(task, today: date) -> date:
    """Earliest calendar date a PENDING task can be placed onto.

    Tasks that have never been reviewed (or whose SM-2 interval has already
    elapsed relative to last review or stored due date) pull back to `today`
    when capacity increases instead of staying pinned to an overflow date.
    """
    reviewed_date = _reviewed_local_date(getattr(task, "last_reviewed_at", None))
    if reviewed_date is None:
        return today
    interval_days = max(1, int(getattr(task, "interval_days", 1) or 1))
    sm2_due = reviewed_date + timedelta(days=interval_days)
    stored_due = getattr(task, "next_review_date", None) or sm2_due
    return max(today, min(stored_due, sm2_due))


def balance_workload(
    db: Session,
    student_id: str,
):
    """
    Ensure total estimated study time per day does not
    exceed student's maximum daily study time.

    Lower-priority tasks are moved to future days when
    necessary, and previously overflowed PENDING tasks are
    pulled back when daily capacity increases.
    """

    settings = get_or_create_settings(
        db,
        student_id,
    )

    max_daily_mins = settings.max_daily_minutes
    today = date.today()

    # --------------------------------------------------------
    # Get pending tasks
    # --------------------------------------------------------

    pending_tasks = (
        db.query(RevisionSchedule)
        .filter(
            RevisionSchedule.student_id == student_id,
            RevisionSchedule.status == "PENDING",
        )
        .order_by(
            RevisionSchedule.next_review_date.asc(),
            RevisionSchedule.struggle_score.desc(),
        )
        .all()
    )

    if not pending_tasks:
        return

    # --------------------------------------------------------
    # Track workload for each date
    # --------------------------------------------------------

    daily_workload = {}

    completed_tasks = (
        db.query(RevisionSchedule)
        .filter(
            RevisionSchedule.student_id == student_id,
            RevisionSchedule.status == "COMPLETED",
        )
        .all()
    )
    completed_today_mins = sum(
        max(0, int(getattr(t, "estimated_minutes", 0) or 0))
        for t in completed_tasks
        if _reviewed_local_date(getattr(t, "last_reviewed_at", None)) == today
    )
    if completed_today_mins:
        daily_workload[today] = completed_today_mins

    # Group tasks by earliest eligible date and round-robin across subjects so
    # daily capacity is shared fairly instead of crowding Today with one subject.
    by_due_date = {}
    for task in pending_tasks:
        curr_date = _earliest_eligible_date(task, today)
        by_due_date.setdefault(curr_date, []).append(task)

    ordered_pending = []
    for curr_date in sorted(by_due_date.keys()):
        day_group = sorted(
            by_due_date[curr_date],
            key=lambda t: float(getattr(t, "struggle_score", 0.0) or 0.0),
            reverse=True,
        )
        subj_buckets = {}
        for t in day_group:
            skey = " ".join(str(getattr(t, "subject", None) or "General").split()).lower() or "general"
            subj_buckets.setdefault(skey, []).append(t)
        subj_order = sorted(
            subj_buckets.keys(),
            key=lambda sk: float(getattr(subj_buckets[sk][0], "struggle_score", 0.0) or 0.0),
            reverse=True,
        )
        i = 0
        while True:
            pushed = False
            for sk in subj_order:
                if i < len(subj_buckets[sk]):
                    ordered_pending.append(subj_buckets[sk][i])
                    pushed = True
            if not pushed:
                break
            i += 1

    for task in ordered_pending:

        curr_date = _earliest_eligible_date(task, today)

        target_date = curr_date

        # ----------------------------------------------------
        # Find a date where task fits
        # ----------------------------------------------------

        while True:

            current_mins = daily_workload.get(
                target_date,
                0,
            )

            if (
                current_mins + task.estimated_minutes
                <= max_daily_mins
                or target_date > curr_date + timedelta(days=14)
            ):

                daily_workload[target_date] = (
                    current_mins
                    + task.estimated_minutes
                )

                task.next_review_date = target_date

                break

            target_date += timedelta(days=1)

    db.commit()


# ============================================================
# GET REVISION PLAN
# ============================================================

def get_revision_plan(
    db: Session,
    student_id: str,
):
    """
    Sync struggles, balance workload,
    and return the complete revision plan.
    """

    # First sync struggles
    sync_struggles_to_revision_schedule(
        db,
        student_id,
    )

    # Then balance workload
    balance_workload(
        db,
        student_id,
    )

    settings = get_or_create_settings(
        db,
        student_id,
    )

    today = date.today()

    # --------------------------------------------------------
    # Get all tasks
    # --------------------------------------------------------

    tasks = (
        db.query(RevisionSchedule)
        .filter(
            RevisionSchedule.student_id == student_id
        )
        .order_by(
            RevisionSchedule.next_review_date.asc(),
            RevisionSchedule.struggle_score.desc(),
        )
        .all()
    )

    # --------------------------------------------------------
    # Separate tasks
    # --------------------------------------------------------

    today_tasks = [
        task
        for task in tasks
        if (
            task.next_review_date == today
            and task.status == "PENDING"
        )
    ]

    def _reviewed_today(task):
        # last_reviewed_at is stored as naive UTC; compare in local time
        if not task.last_reviewed_at:
            return False
        reviewed = task.last_reviewed_at
        if reviewed.tzinfo is None:
            reviewed = reviewed.replace(tzinfo=timezone.utc)
        return reviewed.astimezone().date() == today

    # A reviewed task is rescheduled into the future right away, so
    # "completed today" must be judged by when it was reviewed.
    completed_today = [
        task
        for task in tasks
        if task.status == "COMPLETED" and _reviewed_today(task)
    ]

    upcoming_tasks = [
        task
        for task in tasks
        if task.next_review_date > today
    ]

    today_minutes = sum(
        task.estimated_minutes
        for task in today_tasks
    )

    # --------------------------------------------------------
    # Format task
    # --------------------------------------------------------

    def format_task(task):

        return {
            "schedule_id": str(task.id),
            "student_id": str(task.student_id),
            "subject": task.subject,
            "topic": task.topic,
            "struggle_score": task.struggle_score,
            "priority": task.priority,
            "repetition": task.repetition_number,
            "ease_factor": task.easiness_factor,
            "interval_days": task.interval_days,
            "estimated_minutes": task.estimated_minutes,
            "scheduled_date": task.next_review_date.isoformat(),
            "status": task.status,
            "completed_today": (
                task.status == "COMPLETED"
                and _reviewed_today(task)
            ),
            "last_reviewed_at": (
                task.last_reviewed_at.isoformat()
                if task.last_reviewed_at
                else None
            ),
        }

    # --------------------------------------------------------
    # Return revision plan
    # --------------------------------------------------------

    return {
        "student_id": student_id,
        "max_daily_minutes": settings.max_daily_minutes,
        "today_minutes": today_minutes,
        "today_count": len(today_tasks),
        "completed_today_count": len(completed_today),

        "today_tasks": [
            format_task(task)
            for task in today_tasks
        ],

        "completed_today": [
            format_task(task)
            for task in completed_today
        ],

        "upcoming_tasks": [
            format_task(task)
            for task in upcoming_tasks
        ],

        "all_tasks": [
            format_task(task)
            for task in tasks
        ],
    }


# ============================================================
# RECORD TOPIC REVIEW
# ============================================================

def record_topic_review(
    db: Session,
    student_id: str,
    schedule_id: str,
    quality_score: int,
):
    """
    Execute SM-2 review for a revision task.

    Steps:
    1. Calculate new SM-2 values.
    2. Update repetition.
    3. Update ease factor.
    4. Update interval.
    5. Schedule next review.
    6. Mark current review as completed.
    7. Update StudentMastery.
    8. Clear struggle cache.
    """

    # --------------------------------------------------------
    # Find revision schedule
    # --------------------------------------------------------

    schedule = (
        db.query(RevisionSchedule)
        .filter(
            RevisionSchedule.id == schedule_id,
            RevisionSchedule.student_id == student_id,
        )
        .first()
    )

    if not schedule:
        raise ValueError(
            "Revision task not found."
        )

    # --------------------------------------------------------
    # Calculate SM-2 + record RevisionHistory audit row
    # --------------------------------------------------------

    ef_before = float(schedule.easiness_factor)
    interval_before = int(schedule.interval_days)
    rep_before = int(schedule.repetition_number)

    new_rep, new_ef, new_interval = calculate_sm2(
        repetition=rep_before,
        ease_factor=ef_before,
        interval_days=interval_before,
        quality=quality_score,
    )

    now_time = datetime.now(timezone.utc)
    today = date.today()

    history_entry = RevisionHistory(
        schedule_id=schedule.id,
        quality=max(0, min(5, int(quality_score))),
        was_success=int(quality_score) >= 3,
        easiness_factor_before=ef_before,
        interval_days_before=interval_before,
        repetition_number_before=rep_before,
        easiness_factor_after=new_ef,
        interval_days_after=new_interval,
        repetition_number_after=new_rep,
    )
    db.add(history_entry)

    # --------------------------------------------------------
    # Update schedule
    # --------------------------------------------------------

    schedule.repetition_number = new_rep
    schedule.easiness_factor = new_ef
    schedule.interval_days = new_interval
    schedule.last_reviewed_at = now_time

    # IMPORTANT:
    # Use new_interval, not undefined interval_days
    schedule.next_review_date = (
        today + timedelta(days=new_interval)
    )

    schedule.status = "COMPLETED"

    # --------------------------------------------------------
    # Update StudentMastery
    # --------------------------------------------------------

    subj_clean = " ".join(str(schedule.subject or "").split()).lower()
    topic_clean = " ".join(str(schedule.topic or "").split()).lower()

    mastery = None
    if subj_clean:
        mastery = (
            db.query(StudentMastery)
            .filter(
                StudentMastery.student_id == student_id,
                func.lower(func.trim(StudentMastery.subject)) == subj_clean,
                func.lower(func.trim(StudentMastery.topic)) == topic_clean,
            )
            .first()
        )

    if mastery is None:
        mastery = (
            db.query(StudentMastery)
            .filter(
                StudentMastery.student_id == student_id,
                func.lower(func.trim(StudentMastery.topic)) == topic_clean,
            )
            .first()
        )

    if mastery:

        questions_added = 5

        if quality_score >= 3:
            correct_added = 5
        else:
            correct_added = max(
                1,
                quality_score,
            )

        mastery.total_questions = (
            mastery.total_questions or 0
        ) + questions_added

        mastery.correct_answers = (
            mastery.correct_answers or 0
        ) + correct_added

        mastery.mastery_score = round(
            mastery.correct_answers
            / mastery.total_questions,
            4,
        )

        # ----------------------------------------------------
        # Save mastery history
        # ----------------------------------------------------

        history = StudentMasteryHistory(
            student_id=student_id,
            mastery_id=mastery.mastery_id,
            subject=mastery.subject,
            topic=mastery.topic,
            mastery_score=mastery.mastery_score,
            source_type="revision_sm2",
            source_id=str(schedule_id),
        )

        db.add(history)

    # --------------------------------------------------------
    # Clear struggle cache
    # --------------------------------------------------------

    try:

        from app.services.mastery_service import redis_client

        redis_client.delete(
            f"struggles:{student_id}"
        )

    except Exception:
        pass

    # --------------------------------------------------------
    # Save changes
    # --------------------------------------------------------

    db.commit()
    db.refresh(schedule)

    return schedule


# ============================================================
# UPDATE REVISION SETTINGS
# ============================================================

def update_revision_settings(
    db: Session,
    student_id: str,
    max_daily_minutes: int,
):
    """
    Update student's daily workload capacity
    and rebalance the revision plan.
    """

    settings = get_or_create_settings(
        db,
        student_id,
    )

    # Keep allowed range between 15 and 240 minutes
    settings.max_daily_minutes = max(
        15,
        min(240, int(max_daily_minutes)),
    )

    db.commit()
    db.refresh(settings)

    # Rebalance existing tasks
    balance_workload(
        db,
        student_id,
    )

    return settings
