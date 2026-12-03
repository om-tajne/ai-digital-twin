import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Badge, Button, Card, Col, Form, ProgressBar, Row, Spinner } from 'react-bootstrap'
import { practiceQuestionBank } from '../data/mockData.js'
import { FASTAPI_URL } from '../config.js'
import { AuthContext } from '../context/AuthContext.jsx'
import VivaResultsView from '../components/VivaResultsView.jsx'
import { computeVivaResultsSummary } from '../utils/vivaUtils.js'
import { authFetch, getAuthToken } from '../utils/authFetch.js'

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'being', 'between',
  'by', 'can', 'could', 'describe', 'did', 'do', 'does', 'during', 'each',
  'explain', 'for', 'from', 'give', 'had', 'has', 'have', 'how', 'if', 'in',
  'into', 'is', 'it', 'its', 'made', 'main', 'many', 'may', 'might', 'more',
  'most', 'much', 'must', 'of', 'on', 'only', 'or', 'other', 'our',
  'primary', 'regarding', 'role', 'should', 'so', 'some', 'such',
  'than', 'that', 'the', 'their', 'them', 'then', 'there', 'these', 'they',
  'this', 'those', 'through', 'to', 'under', 'used', 'using', 'very', 'was',
  'we', 'were', 'what', 'when', 'where', 'which', 'while', 'who', 'why',
  'will', 'with', 'would', 'you', 'your',
])

const CONCEPT_MAP = {
  decrement: 'decrease',
  decrements: 'decrease',
  decremented: 'decrease',
  decreases: 'decrease',
  decreased: 'decrease',
  reduce: 'decrease',
  reduces: 'decrease',
  reduced: 'decrease',
  subtract: 'decrease',
  subtracts: 'decrease',
  minus: 'decrease',
  lower: 'decrease',
  increment: 'increase',
  increments: 'increase',
  increases: 'increase',
  adds: 'increase',
  plus: 'increase',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  zero: '0',
  negative: 'less_zero',
  blocks: 'block',
  blocked: 'block',
  suspend: 'block',
  suspended: 'block',
  wait: 'block',
  waits: 'block',
  pause: 'block',
  saves: 'save',
  saved: 'save',
  store: 'save',
  stores: 'save',
  loads: 'load',
  loaded: 'load',
  restore: 'load',
  restores: 'load',
  values: 'value',
  val: 'value',
  dot: '',
  processes: 'process',
  states: 'state',
  threads: 'thread',
  transfer: 'switch',
  switches: 'switch',
}

function canonicalToken(tok) {
  if (tok in CONCEPT_MAP) return CONCEPT_MAP[tok]
  if (tok.length > 4 && tok.endsWith('ing')) return tok.slice(0, -3)
  if (tok.length > 3 && tok.endsWith('ed')) return tok.slice(0, -2)
  if (tok.length > 3 && tok.endsWith('s') && !tok.endsWith('ss')) return tok.slice(0, -1)
  return tok
}

function formatTimer(totalSeconds) {
  const safe = Math.max(0, Math.floor(totalSeconds || 0))
  const mins = String(Math.floor(safe / 60)).padStart(2, '0')
  const secs = String(safe % 60).padStart(2, '0')
  return `${mins}:${secs}`
}

function getExpectedAnswer(question) {
  if (!question) return ''
  if (question.expectedAnswer && String(question.expectedAnswer).trim()) {
    return String(question.expectedAnswer).trim()
  }
  if (question.expected_answer && String(question.expected_answer).trim()) {
    return String(question.expected_answer).trim()
  }

  let correctText = String(question.correct_answer || question.correctAnswer || '').trim()
  if (!correctText && Array.isArray(question.options) && question.correctOptionId) {
    const matched = question.options.find(
      (opt) => String(opt?.id) === String(question.correctOptionId)
    )
    if (matched?.text) correctText = String(matched.text).trim()
  }

  const explanation = String(
    question.explanation ||
      question.sampleStudentResponse ||
      question.sample_student_response ||
      ''
  ).trim()

  if (correctText && explanation) {
    if (explanation.toLowerCase().includes(correctText.toLowerCase())) {
      return explanation
    }
    return `${correctText}. ${explanation}`
  }
  return correctText || explanation || ''
}

function tokenizeMeaningful(text, exclude = new Set()) {
  const matches = String(text || '').toLowerCase().match(/[a-z0-9]+/g) || []
  const seen = new Set()
  const out = []
  for (const raw of matches) {
    if (raw.length < 2 && !/^\d+$/.test(raw)) continue
    const tok = canonicalToken(raw)
    if (!tok || STOPWORDS.has(tok) || exclude.has(tok) || seen.has(tok)) {
      continue
    }
    seen.add(tok)
    out.push(tok)
  }
  return out
}

function normalizeWsTranscript(rawTranscript, defaultSubject = '', defaultTopic = '') {
  return (Array.isArray(rawTranscript) ? rawTranscript : []).map((item, idx) => ({
    id: `ws-${item.question_number || idx + 1}-${idx}`,
    questionNumber: item.question_number || idx + 1,
    questionPreview: item.question,
    examinerText: item.question,
    studentText: item.answer || 'No answer provided.',
    subjectName: defaultSubject || item.topic || 'General',
    category: item.topic || defaultTopic || 'General',
    sourceLabel: 'Live AI Examiner',
    expectedAnswer: item.evaluation?.expected_answer || '',
    score: Number(item.evaluation?.score ?? 0),
    maxScore: Number(item.evaluation?.max_score ?? 10),
    verdict:
      item.evaluation?.verdict ||
      (item.evaluation?.is_correct ? 'correct' : 'incorrect'),
    isCorrect: Boolean(item.evaluation?.is_correct),
    feedback: item.evaluation?.feedback || '',
    strengths: item.evaluation?.strengths || [],
    areasToImprove: item.evaluation?.areas_to_improve || [],
    missingConcepts: item.evaluation?.missing_concepts || [],
    evaluation: item.evaluation || {},
  }))
}

