
import argparse
import json
import math
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, "/app/fastapi-backend")

from sqlalchemy import text
from database.models import KnowledgeChunk
from database.session import SessionLocal, engine
from app.services.embedding_service import (
    get_embedding_service,
    TARGET_VECTOR_DIM,
)

BATCH_SIZE = 20
EXPECTED_MODEL = "gemini-embedding-2"
STAGING_FILE = Path("/tmp/gemini_reembedding_stage.jsonl")
TEMP_FILE = Path("/tmp/gemini_reembedding_stage.tmp")


def validate_vector(vector):
    if len(vector) != TARGET_VECTOR_DIM:
        raise ValueError(f"Expected 1536 dimensions, got {len(vector)}")

    if not all(math.isfinite(float(x)) for x in vector):
        raise ValueError("Invalid vector values")


def load_progress():
    progress = {}

    if not STAGING_FILE.exists():
        return progress

    with STAGING_FILE.open("r", encoding="utf-8") as file:
        metadata = json.loads(next(file))["_meta"]

        if metadata["model"] != EXPECTED_MODEL:
            raise RuntimeError("Staging model mismatch.")

        if metadata["dimension"] != TARGET_VECTOR_DIM:
            raise RuntimeError("Staging dimension mismatch.")

        for line in file:
            record = json.loads(line)
            validate_vector(record["embedding"])
            progress[record["chunk_id"]] = record["embedding"]

    print(f"Resuming: {len(progress)} vectors already staged.")
    return progress


def save_progress(progress, total):
    with TEMP_FILE.open("w", encoding="utf-8") as file:
        file.write(json.dumps({
            "_meta": {
                "count": total,
                "model": EXPECTED_MODEL,
                "dimension": TARGET_VECTOR_DIM
            }
        }) + "\n")

        for chunk_id, vector in progress.items():
            file.write(json.dumps({
                "chunk_id": chunk_id,
                "embedding": vector
            }, allow_nan=False) + "\n")

        file.flush()
        os.fsync(file.fileno())

    os.replace(TEMP_FILE, STAGING_FILE)


def generate_stage(limit=None):
    service = get_embedding_service()

    if service.provider != "gemini" or service.model_name != EXPECTED_MODEL:
        raise RuntimeError("Expected actual Gemini embedding service.")

    db = SessionLocal()

    try:
        query = db.query(
            KnowledgeChunk.chunk_id,
            KnowledgeChunk.text_content
        ).order_by(KnowledgeChunk.chunk_id)

        total = query.count()

        if limit:
            total = min(total, limit)
            query = query.limit(limit)

        rows = query.all()

        if len(rows) != total:
            raise RuntimeError("Chunk count mismatch.")

        progress = load_progress()

        if len(progress) > total:
            raise RuntimeError("Staging contains unexpected extra chunks.")

        for start in range(0, total, BATCH_SIZE):
            batch = [
                row for row in rows[start:start + BATCH_SIZE]
                if str(row.chunk_id) not in progress
            ]

            if not batch:
                continue

            texts = [row.text_content for row in batch]

            if any(not value or not value.strip() for value in texts):
                raise ValueError("Empty chunk text found.")

            attempt = 0

            while True:
                try:
                    vectors = service.generate_embeddings_batch(texts)

                    if len(vectors) != len(batch):
                        raise RuntimeError("Batch count mismatch.")

                    for row, vector in zip(batch, vectors):
                        validate_vector(vector)
                        progress[str(row.chunk_id)] = vector

                    save_progress(progress, total)
                    print(
                        f"Gemini staged: {len(progress)}/{total}",
                        flush=True
                    )
                    break

                except Exception as error:
                    message = str(error)

                    if "429" not in message and "RESOURCE_EXHAUSTED" not in message:
                        raise

                    attempt += 1
                    wait = min(65 * attempt, 300)

                    print(
                        f"Quota limit reached. Waiting {wait}s "
                        f"(retry {attempt}/5)...",
                        flush=True
                    )

                    if attempt >= 5:
                        raise RuntimeError(
                            "Gemini quota retries exhausted. "
                            "Progress is saved; rerun to resume."
                        ) from error

                    time.sleep(wait)

            # Keep requests comfortably below free-tier RPM.
            time.sleep(1)

        if len(progress) != total:
            raise RuntimeError(
                f"Staging incomplete: {len(progress)}/{total}"
            )

        print("\nSTAGING SUCCESSFUL")
        print("Total vectors:", len(progress))
        print("Database embeddings were NOT changed.")

    finally:
        db.close()


def apply_stage():
    if not STAGING_FILE.exists():
        raise RuntimeError("Staging file not found.")

    db = SessionLocal()

    try:
        with STAGING_FILE.open("r", encoding="utf-8") as file:
            metadata = json.loads(next(file))["_meta"]

            if metadata["model"] != EXPECTED_MODEL:
                raise RuntimeError("Wrong model in staging.")

            if metadata["dimension"] != TARGET_VECTOR_DIM:
                raise RuntimeError("Wrong vector dimension.")

            expected = metadata["count"]

            if db.query(KnowledgeChunk).count() != expected:
                raise RuntimeError("Database chunk count changed.")

            with engine.begin() as connection:
                updated = 0

                for line in file:
                    record = json.loads(line)
                    validate_vector(record["embedding"])

                    result = connection.execute(
                        text("""
                            UPDATE knowledge_chunks
                            SET embedding = CAST(:vector AS vector)
                            WHERE chunk_id = CAST(:chunk_id AS uuid)
                        """),
                        {
                            "chunk_id": record["chunk_id"],
                            "vector": json.dumps(record["embedding"])
                        }
                    )

                    if result.rowcount != 1:
                        raise RuntimeError("Chunk update failed.")

                    updated += 1

                if updated != expected:
                    raise RuntimeError(
                        f"Expected {expected}, updated {updated}"
                    )

        print("DATABASE UPDATE SUCCESSFUL:", updated)

    finally:
        db.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--limit", type=int)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()

    if args.apply:
        apply_stage()
    else:
        generate_stage(args.limit)
