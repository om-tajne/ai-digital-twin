import json
import logging
import re
from typing import Any, Dict, List

from app.services.llm_service import get_llm_service

logger = logging.getLogger(__name__)

_STOPWORDS = {
    "a", "an", "and", "are", "as", "at", "be", "been", "being", "between",
    "by", "can", "could", "describe", "did", "do", "does", "during", "each",
    "explain", "for", "from", "give", "had", "has", "have", "how", "if", "in",
    "into", "is", "it", "its", "made", "main", "many", "may", "might", "more",
    "most", "much", "must", "of", "on", "only", "or", "other", "our",
    "primary", "regarding", "role", "should", "so", "some", "such",
    "than", "that", "the", "their", "them", "then", "there", "these", "they",
    "this", "those", "through", "to", "under", "used", "using", "very", "was",
    "we", "were", "what", "when", "where", "which", "while", "who", "why",
    "will", "with", "would", "you", "your",
}

_NEGATIONS = {"not", "no", "never", "neither", "nor", "cannot", "cant", "without", "none"}

_CONCEPT_CANONICAL_MAP = {
    "decrement": "decrease",
    "decrements": "decrease",
    "decremented": "decrease",
    "decrementing": "decrease",
    "decreases": "decrease",
    "decreased": "decrease",
    "decreasing": "decrease",
    "reduce": "decrease",
    "reduces": "decrease",
    "reduced": "decrease",
    "reducing": "decrease",
    "subtract": "decrease",
    "subtracts": "decrease",
    "subtracted": "decrease",
    "minus": "decrease",
    "lower": "decrease",
    "lowers": "decrease",
    "lowered": "decrease",
    "increment": "increase",
    "increments": "increase",
    "incremented": "increase",
    "increases": "increase",
    "increased": "increase",
    "increasing": "increase",
    "adds": "increase",
    "added": "increase",
    "plus": "increase",
    "raise": "increase",
    "raises": "increase",
    "one": "1",
    "two": "2",
    "three": "3",
    "four": "4",
    "zero": "0",
    "negative": "less_zero",
    "blocks": "block",
    "blocked": "block",
    "blocking": "block",
    "suspend": "block",
    "suspended": "block",
    "suspends": "block",
    "pause": "block",
    "paused": "block",
    "wait": "block",
    "waits": "block",
    "waiting": "block",
    "saves": "save",
    "saved": "save",
    "saving": "save",
    "store": "save",
    "stores": "save",
    "stored": "save",
    "preserve": "save",
    "preserves": "save",
    "loads": "load",
    "loaded": "load",
    "loading": "load",
    "restore": "load",
    "restores": "load",
    "restored": "load",
    "values": "value",
    "val": "value",
    "dot": "",
    "processes": "process",
    "states": "state",
    "threads": "thread",
    "allocates": "allocate",
    "allocated": "allocate",
    "allocating": "allocate",
    "assign": "allocate",
    "assigns": "allocate",
    "gives": "give",
    "transfer": "switch",
    "transfers": "switch",
    "switches": "switch",
    "switching": "switch",
}


def _canonical_token(tok: str) -> str:
    if tok in _CONCEPT_CANONICAL_MAP:
        return _CONCEPT_CANONICAL_MAP[tok]
    if len(tok) > 4 and tok.endswith("ing"):
        return tok[:-3]
    if len(tok) > 3 and tok.endswith("ed"):
        return tok[:-2]
    if len(tok) > 3 and tok.endswith("s") and not tok.endswith("ss"):
        return tok[:-1]
    return tok


def _tokenize_keywords(text: str, exclude: set = None, canonicalize: bool = False) -> List[str]:
    """Extract ordered unique meaningful tokens (min 1 char for digits like 0/1, 2+ for words)."""
    exclude = exclude or set()
    tokens = re.findall(r"[a-z0-9]+", (text or "").lower())
    seen = set()
    result = []
    for raw in tokens:
        if len(raw) < 2 and not raw.isdigit():
            continue
        if not canonicalize and raw in _STOPWORDS:
            continue
        tok = _canonical_token(raw) if canonicalize else raw
        if not tok or tok in _STOPWORDS or tok in exclude:
            continue
        if tok not in seen:
            seen.add(tok)
            result.append(tok)
    return result