function evaluateLocallyFallback(questionObj, answerText) {
  const cleanAnswer = String(answerText || '').trim()
  const expected = getExpectedAnswer(questionObj)
  const topic = questionObj?.category || questionObj?.topic || 'General'

  if (!cleanAnswer || cleanAnswer === 'No answer provided.') {
    return {
      score: 0,
      max_score: 10,
      verdict: 'incorrect',
      is_correct: false,
      feedback: 'No answer was provided for this question.',
      expected_answer: expected,
      strengths: [],
      areas_to_improve: [
        topic && topic !== 'General'
          ? `Review ${topic} in your study notes.`
          : 'Review this concept in your study notes.',
      ],
      missing_concepts: [],
    }
  }

  const firstSentence = expected.split(/(?<=[.!?][)"'\]]*)\s+/)[0] || expected
  const qWords = new Set(tokenizeMeaningful(questionObj?.question))
  let refWords = tokenizeMeaningful(expected, qWords)
  if (!refWords.length) {
    refWords = tokenizeMeaningful(expected)
  }
  let coreWords = tokenizeMeaningful(firstSentence, qWords)
  if (!coreWords.length) {
    coreWords = refWords
  }

  const ansSet = new Set(tokenizeMeaningful(cleanAnswer))
  const ansNonQ = tokenizeMeaningful(cleanAnswer, qWords)
  const normAns = cleanAnswer.toLowerCase().replace(/\s+/g, ' ').trim()
  if (
    normAns.includes('less than 0') ||
    normAns.includes('less than zero') ||
    normAns.includes('below 0') ||
    normAns.includes('below zero')
  ) {
    ansSet.add('less_zero')
    ansNonQ.push('less_zero')
  }

  const matched = refWords.filter((w) => ansSet.has(w))
  const coreMatched = coreWords.filter((w) => ansSet.has(w))
  const missing = refWords.filter((w) => !ansSet.has(w)).slice(0, 4)

  const normExpected = expected.toLowerCase().replace(/\s+/g, ' ').trim()
  const exactCore = normExpected && normExpected.length >= 2 && normAns.includes(normExpected)

  let score = 2
  if (exactCore) {
    score = 9
  } else if (ansNonQ.length > 0 && matched.length > 0) {
    const fullCoverage = matched.length / Math.max(refWords.length, 1)
    const coreCoverage = coreMatched.length / Math.max(coreWords.length, 1)
    const bestCoverage = Math.max(fullCoverage, coreCoverage)
    if (
      bestCoverage >= 0.6 ||
      (bestCoverage >= 0.5 && coreMatched.length >= 2) ||
      (matched.length >= 4 && bestCoverage >= 0.45)
    ) {
      score = 8
    } else if (bestCoverage >= 0.3 || matched.length >= 2) {
      score = 5
    } else {
      score = 3
    }
  }

  const verdict = score >= 7 ? 'correct' : score >= 4 ? 'partially_correct' : 'incorrect'
  const is_correct = score >= 7

  const strengths = []
  if (exactCore) {
    strengths.push('Correctly stated the core concept.')
  } else if (matched.length && score >= 4) {
    strengths.push(`Covered key ideas (${matched.slice(0, 4).join(', ')}).`)
  }

  const areas_to_improve = []
  if (verdict !== 'correct') {
    if (missing.length) {
      areas_to_improve.push(`Include missing concepts: ${missing.join(', ')}.`)
    }
    if (topic && topic !== 'General') {
      areas_to_improve.push(`Review ${topic} definitions and mechanisms.`)
    }
  }

  const feedback =
    verdict === 'correct'
      ? `Good answer! You captured the key concept${matched.length ? ` (${matched.slice(0, 3).join(', ')})` : ''}.`
      : verdict === 'partially_correct'
        ? `Partially correct — you touched on relevant points, but missed important details${missing.length ? ` such as ${missing.slice(0, 3).join(', ')}` : ''}.`
        : `Incorrect or incomplete answer. Review the expected answer${missing.length ? ` and focus on ${missing.slice(0, 3).join(', ')}` : ''}.`

  return {
    score,
    max_score: 10,
    verdict,
    is_correct,
    feedback,
    expected_answer: expected,
    strengths,
    areas_to_improve,
    missing_concepts: missing,
  }
}

const LOCAL_VIVA_STYLES = `
  .viva-room-root .hero-shell,
  .viva-room-root .panel-surface {
    background: linear-gradient(145deg, #1E293B, #102A35);
    border: 1px solid rgba(94, 234, 212, 0.18);
    border-radius: 24px;
    box-shadow: 0 18px 45px rgba(0, 0, 0, 0.25);
  }
  .viva-room-root .summary-badge,
  .viva-room-root .badge {
    border: 1px solid rgba(94, 234, 212, 0.22) !important;
    background-color: rgba(15, 23, 42, 0.92) !important;
    color: #e2e8f0 !important;
    font-weight: 500 !important;
  }
  .viva-room-root .badge.bg-success {
    border: 1px solid rgba(34, 197, 94, 0.45) !important;
    background-color: rgba(20, 83, 45, 0.45) !important;
    color: #4ade80 !important;
  }
  .viva-room-root .badge.bg-warning {
    border: 1px solid rgba(245, 158, 11, 0.45) !important;
    background-color: rgba(120, 53, 15, 0.45) !important;
    color: #fbbf24 !important;
  }
  .viva-room-root .badge.bg-danger {
    border: 1px solid rgba(239, 68, 68, 0.45) !important;
    background-color: rgba(127, 29, 29, 0.45) !important;
    color: #fca5a5 !important;
  }
  .viva-room-root .vr-q-pill {
    min-width: 42px;
    height: 34px;
    padding: 0 12px;
    border-radius: 999px;
    border: 1px solid rgba(148, 163, 184, 0.2);
    background: rgba(15, 23, 42, 0.78);
    color: #94a3b8;
    font-size: 12.5px;
    font-weight: 600;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    transition: all 140ms ease;
  }
  .viva-room-root .vr-q-pill:hover {
    border-color: rgba(56, 189, 248, 0.45);
    color: #f8fafc;
  }
  .viva-room-root .vr-q-pill.answered {
    border-color: rgba(34, 197, 94, 0.4);
    background: rgba(20, 83, 45, 0.25);
    color: #86efac;
  }
  .viva-room-root .vr-q-pill.active {
    border-color: #38bdf8;
    background: rgba(56, 189, 248, 0.16);
    color: #f8fafc;
    box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.16);
  }
  .viva-room-root .mic-wrap {
    margin: 0 auto;
    border-radius: 50%;
    display: grid;
    place-items: center;
    position: relative;
  }
  .viva-room-root .mic-button {
    border-radius: 50% !important;
    border: 1px solid rgba(148, 163, 184, 0.22) !important;
    box-shadow: 0 14px 30px rgba(0, 0, 0, 0.36);
    transition: transform 150ms ease, box-shadow 150ms ease;
  }
  .viva-room-root .mic-button:hover {
    transform: scale(1.03);
  }
  .viva-room-root .mic-button.idle {
    background: linear-gradient(180deg, #334155, #1E293B) !important;
    color: #cbd5e1 !important;
  }
  .viva-room-root .mic-button.listening {
    background: linear-gradient(180deg, rgba(56, 189, 248, 0.32), rgba(14, 165, 233, 0.16)) !important;
    color: #e0f2fe !important;
    border-color: rgba(56, 189, 248, 0.6) !important;
    animation: vivaPulseRing 1.8s ease-in-out infinite;
  }
  .viva-room-root .mic-button.speaking {
    background: linear-gradient(180deg, rgba(15, 23, 42, 0.97), rgba(15, 23, 42, 0.97)) !important;
    color: #38bdf8 !important;
    border-color: rgba(56, 189, 248, 0.45) !important;
  }
  .viva-room-root .viva-wave {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 18px;
  }
  .viva-room-root .viva-wave span {
    width: 3px;
    height: 6px;
    border-radius: 999px;
    background: #38bdf8;
    animation: vivaWaveBar 0.9s ease-in-out infinite;
  }
  .viva-room-root .viva-wave span:nth-child(2) { animation-delay: 0.15s; }
  .viva-room-root .viva-wave span:nth-child(3) { animation-delay: 0.3s; }
  .viva-room-root .viva-wave span:nth-child(4) { animation-delay: 0.45s; }
  .viva-room-root .custom-guidelines-input {
    background-color: #0b1220 !important;
    color: #f8fafc !important;
    border: 1px solid rgba(148, 163, 184, 0.22) !important;
    border-radius: 16px !important;
    padding: 14px 16px !important;
    font-size: 15px !important;
    line-height: 1.6 !important;
    resize: vertical;
    transition: border-color 150ms ease, box-shadow 150ms ease;
  }
  .viva-room-root .custom-guidelines-input:focus {
    border-color: #38bdf8 !important;
    box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.18) !important;
    outline: none !important;
  }
  .viva-room-root .custom-guidelines-input::placeholder {
    color: #94a3b8 !important;
  }
  @keyframes vivaPulseRing {
    0% { box-shadow: 0 0 0 0 rgba(56, 189, 248, 0.4), 0 18px 32px rgba(0, 0, 0, 0.34); }
    70% { box-shadow: 0 0 0 18px rgba(56, 189, 248, 0), 0 18px 32px rgba(0, 0, 0, 0.34); }
    100% { box-shadow: 0 0 0 0 rgba(56, 189, 248, 0), 0 18px 32px rgba(0, 0, 0, 0.34); }
  }
  @keyframes vivaWaveBar {
    0%, 100% { height: 5px; opacity: 0.55; }
    50% { height: 17px; opacity: 1; }
  }
  @media (prefers-reduced-motion: reduce) {
    .viva-room-root *,
    .viva-room-root *::before,
    .viva-room-root *::after {
      transition: none !important;
      animation: none !important;
    }
  }
`

export default function VivaRoom({
  questions = practiceQuestionBank.slice(0, 5),
  initialQuestionIndex = 0,
  studentId = null,
  documentIds = [],
  elapsedLabel = null,
  onComplete,
}) {
  const { user } = useContext(AuthContext) || {}
  const effectiveStudentId = studentId || user?.student_id || user?.id || null

  const [currentIndex, setCurrentIndex] = useState(initialQuestionIndex || 0)
  const [voiceState, setVoiceState] = useState('idle') // idle | speaking | listening | ready
  const [answersByIndex, setAnswersByIndex] = useState({})
  const [liveAnswer, setLiveAnswer] = useState('')
  const [interimHint, setInterimHint] = useState('')
  const [voiceError, setVoiceError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [voices, setVoices] = useState([])
  const [standaloneSummary, setStandaloneSummary] = useState(null)
  const [standaloneSyncStatus, setStandaloneSyncStatus] = useState(null)
  const [internalSeconds, setInternalSeconds] = useState(0)
  const [liveSession, setLiveSession] = useState(null)
  const [wsEvaluating, setWsEvaluating] = useState(false)
  const [wsLastFeedback, setWsLastFeedback] = useState(null)
  const [wsStatusHint, setWsStatusHint] = useState('')
  const [wsAnsweredCount, setWsAnsweredCount] = useState(0)

  const recognitionRef = useRef(null)
  const recognitionRunIdRef = useRef(0)
  const baseAnswerRef = useRef('')
  const latestAnswerRef = useRef('')
  const answerInputRef = useRef(null)
  const wsRef = useRef(null)
  const wsExchangesRef = useRef([])
  const audioPlayerRef = useRef(null)
  const mediaRecorderRef = useRef(null)
  const mediaStreamRef = useRef(null)
  const recordedChunksRef = useRef([])
  const recordedAudioRef = useRef({ base64: '', filename: 'answer.webm' })
  const onCompleteRef = useRef(onComplete)
  const internalSecondsRef = useRef(0)
  const liveSessionRef = useRef(null)
  const wsEndingRef = useRef(false)
  const wsFinalizedRef = useRef(false)
  const endFallbackTimerRef = useRef(null)
  const fallbackEndRef = useRef(null)

  useEffect(() => {
    onCompleteRef.current = onComplete
  }, [onComplete])

  useEffect(() => {
    internalSecondsRef.current = internalSeconds
  }, [internalSeconds])

  useEffect(() => {
    liveSessionRef.current = liveSession
  }, [liveSession])

  const isWsLive = liveSession?.mode === 'ws' && liveSession?.connected
  const activeQuestionObj = isWsLive
    ? {
        id: `ws-q-${liveSession.currentNumber || 1}`,
        question: liveSession.questionText || questions[0]?.question || '',
        category: liveSession.topic || 'General',
        topic: liveSession.topic || 'General',
        subjectName:
          questions?.[0]?.subjectName || liveSession.topic || 'Viva Session',
        sourceLabel: 'Live AI Examiner',
        audioBase64: liveSession.audioBase64 || null,
      }
    : questions[currentIndex] || null
  const currentQuestion = activeQuestionObj

  useEffect(() => {
    if (elapsedLabel !== null || standaloneSummary) return undefined
    const id = window.setInterval(() => {
      setInternalSeconds((prev) => prev + 1)
    }, 1000)
    return () => window.clearInterval(id)
  }, [elapsedLabel, standaloneSummary])

  useEffect(() => {
    if (!('speechSynthesis' in window)) return undefined

    const loadVoices = () => {
      setVoices(window.speechSynthesis.getVoices())
    }

    loadVoices()
    window.speechSynthesis.onvoiceschanged = loadVoices

    return () => {
      window.speechSynthesis.onvoiceschanged = null
      window.speechSynthesis.cancel()
    }
  }, [])

  const stopAudioPlayback = useCallback(() => {
    if (audioPlayerRef.current) {
      try {
        audioPlayerRef.current.pause()
        audioPlayerRef.current.src = ''
      } catch {
        // ignore audio cleanup error
      }
      audioPlayerRef.current = null
    }
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel()
    }
  }, [])

  const stopMediaRecorderSilently = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop()
      } catch {
        // ignore recorder stop error
      }
    }
    mediaRecorderRef.current = null
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop())
      mediaStreamRef.current = null
    }
  }, [])

  const stopRecognitionSilently = useCallback(() => {
    recognitionRunIdRef.current += 1
    const active = recognitionRef.current
    if (active) {
      active.onresult = null
      active.onerror = null
      active.onend = null
      try {
        active.stop()
      } catch {
        // ignore already stopped
      }
      recognitionRef.current = null
    }
    stopMediaRecorderSilently()
    baseAnswerRef.current = latestAnswerRef.current.trim()
    setInterimHint('')
  }, [stopMediaRecorderSilently])

  useEffect(() => {
    return () => {
      if (endFallbackTimerRef.current) {
        window.clearTimeout(endFallbackTimerRef.current)
        endFallbackTimerRef.current = null
      }
      stopRecognitionSilently()
      stopAudioPlayback()
      if (wsRef.current) {
        try {
          wsRef.current.close(1000, 'Unmount')
        } catch {
          // ignore ws close
        }
        wsRef.current = null
      }
    }
  }, [stopAudioPlayback, stopRecognitionSilently])

  const syncStandaloneProgress = useCallback(
    async (entries, { alreadyPersisted = false } = {}) => {
      if (!entries || entries.length === 0) {
        setStandaloneSyncStatus(null)
        return
      }
      if (!effectiveStudentId) {
        setStandaloneSyncStatus('unauthenticated')
        return
      }

      const completedAtMs = Date.now()
      const startedAtMs = Math.max(
        0,
        completedAtMs - internalSecondsRef.current * 1000
      )
      const primaryTopic =
        entries[0]?.subjectName || entries[0]?.category || 'Viva Practice'

      let sessionSaved = alreadyPersisted
      if (!alreadyPersisted) {
        try {
          const completeResp = await authFetch(`${FASTAPI_URL}/api/v1/viva/complete`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              student_id: effectiveStudentId,
              topic: primaryTopic,
              started_at_ms: startedAtMs,
              completed_at_ms: completedAtMs,
              exchanges: entries.map((item) => ({
                question_number: item.questionNumber,
                question: item.examinerText,
                answer: item.studentText,
                topic: item.category,
                subject: item.subjectName,
                expected_answer: item.expectedAnswer,
                evaluation: item.evaluation,
              })),
            }),
          })
          sessionSaved = completeResp.ok
        } catch {
          sessionSaved = false
        }
      }

      let masterySavedCount = 0
      for (const item of entries) {
        try {
          const masteryResp = await authFetch(`${FASTAPI_URL}/api/v1/mastery/update`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              student_id: effectiveStudentId,
              subject: item.subjectName || 'General',
              topic: item.category || 'General',
              is_correct: Boolean(item.isCorrect),
            }),
          })
          if (masteryResp.ok) {
            masterySavedCount += 1
          }
        } catch {
          // Continue remaining updates
        }
      }

      if (sessionSaved && masterySavedCount > 0) {
        setStandaloneSyncStatus('saved')
      } else if (sessionSaved || masterySavedCount > 0) {
        setStandaloneSyncStatus('partial')
      } else {
        setStandaloneSyncStatus('error')
      }
    },
    [effectiveStudentId]
  )

  const speakWithBrowserTTS = useCallback(
    (textToSpeak) => {
      if (!textToSpeak || !('speechSynthesis' in window)) {
        setVoiceState('ready')
        return
      }
      try {
        window.speechSynthesis.cancel()
        setVoiceError('')
        setVoiceState('speaking')

        const utterance = new SpeechSynthesisUtterance(textToSpeak)
        utterance.lang = 'en-US'
        utterance.rate = 0.94
        utterance.pitch = 1
        utterance.volume = 1

        const available = window.speechSynthesis.getVoices() || voices
        const englishVoices = available.filter((v) =>
          v.lang?.toLowerCase().startsWith('en')
        )
        const chosen =
          englishVoices.find((v) =>
            /google|natural|microsoft|samantha|zira|david/i.test(v.name)
          ) ||
          englishVoices[0] ||
          available[0]
        if (chosen) utterance.voice = chosen

        utterance.onstart = () => setVoiceState('speaking')
        utterance.onend = () => setVoiceState('ready')
        utterance.onerror = () => setVoiceState('ready')

        window.speechSynthesis.resume()
        window.speechSynthesis.speak(utterance)
      } catch {
        setVoiceState('ready')
      }
    },
    [voices]
  )

  const playServerAudioOrSpeech = useCallback(
    (textToSpeak, audioBase64 = null) => {
      stopAudioPlayback()
      if (audioBase64) {
        try {
          const audio = new Audio(`data:audio/mp3;base64,${audioBase64}`)
          audioPlayerRef.current = audio
          setVoiceState('speaking')
          audio.onended = () => {
            audioPlayerRef.current = null
            setVoiceState('ready')
          }
          audio.onerror = () => {
            audioPlayerRef.current = null
            speakWithBrowserTTS(textToSpeak)
          }
          audio.play().catch(() => {
            audioPlayerRef.current = null
            setVoiceState('ready')
          })
          return
        } catch {
          // Fall back to browser speechSynthesis
        }
      }
      speakWithBrowserTTS(textToSpeak)
    },
    [speakWithBrowserTTS, stopAudioPlayback]
  )

  const finalizeSessionWithTranscript = useCallback(
    (rawTranscript, defaultSubject = '', defaultTopic = '', { alreadyPersisted = false } = {}) => {
      if (wsFinalizedRef.current) return
      wsFinalizedRef.current = true
      if (endFallbackTimerRef.current) {
        window.clearTimeout(endFallbackTimerRef.current)
        endFallbackTimerRef.current = null
      }

      const normalized = normalizeWsTranscript(rawTranscript, defaultSubject, defaultTopic)
      const summary = computeVivaResultsSummary(normalized)
      setIsSubmitting(false)
      setWsEvaluating(false)

      if (typeof onCompleteRef.current === 'function') {
        onCompleteRef.current(summary)
      } else {
        setStandaloneSummary(summary)
        syncStandaloneProgress(normalized, { alreadyPersisted })
      }
    },
    [syncStandaloneProgress]
  )

  const runFallbackEvaluationAndComplete = useCallback(
    async (explicitAnswersMap = null) => {
      stopRecognitionSilently()
      stopAudioPlayback()
      setIsSubmitting(true)
      setVoiceError('')

      const effectiveAnswers = explicitAnswersMap || {
        ...answersByIndex,
        ...(currentQuestion ? { [currentIndex]: latestAnswerRef.current.trim() } : {}),
      }

      const entries = await Promise.all(
        (Array.isArray(questions) ? questions : []).map(async (q, idx) => {
          const rawAns = String(effectiveAnswers[idx] ?? '').trim()
          const studentText = rawAns || 'No answer provided.'
          const expectedAnswer = getExpectedAnswer(q)

          let evaluation = null
          if (rawAns) {
            try {
              const resp = await authFetch(`${FASTAPI_URL}/api/v1/viva/evaluate`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  question: q.question,
                  answer: studentText,
                  expected_answer: expectedAnswer,
                  topic: q.category || q.topic || 'General',
                  subject: q.subjectName || 'General',
                }),
              })
              if (resp.ok) {
                evaluation = await resp.json()
              }
            } catch {
              // Fall back to local evaluator below
            }
          }

          if (!evaluation) {
            evaluation = evaluateLocallyFallback(q, studentText)
          }

          const score = Number(evaluation.score ?? (evaluation.is_correct ? 8 : 2))
          const maxScore = Number(evaluation.max_score ?? 10)
          const isCorrect =
            typeof evaluation.is_correct === 'boolean'
              ? evaluation.is_correct
              : score >= 7

          return {
            id: q.id || `q-${idx + 1}`,
            questionNumber: idx + 1,
            questionPreview: q.question,
            examinerText: q.question,
            studentText,
            subjectName: q.subjectName || 'General',
            category: q.category || q.topic || 'General',
            sourceLabel: q.sourceLabel || 'Practice Bank',
            expectedAnswer: evaluation.expected_answer || expectedAnswer,
            score,
            maxScore,
            verdict:
              evaluation.verdict || (isCorrect ? 'correct' : 'incorrect'),
            isCorrect,
            feedback: evaluation.feedback || '',
            strengths: evaluation.strengths || [],
            areasToImprove: evaluation.areas_to_improve || [],
            missingConcepts: evaluation.missing_concepts || [],
            evaluation,
          }
        })
      )

      const summary = computeVivaResultsSummary(entries)
      setIsSubmitting(false)

      if (typeof onCompleteRef.current === 'function') {
        onCompleteRef.current(summary)
      } else {
        setStandaloneSummary(summary)
        syncStandaloneProgress(entries)
      }
    },
    [
      answersByIndex,
      currentIndex,
      currentQuestion,
      questions,
      stopAudioPlayback,
      stopRecognitionSilently,
      syncStandaloneProgress,
    ]
  )

  useEffect(() => {
    fallbackEndRef.current = runFallbackEvaluationAndComplete
  }, [runFallbackEvaluationAndComplete])

  // Connect to /api/v1/viva/start + WS /api/v1/viva/ws/{session_id} for adaptive live sessions
  useEffect(() => {
    const token = getAuthToken()
    if (!effectiveStudentId || !token) return undefined

    let cancelled = false
    const maxQuestions = Math.max(
      1,
      Math.min(Array.isArray(questions) && questions.length ? questions.length : 5, 10)
    )
    const defaultSubject =
      questions?.[0]?.subjectName && questions[0].subjectName !== 'General'
        ? questions[0].subjectName
        : undefined
    const defaultTopic =
      defaultSubject ||
      (questions?.[0]?.category && questions[0].category !== 'General'
        ? questions[0].category
        : undefined)

    ;(async () => {
      try {
        const res = await authFetch(`${FASTAPI_URL}/api/v1/viva/start`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            student_id: effectiveStudentId,
            document_ids:
              Array.isArray(documentIds) && documentIds.length ? documentIds : undefined,
            topic: defaultTopic,
            max_questions: maxQuestions,
          }),
        })
        const data = await res.json().catch(() => ({}))
        if (cancelled) return
        if (!res.ok || !data?.session_id) {
          setLiveSession({ mode: 'fallback' })
          return
        }

        const wsBase = FASTAPI_URL.replace(/^http:/i, 'ws:')
          .replace(/^https:/i, 'wss:')
          .replace(/\/+$/, '')
        const wsUrl = `${wsBase}/api/v1/viva/ws/${encodeURIComponent(
          data.session_id
        )}?token=${encodeURIComponent(token)}`

        wsExchangesRef.current = []
        wsEndingRef.current = false
        wsFinalizedRef.current = false
        setWsAnsweredCount(0)
        const ws = new WebSocket(wsUrl)
        wsRef.current = ws

        ws.onopen = () => {
          if (cancelled) {
            ws.close(1000)
            return
          }
          const initialQ = data.question?.question || ''
          setLiveSession({
            mode: 'ws',
            connected: true,
            sessionId: data.session_id,
            maxQuestions,
            currentNumber: data.question_number || 1,
            questionText: initialQ,
            topic: data.question?.topic || defaultTopic || 'General',
            audioBase64: null,
          })
          if (initialQ) {
            playServerAudioOrSpeech(initialQ, null)
          }
        }

        ws.onmessage = async (event) => {
          if (cancelled) return
          let msg
          try {
            msg = JSON.parse(event.data)
          } catch {
            return
          }

          if (msg.type === 'question') {
            latestAnswerRef.current = ''
            baseAnswerRef.current = ''
            recordedAudioRef.current = { base64: '', filename: 'answer.webm' }
            setLiveAnswer('')
            setInterimHint('')
            setWsEvaluating(false)
            setWsStatusHint('')
            const qText = msg.question || ''
            setLiveSession((prev) => ({
              ...(prev || {}),
              mode: 'ws',
              connected: true,
              currentNumber: msg.question_number || (prev?.currentNumber || 1) + 1,
              maxQuestions: msg.max_questions || prev?.maxQuestions || maxQuestions,
              questionText: qText,
              topic: msg.topic || prev?.topic || defaultTopic || 'General',
              audioBase64: msg.audio_base64 || null,
            }))
            if (qText) {
              playServerAudioOrSpeech(qText, msg.audio_base64 || null)
            }
          } else if (msg.type === 'status') {
            setWsStatusHint(msg.message || '')
          } else if (msg.type === 'evaluation') {
            setWsEvaluating(false)
            setWsStatusHint('')
            setWsLastFeedback(msg)
            setWsAnsweredCount((prev) => prev + 1)
            wsExchangesRef.current.push({
              question_number: msg.question_number || wsExchangesRef.current.length + 1,
              question: msg.question || liveSessionRef.current?.questionText || '',
              answer: msg.answer || latestAnswerRef.current.trim() || 'No answer provided.',
              topic: msg.topic || liveSessionRef.current?.topic || defaultTopic || 'General',
              evaluation: msg,
            })
            if (msg.audio_base64) {
              playServerAudioOrSpeech(msg.feedback || '', msg.audio_base64)
            }
          } else if (msg.type === 'session_ended' || msg.type === 'completed') {
            setWsEvaluating(false)
            setWsStatusHint('')
            const transcript =
              Array.isArray(msg.transcript) && msg.transcript.length
                ? msg.transcript
                : wsExchangesRef.current
            finalizeSessionWithTranscript(transcript, defaultSubject, defaultTopic, {
              alreadyPersisted: true,
            })
          } else if (msg.type === 'error') {
            setWsEvaluating(false)
            setWsStatusHint('')
            setVoiceError(msg.message || 'Live examiner encountered an error.')
          }
        }

        ws.onerror = () => {
          if (!cancelled && !wsEndingRef.current && !wsFinalizedRef.current) {
            setLiveSession((prev) =>
              prev?.mode === 'ws' ? { ...prev, connected: false, mode: 'fallback' } : { mode: 'fallback' }
            )
          }
        }

        ws.onclose = () => {
          if (cancelled) return
          if (wsEndingRef.current && !wsFinalizedRef.current) {
            finalizeSessionWithTranscript(
              wsExchangesRef.current,
              defaultSubject,
              defaultTopic,
              { alreadyPersisted: false }
            )
          } else {
            setLiveSession((prev) =>
              prev?.mode === 'ws' ? { ...prev, connected: false } : prev
            )
          }
        }
      } catch {
        if (!cancelled) {
          setLiveSession({ mode: 'fallback' })
        }
      }
    })()

    return () => {
      cancelled = true
      if (wsRef.current) {
        try {
          wsRef.current.close(1000, 'Cleanup')
        } catch {
          // ignore
        }
        wsRef.current = null
      }
    }
  }, [documentIds, effectiveStudentId, finalizeSessionWithTranscript, playServerAudioOrSpeech, questions])

  useEffect(() => {
    if (isWsLive) return
    stopRecognitionSilently()
    const savedAnswer = answersByIndex[currentIndex] || ''
    baseAnswerRef.current = savedAnswer
    latestAnswerRef.current = savedAnswer
    setLiveAnswer(savedAnswer)
    setInterimHint('')
    setVoiceError('')
    setVoiceState('idle')
  }, [answersByIndex, currentIndex, isWsLive, stopRecognitionSilently])

  const startVoiceRecording = () => {
    setVoiceError('')
    stopAudioPlayback()

    const SpeechRecognition =
      window.SpeechRecognition || window.webkitSpeechRecognition

    if (!SpeechRecognition) {
      setVoiceError(
        'Voice input is not supported in this browser. Type your answer directly below.'
      )
      setVoiceState('ready')
      answerInputRef.current?.focus()
      return
    }

    stopRecognitionSilently()

    const runId = recognitionRunIdRef.current
    const initialText = latestAnswerRef.current.trim()
    baseAnswerRef.current = initialText
    recordedChunksRef.current = []
    recordedAudioRef.current = { base64: '', filename: 'answer.webm' }

    if (navigator.mediaDevices?.getUserMedia && typeof window.MediaRecorder === 'function') {
      navigator.mediaDevices
        .getUserMedia({ audio: true })
        .then((stream) => {
          if (recognitionRunIdRef.current !== runId) {
            stream.getTracks().forEach((t) => t.stop())
            return
          }
          mediaStreamRef.current = stream
          const recorder = new MediaRecorder(stream)
          mediaRecorderRef.current = recorder
          recorder.ondataavailable = (e) => {
            if (e.data && e.data.size > 0) {
              recordedChunksRef.current.push(e.data)
            }
          }
          recorder.onstop = () => {
            const blob = new Blob(recordedChunksRef.current, {
              type: recorder.mimeType || 'audio/webm',
            })
            if (blob.size > 0) {
              const reader = new FileReader()
              reader.onloadend = () => {
                const resStr = String(reader.result || '')
                const b64 = resStr.includes(',') ? resStr.split(',')[1] : resStr
                recordedAudioRef.current = {
                  base64: b64,
                  filename: 'answer.webm',
                }
              }
              reader.readAsDataURL(blob)
            }
          }
          recorder.start()
        })
        .catch(() => {
          // SpeechRecognition can still work independently
        })
    }

    const recognition = new SpeechRecognition()
    recognition.lang = 'en-US'
    recognition.interimResults = true
    recognition.continuous = true
    recognitionRef.current = recognition

    let finalTranscript = initialText

    recognition.onstart = () => {
      if (recognitionRunIdRef.current !== runId) return
      setVoiceState('listening')
    }

    recognition.onresult = (event) => {
      if (recognitionRunIdRef.current !== runId) return
      let interim = ''
      let newFinal = ''

      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const transcript = event.results[i][0]?.transcript || ''
        if (event.results[i].isFinal) {
          newFinal += `${transcript} `
        } else {
          interim += transcript
        }
      }

      if (newFinal.trim()) {
        finalTranscript = `${finalTranscript} ${newFinal.trim()}`.trim()
        baseAnswerRef.current = finalTranscript
        latestAnswerRef.current = finalTranscript
        setLiveAnswer(finalTranscript)
        if (!isWsLive) {
          setAnswersByIndex((prev) => ({
            ...prev,
            [currentIndex]: finalTranscript,
          }))
        }
      }

      setInterimHint(interim.trim())
    }

    recognition.onerror = (event) => {
      if (recognitionRunIdRef.current !== runId) return
      if (event.error === 'not-allowed') {
        setVoiceError(
          'Microphone permission denied. Allow microphone access or type your answer below.'
        )
      } else if (event.error !== 'no-speech' && event.error !== 'aborted') {
        setVoiceError(`Voice recognition error (${event.error}). You can type your answer below.`)
      }
      setVoiceState('ready')
    }

    recognition.onend = () => {
      if (recognitionRunIdRef.current !== runId) return
      setInterimHint('')
      setVoiceState((prev) => (prev === 'listening' ? 'ready' : prev))
    }

    try {
      recognition.start()
    } catch {
      setVoiceError('Unable to start microphone. Type your answer directly below.')
      setVoiceState('ready')
    }
  }

  const handleMicToggle = () => {
    if (voiceState === 'listening') {
      stopRecognitionSilently()
      setVoiceState('ready')
    } else {
      startVoiceRecording()
    }
  }

  const handleAnswerChange = (e) => {
    const val = e.target.value
    baseAnswerRef.current = val
    latestAnswerRef.current = val
    setLiveAnswer(val)
    if (!isWsLive) {
      setAnswersByIndex((prev) => ({
        ...prev,
        [currentIndex]: val,
      }))
    }
  }

  const handleWsSubmitAnswer = () => {
    if (!isWsLive || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      return
    }
    stopRecognitionSilently()
    stopAudioPlayback()

    const trimmed = latestAnswerRef.current.trim() || 'No answer provided.'
    setWsEvaluating(true)
    setWsStatusHint('Evaluating your response...')
    setVoiceState('idle')

    const payload = {
      type: 'answer',
      answer: trimmed,
    }
    if (recordedAudioRef.current?.base64) {
      payload.audio_base64 = recordedAudioRef.current.base64
      payload.audio_filename = recordedAudioRef.current.filename || 'answer.webm'
    }

    wsRef.current.send(JSON.stringify(payload))
  }

  const handleFinishSession = () => {
    stopRecognitionSilently()
    stopAudioPlayback()

    if (isWsLive && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsEndingRef.current = true
      setIsSubmitting(true)
      setWsEvaluating(true)
      setWsStatusHint('Finalizing your Viva evaluation...')
      wsRef.current.send(JSON.stringify({ type: 'end_session' }))

      if (endFallbackTimerRef.current) {
        window.clearTimeout(endFallbackTimerRef.current)
      }
      endFallbackTimerRef.current = window.setTimeout(() => {
        if (!wsFinalizedRef.current) {
          const defaultSubject =
            questions?.[0]?.subjectName && questions[0].subjectName !== 'General'
              ? questions[0].subjectName
              : ''
          const defaultTopic =
            defaultSubject ||
            (questions?.[0]?.category && questions[0].category !== 'General'
              ? questions[0].category
              : '')
          finalizeSessionWithTranscript(
            wsExchangesRef.current,
            defaultSubject,
            defaultTopic,
            { alreadyPersisted: false }
          )
        }
      }, 4500)
      return
    }

    if (typeof fallbackEndRef.current === 'function') {
      fallbackEndRef.current()
    }
  }

  const totalQuestions = isWsLive
    ? liveSession.maxQuestions || questions.length || 5
    : questions.length

  const displayNumber = isWsLive
    ? liveSession.currentNumber || 1
    : currentIndex + 1

  const answeredCount = isWsLive
    ? wsAnsweredCount
    : Object.values(answersByIndex).filter((val) => String(val || '').trim().length > 0)
        .length

  const progressPct = totalQuestions
    ? Math.min(100, Math.round((displayNumber / totalQuestions) * 100))
    : 0

  const combinedAnswerText = useMemo(() => {
    const base = liveAnswer.trim()
    const interim = interimHint.trim()
    if (base && interim) return `${base} ${interim}`
    return base || interim
  }, [liveAnswer, interimHint])

  if (standaloneSummary) {
    return (
      <div className="viva-room-root">
        <style>{LOCAL_VIVA_STYLES}</style>
        <VivaResultsView
          summary={standaloneSummary}
          syncStatus={standaloneSyncStatus}
          onRetake={() => {
            setStandaloneSummary(null)
            setStandaloneSyncStatus(null)
            setAnswersByIndex({})
            setLiveAnswer('')
            setInterimHint('')
            setCurrentIndex(0)
            setWsLastFeedback(null)
            setWsAnsweredCount(0)
            wsExchangesRef.current = []
            wsEndingRef.current = false
            wsFinalizedRef.current = false
          }}
        />
      </div>
    )
  }

  if (!currentQuestion) {
    return (
      <div className="viva-room-root">
        <style>{LOCAL_VIVA_STYLES}</style>
        <Card className="panel-surface p-5 text-center">
          <h4 className="text-light">No Viva questions available</h4>
          <p className="text-secondary mb-0">
            Please return to setup and generate Viva questions again.
          </p>
        </Card>
      </div>
    )
  }

  const isLastQuestion = !isWsLive && currentIndex >= questions.length - 1

  return (
    <div className="viva-room-root">
      <style>{LOCAL_VIVA_STYLES}</style>

      <Card className="hero-shell p-4 p-md-5 mb-4">
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
          <div className="d-flex flex-wrap align-items-center gap-2">
            <Badge className="summary-badge px-3 py-2">
              Question {displayNumber} of {totalQuestions}
            </Badge>
            <Badge className="summary-badge px-3 py-2">
              {currentQuestion.category || 'General'}
            </Badge>
            <Badge className="summary-badge px-3 py-2">
              {isWsLive ? 'Live AI Examiner' : currentQuestion.sourceLabel || 'Practice Bank'}
            </Badge>
          </div>

          <div className="d-flex flex-wrap align-items-center gap-2">
            <Badge className="summary-badge px-3 py-2">
              Answered: {answeredCount} / {totalQuestions}
            </Badge>
            <Badge className="summary-badge px-3 py-2">
              Time: {elapsedLabel || formatTimer(internalSeconds)}
            </Badge>
          </div>
        </div>

        <ProgressBar now={progressPct} className="mb-3" style={{ height: '8px' }} />

        {!isWsLive && questions.length > 1 && (
          <div className="d-flex flex-wrap gap-2 mb-3">
            {questions.map((q, idx) => {
              const hasAns = Boolean(String(answersByIndex[idx] || '').trim())
              const isActive = idx === currentIndex
              return (
                <button
                  key={q.id || idx}
                  type="button"
                  className={`vr-q-pill ${hasAns ? 'answered' : ''} ${isActive ? 'active' : ''}`}
                  onClick={() => setCurrentIndex(idx)}
                  disabled={isSubmitting}
                >
                  <span>Q{idx + 1}</span>
                  {hasAns && <span>✓</span>}
                </button>
              )
            })}
          </div>
        )}

        <h2 className="fw-bold text-light mb-0" style={{ fontSize: '26px', lineHeight: 1.35 }}>
          {currentQuestion.question}
        </h2>
      </Card>

      <Row className="g-4 mb-4">
        <Col lg={5}>
          <Card className="panel-surface p-4 h-100">
            <div className="d-flex flex-column align-items-center text-center justify-content-between h-100 gap-3">
              <div>
                <div className="text-info small fw-semibold text-uppercase mb-1">
                  Examiner Voice &amp; Mic
                </div>
                <div className="text-secondary small">
                  {voiceState === 'speaking'
                    ? 'Examiner is speaking...'
                    : voiceState === 'listening'
                      ? 'Listening to your answer...'
                      : 'Click the mic to speak or type below'}
                </div>
              </div>

              <div className="mic-wrap" style={{ width: '112px', height: '112px' }}>
                <Button
                  type="button"
                  onClick={handleMicToggle}
                  disabled={isSubmitting || wsEvaluating}
                  className={`mic-button ${voiceState}`}
                  style={{ width: '96px', height: '96px', fontSize: '28px' }}
                  aria-label={voiceState === 'listening' ? 'Stop recording' : 'Start voice answer'}
                >
                  {voiceState === 'listening' ? '⏹' : '🎤'}
                </Button>
              </div>

              {voiceState === 'speaking' && (
                <div className="viva-wave" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                  <span />
                </div>
              )}

              <div className="d-flex flex-wrap justify-content-center gap-2 w-100">
                <Button
                  type="button"
                  variant="outline-info"
                  size="sm"
                  onClick={() =>
                    playServerAudioOrSpeech(
                      currentQuestion.question,
                      currentQuestion.audioBase64 || null
                    )
                  }
                  disabled={isSubmitting || wsEvaluating}
                >
                  🔊 Replay Question
                </Button>
                {voiceState === 'speaking' && (
                  <Button
                    type="button"
                    variant="outline-secondary"
                    size="sm"
                    onClick={() => {
                      stopAudioPlayback()
                      setVoiceState('ready')
                    }}
                  >
                    Mute
                  </Button>
                )}
              </div>
            </div>
          </Card>
        </Col>

        <Col lg={7}>
          <Card className="panel-surface p-4 h-100">
            <Form.Group className="h-100 d-flex flex-column">
              <div className="d-flex justify-content-between align-items-center mb-2">
                <Form.Label className="fw-semibold text-light mb-0">
                  Your Answer
                </Form.Label>
                {interimHint && (
                  <span className="small text-info">Hearing: &ldquo;{interimHint}&rdquo;</span>
                )}
              </div>

              <Form.Control
                ref={answerInputRef}
                as="textarea"
                rows={5}
                className="custom-guidelines-input flex-grow-1"
                placeholder="Speak using the microphone or type your explanation here..."
                value={combinedAnswerText}
                onChange={handleAnswerChange}
                disabled={isSubmitting || wsEvaluating}
              />

              {voiceError && (
                <div className="alert alert-warning mt-3 mb-0 py-2 px-3 small" role="alert">
                  {voiceError}
                </div>
              )}

              {(wsEvaluating || wsStatusHint) && (
                <div className="d-flex align-items-center gap-2 mt-3 text-info small">
                  <Spinner animation="border" size="sm" />
                  <span>{wsStatusHint || 'Evaluating your response...'}</span>
                </div>
              )}

              {wsLastFeedback && !wsEvaluating && (
                <div className="mt-3 p-3 rounded-3" style={{ background: 'rgba(15, 23, 42, 0.72)', border: '1px solid rgba(148, 163, 184, 0.18)' }}>
                  <div className="d-flex justify-content-between align-items-center mb-1">
                    <span className="small fw-semibold text-info">Latest Examiner Feedback</span>
                    <Badge className={wsLastFeedback.is_correct ? 'bg-success' : 'bg-warning'}>
                      Score: {wsLastFeedback.score ?? 0}/{wsLastFeedback.max_score ?? 10}
                    </Badge>
                  </div>
                  <div className="small text-light">
                    {wsLastFeedback.feedback || 'Response recorded.'}
                  </div>
                </div>
              )}
            </Form.Group>
          </Card>
        </Col>
      </Row>

      <Card className="panel-surface p-3 p-md-4">
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-3">
          <div className="d-flex flex-wrap gap-2">
            {!isWsLive && (
              <>
                <Button
                  type="button"
                  variant="outline-secondary"
                  className="text-light"
                  onClick={() => setCurrentIndex((prev) => Math.max(0, prev - 1))}
                  disabled={currentIndex === 0 || isSubmitting}
                >
                  ← Previous
                </Button>
                {!isLastQuestion && (
                  <Button
                    type="button"
                    variant="primary"
                    onClick={() =>
                      setCurrentIndex((prev) => Math.min(questions.length - 1, prev + 1))
                    }
                    disabled={isSubmitting}
                  >
                    Next Question →
                  </Button>
                )}
              </>
            )}

            {isWsLive && (
              <Button
                type="button"
                variant="primary"
                onClick={handleWsSubmitAnswer}
                disabled={isSubmitting || wsEvaluating}
              >
                {wsEvaluating ? 'Evaluating...' : 'Submit Answer →'}
              </Button>
            )}
          </div>

          <Button
            type="button"
            variant="success"
            onClick={handleFinishSession}
            disabled={isSubmitting || wsEvaluating}
          >
            {isSubmitting ? (
              <>
                <Spinner animation="border" size="sm" className="me-2" />
                Evaluating Viva...
              </>
            ) : (
              'Finish & View Results'
            )}
          </Button>
        </div>
      </Card>
    </div>
  )
}