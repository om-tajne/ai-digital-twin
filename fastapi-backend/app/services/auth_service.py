import os
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional

import jwt
from fastapi import Depends, Header, HTTPException
from sqlalchemy.orm import Session

from database.models import Student
from database.session import get_db

JWT_SECRET = (
    os.getenv("JWT_SECRET")
    or os.getenv("GUARDIAN_JWT_SECRET")
    or "change_this_to_a_long_random_string"
)
JWT_ALGORITHM = "HS256"
JWT_EXPIRY_HOURS = int(os.getenv("JWT_EXPIRY_HOURS", "24"))


def create_student_token(student_id, email: str) -> str:
    """Issue a signed HS256 session JWT for an authenticated student."""
    sid = str(student_id)
    now = datetime.now(timezone.utc)
    payload = {
        "sub": sid,
        "student_id": sid,
        "email": email,
        "scope": "student",
        "iat": now,
        "exp": now + timedelta(hours=JWT_EXPIRY_HOURS),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)


def decode_student_token(token: str) -> dict:
    """Decode and validate a student JWT. Raises jwt errors on failure."""
    payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
    if payload.get("scope") != "student":
        raise jwt.InvalidTokenError("Token is not a student session token")
    if not payload.get("student_id"):
        raise jwt.InvalidTokenError("Token missing student_id")
    return payload


def get_current_student(
    authorization: Optional[str] = Header(None),
    db: Session = Depends(get_db),
) -> Student:
    """FastAPI dependency enforcing Bearer JWT auth for student routes."""
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing authentication token")

    token = authorization.split(" ", 1)[1].strip()
    if not token:
        raise HTTPException(status_code=401, detail="Missing authentication token")

    try:
        payload = decode_student_token(token)
        student_uuid = uuid.UUID(str(payload["student_id"]))
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Session expired. Please log in again.")
    except (jwt.InvalidTokenError, ValueError):
        raise HTTPException(status_code=401, detail="Invalid authentication token")

    student = (
        db.query(Student)
        .filter(Student.student_id == student_uuid)
        .first()
    )
    if not student:
        raise HTTPException(status_code=401, detail="Student account not found")

    return student


def assert_student_access(
    db: Session,
    current_student: Student,
    student_id: str,
) -> uuid.UUID:
    """
    Validate student_id format (400), existence (404), and ownership (403).
    """
    try:
        target_uuid = uuid.UUID(str(student_id))
    except (ValueError, AttributeError):
        raise HTTPException(status_code=400, detail="Invalid student_id")

    exists = (
        db.query(Student.student_id)
        .filter(Student.student_id == target_uuid)
        .first()
    )
    if not exists:
        raise HTTPException(status_code=404, detail="Student not found")

    if str(current_student.student_id) != str(target_uuid):
        raise HTTPException(
            status_code=403,
            detail="Forbidden: you can only access your own student data",
        )

    return target_uuid
