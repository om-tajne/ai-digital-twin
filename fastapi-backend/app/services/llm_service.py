
import os
import json
import logging
import re
import time
from typing import List, Dict, Optional

from dotenv import load_dotenv

load_dotenv()

logger = logging.getLogger(__name__)


class LLMService:
    """
    Gemini-based LLM service for generating MCQ test questions.
    """

    def __init__(self):
        self.provider = os.getenv("LLM_PROVIDER", "gemini").lower()
        self._cooldown_until: float = 0.0
        self.llm = self._initialize_llm()

    def is_in_cooldown(self) -> bool:
        return time.time() < getattr(self, "_cooldown_until", 0.0)

    def note_timeout_failure(self) -> None:
        self._cooldown_until = time.time() + 20.0

    def _note_transient_failure(self, exc: Exception) -> None:
        msg = str(exc or "").upper()
        if any(code in msg for code in ("503", "504", "429", "UNAVAILABLE", "DEADLINE_EXCEEDED", "RESOURCE_EXHAUSTED")):
            self._cooldown_until = time.time() + 20.0

    # ============================================================
    # INITIALIZE GEMINI
    # ============================================================

    def _initialize_llm(self):
        if self.provider != "gemini":
            logger.error(
                f"Unsupported LLM provider: {self.provider}"
            )
            return None

        gemini_key = (
            os.getenv("GEMINI_API_KEY")
            or os.getenv("GOOGLE_API_KEY")
        )
        logger.info(
    f"Gemini key loaded: "
    f"{gemini_key[:8]}...{gemini_key[-4:]}"
    if gemini_key
    else "NO GEMINI KEY"
)

        if not gemini_key:
            logger.error(
                "GEMINI_API_KEY or GOOGLE_API_KEY is missing."
            )
            return None

        try:
            from langchain_google_genai import ChatGoogleGenerativeAI

            model_name = os.getenv("GEMINI_LLM_MODEL", "gemini-3.5-flash-lite").strip() or "gemini-3.5-flash-lite"
            logger.info(
                f"Initializing Gemini with {model_name}..."
            )

            llm = ChatGoogleGenerativeAI(
                model=model_name,
                google_api_key=gemini_key,
                timeout=12,
                max_retries=0,
            )

            # ChatGoogleGenerativeAI builds genai.Client without forwarding timeout/max_retries,
            # which leaves google-genai's 5-attempt exponential backoff active (~30-60s on 503).
            # Configure 1-attempt fast failure with a 12s HTTP deadline directly on the client.
            try:
                from google import genai
                from google.genai import types

                llm.client = genai.Client(
                    api_key=gemini_key,
                    http_options=types.HttpOptions(
                        timeout=12000,
                        retry_options=types.HttpRetryOptions(attempts=1),
                    ),
                )
            except Exception as client_err:
                logger.warning(f"Could not apply fast Gemini HTTP options: {client_err}")

            logger.info(
                "Gemini initialized successfully."
            )

            return llm

        except Exception as e:
            logger.error(
                f"Gemini initialization failed: {e}",
                exc_info=True
            )
            return None

    # ============================================================
    # EXTRACT TEXT FROM GEMINI RESPONSE
    # ============================================================

    def _extract_response_text(self, response) -> str:
        """
        Extract plain text from LangChain Gemini response.
        Gemini may return content as a string or a list of
        dictionaries containing a 'text' field.
        """

        if response is None:
            return ""

        content = getattr(response, "content", "")

        if isinstance(content, str):
            return content.strip()

        if isinstance(content, list):
            text_parts = []

            for item in content:
                if isinstance(item, dict):
                    text_value = item.get("text")

                    if text_value:
                        text_parts.append(str(text_value))

                elif isinstance(item, str):
                    text_parts.append(item)

            return "".join(text_parts).strip()

        return str(content).strip()

    # ============================================================
    # EXTRACT JSON ARRAY
    # ============================================================

    def _extract_json_array(
        self,
        content: str
    ) -> Optional[List]:

        if not content:
            logger.error(
                "Gemini returned empty content."
            )
            return None

        content = content.strip()

        # Remove Markdown code fences if Gemini adds them
        content = re.sub(
            r"```json\s*",
            "",
            content,
            flags=re.IGNORECASE
        )

        content = content.replace('`', '').strip()

        # Find JSON array
        start = content.find("[")
        end = content.rfind("]")

        if start == -1 or end == -1 or end <= start:
            logger.error(
                "No JSON array found in Gemini response."
            )
            logger.error(
                f"Gemini response:\n{content}"
            )
            return None

        json_text = content[start:end + 1].strip()

        try:
            parsed = json.loads(json_text)

            if not isinstance(parsed, list):
                logger.error(
                    "Parsed JSON is not a list."
                )
                return None

            return parsed

        except json.JSONDecodeError as e:
            logger.error(
                f"JSON parsing failed: {e}"
            )
            logger.error(
                f"Gemini JSON response:\n{json_text}"
            )
            return None

    def _extract_json_object(
        self,
        content: str
    ) -> Optional[Dict]:

        if not content:
            logger.error("Gemini returned empty content.")
            return None

        content = content.strip()
        content = re.sub(
            r"```json\s*",
            "",
            content,
            flags=re.IGNORECASE,
        )
        content = content.replace("`", "").strip()

        start = content.find("{")
        end = content.rfind("}")

        if start == -1 or end == -1 or end <= start:
            logger.error("No JSON object found in Gemini response.")
            return None

        json_text = content[start:end + 1].strip()

        try:
            parsed = json.loads(json_text)
            if not isinstance(parsed, dict):
                logger.error("Parsed JSON is not an object.")
                return None
            return parsed
        except json.JSONDecodeError as e:
            logger.error(f"JSON object parsing failed: {e}")
            return None

    # ============================================================
    # VALIDATE QUESTION
    # ============================================================

    def _validate_question(
        self,
        question: Dict
    ) -> bool:

        if not isinstance(question, dict):
            return False

        topic = question.get("topic")
        question_text = question.get("question_text")
        options = question.get("options")
        correct_answer = question.get("correct_answer")
        explanation = question.get("explanation")
        source_citation = question.get("source_citation")

        # Required fields
        if not topic:
            return False

        if not question_text:
            return False

        if not correct_answer:
            return False

        if not explanation:
            return False

        if not source_citation:
            return False

        # Options must contain exactly four strings
        if not isinstance(options, list):
            return False

        if len(options) != 4:
            return False

        if not all(
            isinstance(option, str) and option.strip()
            for option in options
        ):
            return False

        # Correct answer must exactly match one option
        options_clean = [
            option.strip()
            for option in options
        ]

        correct_answer_clean = str(
            correct_answer
        ).strip()

        if correct_answer_clean not in options_clean:
            return False

        # Exactly one option should equal the correct answer
        if options_clean.count(correct_answer_clean) != 1:
            return False

        return True

    # ============================================================
    # GENERATE TEST QUESTIONS
    # ============================================================

    def generate_test_questions(
        self,
        context_text: str,
        num_questions: int = 5,
        guidelines: Optional[str] = None,
    ) -> List[Dict]:

        # --------------------------------------------------------
        # Safe question range
        # --------------------------------------------------------

        num_questions = max(
            1,
            min(num_questions, 15)
        )

        # --------------------------------------------------------
        # Validate context
        # --------------------------------------------------------

        if not context_text:
            logger.error(
                "Context text is empty."
            )
            return []

        context_text = context_text.strip()

        if not context_text:
            logger.error(
                "Context text is empty after stripping."
            )
            return []

        # --------------------------------------------------------
        # Limit context size for fast generation
        # --------------------------------------------------------

        max_chars = min(10000, max(3200, num_questions * 800))
        if len(context_text) > max_chars:
            logger.info(
                f"Context exceeds {max_chars} characters. "
                "Truncating context for speed."
            )
            context_text = context_text[:max_chars]

        # --------------------------------------------------------
        # Check Gemini
        # --------------------------------------------------------

        if self.llm is None:
            logger.error(
                "Gemini LLM is not initialized."
            )
            return []

        # --------------------------------------------------------
        # Prompt
        # --------------------------------------------------------

        guidelines_instruction = ""
        if guidelines and guidelines.strip():
            guidelines_instruction = f"""
18. CUSTOM TEACHER / STUDENT GUIDELINES:
Strictly incorporate these specific session constraints/focus areas when selecting or framing questions from the study material:
"{guidelines.strip()}"
Set each question's "topic" field to the actual subject concept covered by that question (do NOT copy raw guideline instruction text verbatim into "topic").
"""

        prompt = f"""
You are an expert teacher and educational quiz generator.

Create EXACTLY {num_questions} high-quality multiple-choice
questions using ONLY the study material provided below.

STRICT RULES:

1. Generate EXACTLY {num_questions} questions.
2. Every question MUST be directly based on the study material.
3. Do NOT ask generic questions such as:
   - What is the main topic?
   - What does the document discuss?
   - What is a key takeaway?
4. Test actual concepts, definitions, facts, examples,
   applications, characteristics, comparisons, or relationships.
5. Each question MUST have exactly FOUR options.
6. Options MUST be an array containing exactly 4 strings.
7. There MUST be exactly ONE correct option.
8. The correct_answer MUST exactly match one of the options.
9. Wrong options must be plausible but incorrect according
   to the study material.
10. Do NOT invent facts that are not present in the study material.
11. Do NOT repeat questions.
12. Keep questions clear and suitable for students.
13. Return ONLY valid JSON.
14. Do NOT use Markdown.
15. Do NOT use ```json.
16. Do NOT add explanations before or after the JSON.
17. Keep each question's 'explanation' concise (1-2 sentences). Do NOT output overly long paragraphs.
18. When multiple [SOURCE DOCUMENT: ...] sections are provided, spread questions across ALL provided documents and put the matching document name & page in "source_citation".{guidelines_instruction}

Each question object MUST contain:

- "topic"
- "question_text"
- "options"
- "correct_answer"
- "hint"
- "explanation"
- "source_citation"

Return exactly this structure:

[
  {{
    "topic": "Artificial Intelligence",
    "question_text": "What is Artificial Intelligence?",
    "options": [
      "Simulation of human intelligence in machines",
      "A type of database",
      "A programming language",
      "A computer network"
    ],
    "correct_answer":
      "Simulation of human intelligence in machines",
    "hint":
      "Think about machines mimicking cognitive abilities like reasoning and learning.",
    "explanation":
      "AI refers to simulating human intelligence in machines.",
    "source_citation":
      "Page 1, Paragraph 2"
  }}
]

STUDY MATERIAL:

{context_text}
"""

        # --------------------------------------------------------
        # Call Gemini
        # --------------------------------------------------------

        try:
            logger.info(
                f"Sending request to Gemini for "
                f"{num_questions} questions..."
            )

            response = self.llm.invoke(prompt)
            self._cooldown_until = 0.0

            logger.info(
                "Gemini response received."
            )

            # ----------------------------------------------------
            # Extract response text
            # ----------------------------------------------------

            content = self._extract_response_text(
                response
            )

            logger.info(
                f"Gemini response length: {len(content)}"
            )

            logger.debug(
                f"Gemini raw response:\n{content}"
            )

            if not content:
                logger.error(
                    "Gemini returned empty content."
                )
                return []

            # ----------------------------------------------------
            # Extract JSON
            # ----------------------------------------------------

            questions = self._extract_json_array(
                content
            )

            if questions is None:
                return []

            # ----------------------------------------------------
            # Validate number of questions (tolerant to minor LLM count variations)
            # ----------------------------------------------------

            if not questions:
                logger.error("Gemini returned empty question list.")
                return []

            # ----------------------------------------------------
            # Validate each question
            # ----------------------------------------------------

            valid_questions = []

            for index, question in enumerate(questions):

                if not self._validate_question(
                    question
                ):
                    logger.warning(
                        f"Question {index + 1} failed validation."
                    )
                    continue

                cleaned_question = {
                    "topic": str(
                        question["topic"]
                    ).strip(),

                    "question_text": str(
                        question["question_text"]
                    ).strip(),

                    "options": [
                        str(option).strip()
                        for option in question["options"]
                    ],

                    "correct_answer": str(
                        question["correct_answer"]
                    ).strip(),

                    "hint": str(
                        question.get("hint")
                        or f"Recall the key definition or mechanism of {str(question['topic']).strip()} from your notes ({str(question['source_citation']).strip()})."
                    ).strip(),

                    "explanation": str(
                        question["explanation"]
                    ).strip(),

                    "source_citation": str(
                        question["source_citation"]
                    ).strip(),
                }

                valid_questions.append(
                    cleaned_question
                )

            # ----------------------------------------------------
            # Remove duplicate questions
            # ----------------------------------------------------

            unique_questions = []
            seen_questions = set()

            for question in valid_questions:

                normalized = re.sub(
                    r"\s+",
                    " ",
                    question["question_text"].lower()
                ).strip()

                if normalized in seen_questions:
                    logger.warning(
                        "Duplicate question detected and removed."
                    )
                    continue

                seen_questions.add(normalized)
                unique_questions.append(question)

            valid_questions = unique_questions

            # ----------------------------------------------------
            # Final validation and count alignment
            # ----------------------------------------------------

            if len(valid_questions) >= num_questions:
                logger.info(
                    f"Successfully generated {len(valid_questions)} questions, slicing to requested {num_questions}."
                )
                return valid_questions[:num_questions]

            if len(valid_questions) > 0:
                logger.info(
                    f"Generated {len(valid_questions)} valid questions (requested {num_questions})."
                )
                return valid_questions

            logger.error("No valid questions remained after validation.")
            return []

            logger.info(
                f"Successfully generated "
                f"{len(valid_questions)} valid questions."
            )

            return valid_questions

        except Exception as e:
            self._note_transient_failure(e)
            logger.error(
                f"Gemini question generation failed: {e}",
                exc_info=True
            )
            return []


    # ============================================================
    # GENERATE VIVA QUESTIONS
    # ============================================================

    def generate_viva_questions(
        self,
        context_text: str,
        num_questions: int = 5,
        guidelines: Optional[str] = None,
    ) -> List[Dict]:

        num_questions = max(1, min(num_questions, 15))

        if not context_text or not context_text.strip():
            logger.error("Context text is empty for viva generation.")
            return []

        context_text = context_text.strip()
        max_chars = min(10000, max(3200, num_questions * 800))
        if len(context_text) > max_chars:
            context_text = context_text[:max_chars]

        if self.llm is None:
            logger.error("Gemini LLM is not initialized.")
            return []

        guidelines_instruction = ""
        if guidelines and guidelines.strip():
            guidelines_instruction = f"""
12. CUSTOM TEACHER / STUDENT GUIDELINES:
Strictly incorporate these specific session constraints/focus areas when selecting or framing questions from the study material:
"{guidelines.strip()}"
Set each question's "topic" field to the actual subject concept covered by that question (do NOT copy raw guideline instruction text verbatim into "topic").
"""

        prompt = f"""
You are an expert oral examiner preparing a spoken viva examination.

Create EXACTLY {num_questions} clear, conceptual open-ended viva questions
using ONLY the study material provided below.

STRICT RULES:
1. Generate EXACTLY {num_questions} questions.
2. Every question MUST be directly grounded in the study material.
3. Ask conversational, oral-exam questions (e.g., "What is...", "Why does...", "How does...", "Explain...").
4. Do NOT write multiple-choice phrasing such as "Which of the following...".
5. Do NOT include multiple-choice options.
6. Do NOT ask generic filler questions ("What is the main topic?", "What does the document discuss?").
7. Do NOT repeat questions.
8. Include a concise, accurate expected oral answer ("correct_answer") and a brief "explanation" covering key points the student should mention.
9. Return ONLY a valid JSON array.
10. Do NOT use Markdown or ```json fences.
11. Do NOT add text before or after the JSON array.
12. When multiple [SOURCE DOCUMENT: ...] sections are provided, spread viva questions across ALL provided documents and reference the source document in "source_citation".{guidelines_instruction}

Each object MUST contain:
- "topic"
- "question_text"
- "correct_answer"
- "explanation"
- "source_citation"

Return format:
[
  {{
    "topic": "Context Switching",
    "question_text": "What happens to the current process state during a context switch?",
    "correct_answer": "The operating system saves the current process's state in its Process Control Block (PCB) and loads the saved state of the next scheduled process.",
    "explanation": "Saving registers, program counter, and state into the PCB allows the interrupted process to resume seamlessly later.",
    "source_citation": "Operating System Notes, Page 10"
  }}
]

STUDY MATERIAL:

{context_text}
"""

        try:
            response = self.llm.invoke(prompt)
            self._cooldown_until = 0.0
            content = self._extract_response_text(response)
            raw_questions = self._extract_json_array(content)
            if not raw_questions:
                return []

            valid_questions = []
            seen_questions = set()

            for item in raw_questions:
                if not isinstance(item, dict):
                    continue
                topic = str(item.get("topic") or "General").strip()
                q_text = str(item.get("question_text") or item.get("question") or "").strip()
                correct = str(item.get("correct_answer") or item.get("expected_answer") or "").strip()
                explanation = str(item.get("explanation") or correct).strip()
                citation = str(item.get("source_citation") or "Study Notes").strip()

                if not q_text or not correct:
                    continue

                norm = re.sub(r"\s+", " ", q_text.lower()).strip()
                if norm in seen_questions:
                    continue
                seen_questions.add(norm)

                valid_questions.append({
                    "topic": topic or "General",
                    "question_text": q_text,
                    "options": [],
                    "correct_answer": correct,
                    "expected_answer": correct,
                    "explanation": explanation,
                    "source_citation": citation,
                })

            return valid_questions[:num_questions]
        except Exception as e:
            logger.error(f"Gemini viva question generation failed: {e}", exc_info=True)
            return []

    # ============================================================
    # EVALUATE VIVA ANSWER
    # ============================================================

    def evaluate_viva_answer(
        self,
        context: str,
        question: str,
        answer: str,
        topic: str = "General",
        expected_answer: str = "",
        explanation: str = "",
    ) -> Optional[Dict]:

        if not answer or not answer.strip():
            ref = (expected_answer or explanation or "").strip()
            return {
                "score": 0,
                "verdict": "incorrect",
                "is_correct": False,
                "feedback": "No answer was provided for this question.",
                "expected_answer": ref,
                "strengths": [],
                "areas_to_improve": ["Provide a spoken or typed explanation for this question."],
                "missing_concepts": [],
            }

        if self.llm is None:
            return None

        trimmed_context = (context or "").strip()
        if len(trimmed_context) > 4000:
            trimmed_context = trimmed_context[:4000]

        reference_answer = "\n".join(
            part for part in [expected_answer.strip(), explanation.strip()] if part
        )

        prompt = f'''
You are a fair, supportive oral-exam (viva) examiner evaluating a student's spoken answer.
Grade conceptual understanding against the Reference Answer and Reference Context — NEVER require exact textbook wording.

IMPORTANT GRADING RULES:
1. Spoken viva answers are NOT expected to match the Reference Answer word-for-word or use exact textbook notation (for example, saying "reduces s value by one" or "decreases it by 1" is just as valid as "s.value = s.value - 1"; saying "waits" or "pauses" is valid for "blocked/suspended").
2. Answers come from Speech-to-Text, so ignore missing punctuation and forgive obvious phonetic transcription quirks (e.g. "s dot value" for "s.value", "one" for "1", "straight" for "state") when the intended meaning is clear.
3. Evaluate primarily against what the Question actually asks. If the student accurately answers what the question asked (e.g. what happens to s.value) without reciting extra background sentences from the notes, still mark it "correct" (7-9/10) and optionally mention the extra detail as a tip.
4. Do NOT reward simply echoing words from the question, repeating the same phrase, or giving factually wrong/unrelated statements (e.g. "downgrade the operating system" for semaphore Down). Mark wrong or unrelated answers "incorrect" (0-3).
5. Scoring scale out of 10:
   - 7 to 10: "correct" (is_correct: true) — student captures the core concept accurately in their own words (even if phrasing is informal or concise).
   - 4 to 6: "partially_correct" (is_correct: false) — captures a meaningful piece of the answer but misses a core part of what was asked or mixes in an inaccuracy.
   - 0 to 3: "incorrect" (is_correct: false) — factually wrong, off-topic, contradictory, or merely echoes the question.

Topic: {topic}
Question: {question}
Student's Answer: {answer}

Reference Answer / Key Points:
{reference_answer or "Use the Reference Context below."}

Reference Context from Study Material:
{trimmed_context or "None provided; evaluate against the Reference Answer above."}

Respond in pure JSON format only, with no markdown formatting or ```json block.
The JSON must contain exactly these fields:
- "score": Number from 0 to 10.
- "verdict": One of "correct", "partially_correct", or "incorrect".
- "is_correct": Boolean (true if score >= 7, false otherwise).
- "feedback": 1-3 clear sentences directly telling the student what they got right, what was incorrect or missing, and how to refine it.
- "expected_answer": A concise 1-3 sentence model viva answer grounded in the study material.
- "strengths": Array of up to 3 short strings noting what the student got right (empty array [] if nothing accurate).
- "areas_to_improve": Array of up to 3 short specific strings describing errors or missing details (empty array [] only if score >= 9.5).
- "missing_concepts": Array of up to 3 short key terms/ideas omitted by the student.
'''
        try:
            response = self.llm.invoke(prompt)
            self._cooldown_until = 0.0
            content = self._extract_response_text(response)
            evaluation = self._extract_json_object(content)
            if evaluation is None:
                raise ValueError("Invalid JSON object returned by Gemini evaluator.")
            return evaluation
        except Exception as e:
            logger.error(f"Error evaluating viva answer: {e}")
            raise

    # ============================================================
    # GENERATE VIVA FOLLOW-UP
    # ============================================================

    def generate_viva_follow_up(
        self,
        context: str,
        previous_question: str,
        previous_answer: str,
    ) -> Dict:

        if self.llm is None:
            return {
                "question": "Can you explain your previous answer in more detail and give an example?"
            }

        prompt = f'''
You are an expert examiner conducting a viva (oral exam).
The student just answered a question. Generate the next question.
The next question should logically follow up on their previous answer OR test another concept from the context.
Keep the question conversational and spoken-style. Do NOT generate multiple-choice options.

Context:
{context}

Previous Question: {previous_question}
Student's Answer: {previous_answer}

Respond in pure JSON format only, with no markdown formatting or ```json block.
The JSON must contain exactly this field:
- "question": The question string to ask the student.
'''
        try:
            response = self.llm.invoke(prompt)
            self._cooldown_until = 0.0
            content = self._extract_response_text(response)
            result = self._extract_json_object(content)
            if result is None:
                raise ValueError("Invalid JSON object returned for follow-up.")
            return result
        except Exception as e:
            logger.error(f"Error generating viva follow-up: {e}")
            raise

# ============================================================
# SINGLETON
# ============================================================

_llm_service_instance = None


def get_llm_service() -> LLMService:
    global _llm_service_instance

    if _llm_service_instance is None:
        _llm_service_instance = LLMService()

    return _llm_service_instance


