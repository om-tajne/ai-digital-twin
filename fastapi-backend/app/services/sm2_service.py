"""
SM-2 spaced repetition algorithm (SuperMemo-2).
"""

from dataclasses import dataclass
from datetime import date, timedelta

INITIAL_EASINESS_FACTOR = 2.5
MIN_EASINESS_FACTOR = 1.3

# Quality scale (0-5): < 3 resets the repetition streak.
QUALITY_PASS_THRESHOLD = 3
MIN_QUALITY = 0
MAX_QUALITY = 5


@dataclass
class SM2State:
    """The scheduling state for one (student, topic) pair.

    This is the shape that gets persisted to Postgres — see
    RevisionSchedule in models.py. Keeping it as a dataclass here
    (rather than importing the SQLAlchemy model) is what keeps this
    file dependency-free.
    """
    repetition_number: int = 0            # how many *consecutive* successful reviews
    easiness_factor: float = INITIAL_EASINESS_FACTOR
    interval_days: int = 0                # days until next review, from last review
    next_review_date: date = None         # computed field, convenience only


@dataclass
class SM2Result:
    """What you get back after scoring one review."""
    new_state: SM2State
    was_success: bool                     # quality >= QUALITY_PASS_THRESHOLD


def _validate_quality(quality: int) -> None:
    if not isinstance(quality, int):
        raise TypeError(f"quality must be an int, got {type(quality).__name__}")
    if not (MIN_QUALITY <= quality <= MAX_QUALITY):
        raise ValueError(
            f"quality must be between {MIN_QUALITY} and {MAX_QUALITY}, got {quality}"
        )


def calculate_easiness_factor(previous_ef: float, quality: int) -> float:
    """
    Update SM-2 easiness factor:

        EF' = max(1.3, EF + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)))
    """
    _validate_quality(quality)
    ef = previous_ef + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02))
    return max(ef, MIN_EASINESS_FACTOR)


def calculate_interval(repetition_number: int, previous_interval: int, easiness_factor: float) -> int:
    """
    Core SM-2 interval formula, applied AFTER repetition_number has already
    been incremented for a successful review:

        n=1 -> interval = 1 day
        n=2 -> interval = 6 days
        n>2 -> interval = round(previous_interval * EF)

    previous_interval is the interval that was used to schedule the review
    that was *just* completed (0 for a topic's very first review).
    """
    if repetition_number <= 0:
        raise ValueError("repetition_number must be >= 1 when calculating an interval")

    if repetition_number == 1:
        return 1
    elif repetition_number == 2:
        return 6
    else:
        return round(previous_interval * easiness_factor)


def calculate_next_review_date(interval_days: int, from_date: date = None) -> date:
    """Next review date = today (or a given reference date) + interval_days."""
    reference = from_date or date.today()
    return reference + timedelta(days=interval_days)


def review(state: SM2State, quality: int, review_date: date = None) -> SM2Result:
    """
    Score one review and return the updated SM-2 scheduling state.
    Resets streak to 0 (interval=1d) when quality < QUALITY_PASS_THRESHOLD.
    """
    _validate_quality(quality)
    review_date = review_date or date.today()

    new_ef = calculate_easiness_factor(state.easiness_factor, quality)
    was_success = quality >= QUALITY_PASS_THRESHOLD

    if not was_success:
        new_repetition = 0
        new_interval = 1
    else:
        new_repetition = state.repetition_number + 1
        new_interval = calculate_interval(new_repetition, state.interval_days, new_ef)

    new_state = SM2State(
        repetition_number=new_repetition,
        easiness_factor=new_ef,
        interval_days=new_interval,
        next_review_date=calculate_next_review_date(new_interval, review_date),
    )

    return SM2Result(new_state=new_state, was_success=was_success)


def derive_quality_from_attempt(is_correct: bool, hints_used: int = 0, time_ms: int = None,
                                 expected_time_ms: int = None) -> int:
    """
    Map quiz attempt performance to a 0-5 SM-2 quality score:
        wrong                           -> 1
        correct with hints              -> 3
        correct slower than expected    -> 4
        correct within expected time    -> 5
    """
    if not is_correct:
        return 1
    if hints_used > 0:
        return 3
    if expected_time_ms and time_ms and time_ms > expected_time_ms:
        return 4
    return 5