class VivaService:
    """
    Service responsible for:
    - Generating viva questions
    - Evaluating student answers
    - Generating follow-up questions
    - Producing final viva summary
    """

    def __init__(self):
        self.llm = get_llm_service()

    # ---------------------------------------------------------
    # Generate opening / next question
    # ---------------------------------------------------------

    def generate_question(
        self,
        context: str,
        previous_question: str = "",
        previous_answer: str = "",
        question_number: int = 1,
    ) -> Dict[str, Any]:

        if previous_answer and hasattr(self.llm, "generate_viva_follow_up"):
            try:
                follow = self.llm.generate_viva_follow_up(
                    context=context,
                    previous_question=previous_question,
                    previous_answer=previous_answer,
                )
                if isinstance(follow, dict) and follow.get("question"):
                    return {
                        "question": str(follow["question"]).strip(),
                        "topic": "Follow-up",
                        "question_number": question_number,
                        "type": "follow_up",
                    }
            except Exception as exc:
                logger.warning("Viva follow-up failed, falling back: %s", exc)

        # Use viva question generator when available, else fallback to test generator
        try:
            gen_viva = getattr(self.llm, "generate_viva_questions", None)
            questions = (
                gen_viva(context, 1)
                if callable(gen_viva)
                else self.llm.generate_test_questions(context, 1)
            )
            if not questions:
                questions = self.llm.generate_test_questions(context, 1)

            if questions:
                question = questions[0]

                if isinstance(question, dict):
                    text = (
                        question.get("question")
                        or question.get("question_text")
                        or ""
                    )
                    topic = (
                        question.get("category")
                        or question.get("topic")
                        or "General"
                    )
                else:
                    text = str(question)
                    topic = "General"

                if text:
                    return {
                        "question": text,
                        "topic": topic,
                        "question_number": question_number,
                        "type": (
                            "follow_up"
                            if previous_answer
                            else "opening"
                        ),
                    }

        except Exception as exc:
            logger.exception(
                "Viva question generation failed: %s",
                exc,
            )

        # Safe fallback
        if previous_answer:
            return {
                "question": (
                    "Can you explain your previous answer "
                    "in more detail and give an example?"
                ),
                "topic": "General",
                "question_number": question_number,
                "type": "follow_up",
            }

        return {
            "question": (
                "Please explain the main concept from the "
                "selected study material."
            ),
            "topic": "General",
            "question_number": question_number,
            "type": "opening",
        }

    # ---------------------------------------------------------
    # Evaluate answer
    # ---------------------------------------------------------

    def evaluate_answer(
        self,
        context: str,
        question: str,
        answer: str,
        topic: str = "General",
        expected_answer: str = "",
        explanation: str = "",
    ) -> Dict[str, Any]:

        clean_answer = (answer or "").strip()
        default_expected = (expected_answer or explanation or "").strip()

        if not clean_answer or clean_answer.lower() == "student response recorded.":
            return {
                "score": 0,
                "max_score": 10,
                "verdict": "incorrect",
                "is_correct": False,
                "feedback": "No answer was provided for this question.",
                "expected_answer": default_expected,
                "strengths": [],
                "areas_to_improve": [
                    f"Review {topic} in your study material." if topic and topic != "General" else "Review this topic in your study material.",
                    "Provide a spoken or typed explanation before submitting.",
                ],
                "missing_concepts": [],
            }

        # -----------------------------------------------------
        # Try LLM evaluation first
        # -----------------------------------------------------

        evaluator = getattr(self.llm, "evaluate_viva_answer", None)

        if callable(evaluator):
            try:
                try:
                    result = evaluator(
                        context=context,
                        question=question,
                        answer=clean_answer,
                        topic=topic,
                        expected_answer=expected_answer,
                        explanation=explanation,
                    )
                except TypeError:
                    result = evaluator(
                        context=context,
                        question=question,
                        answer=clean_answer,
                        topic=topic,
                    )

                if isinstance(result, dict):
                    return self._normalize_evaluation(result, default_expected=default_expected)

            except Exception as exc:
                logger.exception("LLM viva evaluation failed: %s", exc)

        # -----------------------------------------------------
        # Grounded fallback evaluation (no LLM / offline)
        # -----------------------------------------------------

        return self._fallback_evaluate(
            context=context,
            question=question,
            answer=clean_answer,
            topic=topic,
            expected_answer=expected_answer,
            explanation=explanation,
        )

    def _fallback_evaluate(
        self,
        context: str,
        question: str,
        answer: str,
        topic: str,
        expected_answer: str,
        explanation: str,
    ) -> Dict[str, Any]:

        default_expected = (expected_answer or explanation or "").strip()
        primary_ref = (expected_answer or "").strip() or (explanation or "").strip() or (context or "").strip()
        first_sentence = re.split(r"(?<=[.!?])[\"'\)\]]*\s+", primary_ref)[0] if primary_ref else ""

        q_words = set(_tokenize_keywords(question, canonicalize=True))
        ref_keywords = _tokenize_keywords(primary_ref, exclude=q_words, canonicalize=True)
        if not ref_keywords:
            ref_keywords = _tokenize_keywords(primary_ref, canonicalize=True)

        core_keywords = _tokenize_keywords(first_sentence, exclude=q_words, canonicalize=True)
        if not core_keywords:
            core_keywords = ref_keywords

        answer_tokens = set(_tokenize_keywords(answer, canonicalize=True))
        answer_non_question = set(_tokenize_keywords(answer, exclude=q_words, canonicalize=True))

        # Support spoken phrasing like "less than 0" / "below 0" matching "negative"
        norm_answer = re.sub(r"\s+", " ", answer.lower()).strip()
        if any(p in norm_answer for p in ("less than 0", "less than zero", "below 0", "below zero")):
            answer_tokens.add("less_zero")
            answer_non_question.add("less_zero")

        norm_expected = re.sub(r"\s+", " ", (expected_answer or "").lower()).strip()

        # Exact/core expected phrase check (useful for concise factual answers like O(log n), LIFO, Thrashing)
        exact_core_match = bool(
            norm_expected
            and len(norm_expected) >= 2
            and norm_expected in norm_answer
        )

        matched = [kw for kw in ref_keywords if kw in answer_tokens]
        core_matched = [kw for kw in core_keywords if kw in answer_tokens]
        missing = [kw for kw in ref_keywords if kw not in answer_tokens]

        # Detect obvious negation flip (e.g., reference says "cannot"/"no"/"not", student affirms opposite or vice versa)
        ref_tokens_all = set(re.findall(r"[a-z0-9]+", primary_ref.lower()))
        ans_tokens_all = set(re.findall(r"[a-z0-9]+", answer.lower()))
        ref_neg = bool(ref_tokens_all & _NEGATIONS)
        ans_neg = bool(ans_tokens_all & _NEGATIONS)
        negation_mismatch = (ref_neg != ans_neg) and len(matched) >= 1 and len(answer_non_question) <= 8

        # If the student only echoed question words or wrote very little with no substance
        if not exact_core_match and (len(answer_non_question) == 0 or len(matched) == 0):
            score = 2
        elif negation_mismatch:
            score = 3
        elif exact_core_match:
            score = 9
        else:
            full_coverage = len(matched) / max(len(ref_keywords), 1)
            core_coverage = len(core_matched) / max(len(core_keywords), 1)
            best_coverage = max(full_coverage, core_coverage)
            if (
                best_coverage >= 0.6
                or (best_coverage >= 0.5 and len(core_matched) >= 2)
                or (len(matched) >= 4 and best_coverage >= 0.45)
            ):
                score = 8
            elif best_coverage >= 0.3 or len(matched) >= 2:
                score = 5
            else:
                score = 3

        verdict = (
            "correct"
            if score >= 7
            else "partially_correct"
            if score >= 4
            else "incorrect"
        )
        is_correct = score >= 7

        strengths: List[str] = []
        if exact_core_match:
            strengths.append("Correctly stated the core concept.")
        elif matched and score >= 4:
            strengths.append("Covered key terms: " + ", ".join(matched[:4]) + ".")

        missing_top = missing[:4]
        areas_to_improve: List[str] = []
        if negation_mismatch:
            areas_to_improve.append("Check the condition or negation carefully against the notes.")
        if verdict != "correct":
            if missing_top:
                areas_to_improve.append("Include missing key concepts: " + ", ".join(missing_top) + ".")
            if topic and topic != "General":
                areas_to_improve.append(f"Review {topic} definitions and mechanisms.")
            elif not areas_to_improve:
                areas_to_improve.append("Align your explanation more closely with the reference answer.")

        if verdict == "correct":
            feedback = (
                "Good answer! You accurately captured the key idea"
                + (f" ({', '.join(matched[:3])})." if matched else ".")
            )
            if missing_top:
                feedback += f" For an even fuller viva answer, you can also mention {', '.join(missing_top[:2])}."
        elif verdict == "partially_correct":
            feedback = (
                "Partially correct — you touched on relevant points"
                + (f" ({', '.join(matched[:3])})" if matched else "")
                + ", but missed important details"
                + (f" such as {', '.join(missing_top[:3])}." if missing_top else ".")
            )
        else:
            feedback = (
                "Incorrect or incomplete answer. "
                + (
                    f"Your response did not cover key {topic} concepts"
                    if topic and topic != "General"
                    else "Your response did not match the expected concept"
                )
                + (f" ({', '.join(missing_top[:3])})." if missing_top else ".")
            )

        return {
            "score": score,
            "max_score": 10,
            "verdict": verdict,
            "is_correct": is_correct,
            "feedback": feedback,
            "expected_answer": default_expected,
            "strengths": strengths,
            "areas_to_improve": areas_to_improve,
            "missing_concepts": missing_top,
        }

    # ---------------------------------------------------------
    # Normalize LLM response
    # ---------------------------------------------------------

    def _normalize_evaluation(
        self,
        result: Dict[str, Any],
        default_expected: str = "",
    ) -> Dict[str, Any]:

        try:
            score = float(result.get("score", 0))
        except Exception:
            score = 0.0

        score = round(max(0.0, min(10.0, score)), 1)
        if score.is_integer():
            score = int(score)

        if score >= 7:
            verdict = "correct"
            is_correct = True
        elif score >= 4:
            verdict = "partially_correct"
            is_correct = False
        else:
            verdict = "incorrect"
            is_correct = False

        def _clean_list(val: Any) -> List[str]:
            if not isinstance(val, list):
                return []
            out: List[str] = []
            seen = set()
            for item in val:
                s = str(item or "").strip()
                if s and s.lower() not in seen:
                    seen.add(s.lower())
                    out.append(s)
            return out

        return {
            "score": score,
            "max_score": 10,
            "verdict": verdict,
            "is_correct": is_correct,
            "feedback": str(result.get("feedback") or self._fallback_feedback(score)).strip(),
            "expected_answer": str(result.get("expected_answer") or default_expected or "").strip(),
            "strengths": _clean_list(result.get("strengths")),
            "areas_to_improve": _clean_list(result.get("areas_to_improve")),
            "missing_concepts": _clean_list(result.get("missing_concepts")),
        }

    # ---------------------------------------------------------
    # Fallback feedback
    # ---------------------------------------------------------

    def _fallback_feedback(
        self,
        score: float,
    ) -> str:

        if score >= 7:
            return (
                "Good answer. You demonstrated solid "
                "understanding of the concept."
            )

        if score >= 4:
            return (
                "Your answer is partially correct. "
                "Add more explanation and key technical details."
            )

        return (
            "The answer needs improvement. Review the "
            "study material and expected answer below."
        )

    # ---------------------------------------------------------
    # Final summary
    # ---------------------------------------------------------

    def generate_summary(
        self,
        exchanges: List[Dict[str, Any]],
    ) -> Dict[str, Any]:

        if not exchanges:
            return {
                "total_questions": 0,
                "average_score": 0,
                "accuracy_percentage": 0,
                "correct_count": 0,
                "partial_count": 0,
                "incorrect_count": 0,
                "performance_label": "No Attempts",
                "strengths": [],
                "areas_to_improve": [],
                "weak_topics": [],
            }

        scores = []
        correct_count = 0
        partial_count = 0
        incorrect_count = 0
        strengths: List[str] = []
        improvements: List[str] = []
        weak_topics: List[str] = []

        for exchange in exchanges:
            evaluation = exchange.get("evaluation") or {}
            try:
                score = float(evaluation.get("score", 0))
            except Exception:
                score = 0.0
            scores.append(score)

            verdict = evaluation.get("verdict")
            if verdict == "correct" or (verdict is None and score >= 7):
                correct_count += 1
            elif verdict == "partially_correct" or (verdict is None and score >= 4):
                partial_count += 1
            else:
                incorrect_count += 1

            topic = str(exchange.get("topic") or exchange.get("category") or "").strip()
            if score < 7 and topic and topic != "General" and topic not in weak_topics:
                weak_topics.append(topic)

            for s in evaluation.get("strengths") or []:
                s_clean = str(s).strip()
                if s_clean:
                    strengths.append(s_clean)

            for imp in evaluation.get("areas_to_improve") or []:
                imp_clean = str(imp).strip()
                if imp_clean:
                    improvements.append(imp_clean)

        average_score = sum(scores) / len(scores) if scores else 0.0
        accuracy_percentage = round((average_score / 10.0) * 100)

        if average_score >= 8:
            label = "Strong Conceptual Grasp"
        elif average_score >= 6:
            label = "Solid Conceptual Base"
        elif average_score >= 4:
            label = "Developing Understanding"
        else:
            label = "Needs Focused Revision"

        dedup_strengths = list(dict.fromkeys(strengths))[:5]
        dedup_improvements = list(dict.fromkeys(improvements))[:6]

        if weak_topics and len(dedup_improvements) < 6:
            topic_tip = f"Focus revision on: {', '.join(weak_topics[:4])}."
            if topic_tip not in dedup_improvements:
                dedup_improvements.append(topic_tip)

        return {
            "total_questions": len(exchanges),
            "average_score": round(average_score, 2),
            "accuracy_percentage": accuracy_percentage,
            "correct_count": correct_count,
            "partial_count": partial_count,
            "incorrect_count": incorrect_count,
            "performance_label": label,
            "strengths": dedup_strengths,
            "areas_to_improve": dedup_improvements,
            "weak_topics": weak_topics,
        }


_viva_service = None


def get_viva_service() -> VivaService:
    global _viva_service

    if _viva_service is None:
        _viva_service = VivaService()

    return _viva_service

