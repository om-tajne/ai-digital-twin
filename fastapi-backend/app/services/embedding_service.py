import os
import math
import hashlib
import logging
from typing import List, Optional

from langchain_core.embeddings import Embeddings

logger = logging.getLogger(__name__)

TARGET_VECTOR_DIM = 1536


def _normalize_gemini_model_name(model_name: str) -> str:
    cleaned = model_name.strip()
    if not cleaned:
        return "models/gemini-embedding-2-preview"
    return cleaned if cleaned.startswith("models/") else f"models/{cleaned}"


class FallbackEmbeddings(Embeddings):
    """Deterministic local fallback embeddings."""

    def _generate_vector(self, text: str) -> List[float]:
        hash_bytes = hashlib.sha256(
            text.encode("utf-8")
        ).digest()

        vector = []

        for i in range(TARGET_VECTOR_DIM):
            byte_idx = (i * 2) % len(hash_bytes)

            val = (
                hash_bytes[byte_idx]
                + hash_bytes[(byte_idx + 1) % len(hash_bytes)] * 256
            ) / 65535.0

            angle = (i * 0.1) + val * math.pi

            vector.append(
                math.sin(angle) * math.cos(i * 0.05)
            )

        magnitude = math.sqrt(
            sum(x * x for x in vector)
        )

        if magnitude > 0:
            vector = [
                x / magnitude for x in vector
            ]

        return vector

    def embed_documents(
        self,
        texts: List[str]
    ) -> List[List[float]]:

        return [
            self._generate_vector(text)
            for text in texts
        ]

    def embed_query(self, text: str) -> List[float]:
        return self._generate_vector(text)


class EmbeddingService:
    """Embedding service using Gemini, OpenAI, or local fallback."""

    def __init__(self, provider: Optional[str] = None):

        self.provider = (
            provider
            or os.getenv("EMBEDDING_PROVIDER", "auto")
        ).lower()

        self.model_name = "fallback"

        self.fallback_model = FallbackEmbeddings()

        self.embeddings_model = self._initialize_model()

    def _initialize_model(self) -> Embeddings:

        openai_key = os.getenv("OPENAI_API_KEY")

        gemini_key = (
            os.getenv("GEMINI_API_KEY")
            or os.getenv("GOOGLE_API_KEY")
        )

        # Explicit local fallback
        if self.provider == "fallback":

            logger.warning(
                "Using local fallback embeddings."
            )

            self.model_name = "fallback"

            return self.fallback_model

        # OpenAI provider
        if self.provider == "openai" and openai_key:

            try:
                from langchain_openai import OpenAIEmbeddings

                self.model_name = os.getenv(
                    "OPENAI_EMBEDDING_MODEL",
                    "text-embedding-3-small"
                )

                logger.warning(
                    "Initializing OpenAI embeddings: %s",
                    self.model_name
                )

                return OpenAIEmbeddings(
                    model=self.model_name,
                    api_key=openai_key,
                    dimensions=TARGET_VECTOR_DIM
                )

            except Exception:

                logger.exception(
                    "OpenAI embedding initialization failed."
                )

        # Gemini provider
        if (
            self.provider in ("gemini", "google", "auto")
            and gemini_key
        ):

            try:
                from langchain_google_genai import (
                    GoogleGenerativeAIEmbeddings
                )

                configured_model = os.getenv(
                    "GEMINI_EMBEDDING_MODEL",
                    "gemini-embedding-2-preview"
                )
                self.model_name = _normalize_gemini_model_name(
                    configured_model
                )

                logger.warning(
                    "Initializing Gemini embeddings: model=%s dimension=%s",
                    self.model_name,
                    TARGET_VECTOR_DIM
                )

                return GoogleGenerativeAIEmbeddings(
                    model=self.model_name,
                    google_api_key=gemini_key,
                    output_dimensionality=TARGET_VECTOR_DIM
                )

            except Exception:

                logger.exception(
                    "Gemini embedding initialization failed."
                )

        # Initialization fallback
        logger.warning(
            "No usable embedding provider found. "
            "Using local fallback embeddings."
        )

        self.provider = "fallback"
        self.model_name = "fallback"

        return self.fallback_model

    def _normalize_dimension(
        self,
        vector: List[float],
        target_dim: int = TARGET_VECTOR_DIM
    ) -> List[float]:

        curr_dim = len(vector)

        if curr_dim == target_dim:
            return vector

        if curr_dim > target_dim:

            vector = vector[:target_dim]

        else:

            vector = vector + [
                0.0
            ] * (target_dim - curr_dim)

        magnitude = math.sqrt(
            sum(x * x for x in vector)
        )

        if magnitude > 0:

            vector = [
                x / magnitude
                for x in vector
            ]

        return vector

    def _generate_with_fallback(
        self,
        texts: List[str]
    ) -> List[List[float]]:

        logger.warning(
            "Generating embeddings using local fallback. "
            "Primary provider=%s model=%s",
            self.provider,
            self.model_name
        )

        vectors = self.fallback_model.embed_documents(
            texts
        )

        if len(vectors) != len(texts):
            raise ValueError(
                "Fallback embedding count mismatch."
            )

        return [
            self._normalize_dimension(vector)
            for vector in vectors
        ]

    def generate_embedding(
        self,
        text: str
    ) -> List[float]:

        if not text or not text.strip():

            raise ValueError(
                "Text cannot be empty."
            )

        try:

            raw_vector = (
                self.embeddings_model.embed_query(text)
            )

            logger.warning(
                "Embedding generated | provider=%s | model=%s | dimension=%s",
                self.provider,
                self.model_name,
                len(raw_vector)
            )

            vector = self._normalize_dimension(
                raw_vector
            )

        except Exception:

            logger.exception(
                "Primary query embedding failed. "
                "Using local fallback."
            )

            vector = self._normalize_dimension(
                self.fallback_model.embed_query(text)
            )

        if len(vector) != TARGET_VECTOR_DIM:

            raise ValueError(
                "Incorrect embedding dimension."
            )

        return vector

    def generate_embeddings_batch(
        self,
        texts: List[str]
    ) -> List[List[float]]:

        if not texts:
            return []

        valid_texts = [
            text
            for text in texts
            if text and text.strip()
        ]

        if not valid_texts:

            raise ValueError(
                "No valid text provided."
            )

        try:

            raw_vectors = (
                self.embeddings_model.embed_documents(
                    valid_texts
                )
            )

            if len(raw_vectors) != len(valid_texts):

                raise ValueError(
                    "Embedding count mismatch."
                )

            logger.warning(
                "Batch embeddings generated | provider=%s | model=%s | count=%s | dimension=%s",
                self.provider,
                self.model_name,
                len(raw_vectors),
                len(raw_vectors[0]) if raw_vectors else 0
            )

            return [
                self._normalize_dimension(vector)
                for vector in raw_vectors
            ]

        except Exception:

            logger.exception(
                "Primary batch embedding failed. "
                "Switching this batch to local fallback."
            )

            return self._generate_with_fallback(
                valid_texts
            )


_embedding_service_instance = None


def get_embedding_service() -> EmbeddingService:

    global _embedding_service_instance

    if _embedding_service_instance is None:

        _embedding_service_instance = EmbeddingService()

    return _embedding_service_instance