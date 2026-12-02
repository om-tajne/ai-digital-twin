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
    background: linear-gradient(180deg, rgba(30, 41, 59, 0.96), rgba(15, 23, 42, 0.98));
    border: 1px solid rgba(148, 163, 184, 0.16);
    border-radius: 24px;
    box-shadow: 0 24px 64px rgba(0, 0, 0, 0.36);
  }
  .viva-room-root .summary-badge,
  .viva-room-root .badge {
    border: 1px solid rgba(148, 163, 184, 0.22) !important;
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

  const stopRecognitionSilently = () => {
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
  }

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
  }, [stopAudioPlayback, stopMediaRecorderSilently]) // eslint-disable-line react-hooks/exhaustive-deps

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
          setLiveSession({
            mode: 'ws',
            connected: true,
            sessionId: data.session_id,
            maxQuestions,
            currentNumber: data.question_number || 1,
            questionText: data.question?.question || '',
            topic: data.question?.topic || defaultTopic || 'General',
            audioBase64: null,
          })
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
            setVoiceError('')
            setLiveSession((prev) => ({
              ...(prev || {}),
              mode: 'ws',
              connected: true,
              currentNumber: msg.question_number || (prev?.currentNumber || 1),
              questionText: msg.question || '',
              topic: msg.topic || prev?.topic || 'General',
              audioBase64: msg.audio_base64 || null,
            }))
            playServerAudioOrSpeech(msg.question, msg.audio_base64)
          } else if (msg.type === 'audio_received') {
            setWsEvaluating(true)
            setWsStatusHint(msg.message || 'Audio received. Transcribing with Gemini STT...')
          } else if (msg.type === 'transcript_ready') {
            const transcribed = String(msg.text || '').trim()
            latestAnswerRef.current = transcribed
            baseAnswerRef.current = transcribed
            setLiveAnswer(transcribed)
            setWsStatusHint('Transcript captured — evaluating answer...')
          } else if (msg.type === 'evaluation_started') {
            setWsEvaluating(true)
            setWsStatusHint('Examiner is grading your answer...')
          } else if (msg.type === 'evaluation') {
            const ev = msg.evaluation || {}
            const entry = {
              id: `ws-${msg.question_number}-${Date.now()}`,
              questionNumber: msg.question_number || wsExchangesRef.current.length + 1,
              questionPreview: msg.question,
              examinerText: msg.question,
              studentText: msg.answer || 'No answer provided.',
              subjectName: defaultSubject || msg.topic || 'General',
              category: msg.topic || defaultTopic || 'General',
              sourceLabel: 'Live AI Examiner',
              expectedAnswer: ev.expected_answer || '',
              score: Number(ev.score ?? 0),
              maxScore: Number(ev.max_score ?? 10),
              verdict: ev.verdict || (ev.is_correct ? 'correct' : 'incorrect'),
              isCorrect: Boolean(ev.is_correct),
              feedback: ev.feedback || '',
              strengths: Array.isArray(ev.strengths) ? ev.strengths : [],
              areasToImprove: Array.isArray(ev.areas_to_improve)
                ? ev.areas_to_improve
                : [],
              missingConcepts: Array.isArray(ev.missing_concepts)
                ? ev.missing_concepts
                : [],
              evaluation: ev,
            }
            wsExchangesRef.current = [...wsExchangesRef.current, entry]
            setWsAnsweredCount(wsExchangesRef.current.length)
            setWsLastFeedback({
              questionNumber: entry.questionNumber,
              score: entry.score,
              maxScore: entry.maxScore,
              verdict: entry.verdict,
              feedback: entry.feedback,
            })
          } else if (
            msg.type === 'session_completed' ||
            msg.type === 'session_ended' ||
            msg.type === 'session_timeout'
          ) {
            if (wsFinalizedRef.current) return
            wsFinalizedRef.current = true
            wsEndingRef.current = false
            if (endFallbackTimerRef.current) {
              window.clearTimeout(endFallbackTimerRef.current)
              endFallbackTimerRef.current = null
            }
            setWsEvaluating(false)
            setWsStatusHint('')
            try {
              ws.close(1000, 'Completed')
            } catch {
              // ignore
            }
            wsRef.current = null
            const rawTranscript = Array.isArray(msg.transcript) ? msg.transcript : []
            const finalTranscript = rawTranscript.length
              ? normalizeWsTranscript(rawTranscript, defaultSubject, defaultTopic)
              : wsExchangesRef.current

            const isPersisted =
              msg.persisted !== undefined
                ? Boolean(msg.persisted)
                : finalTranscript.length > 0

            if (onCompleteRef.current) {
              onCompleteRef.current(finalTranscript, {
                alreadyPersisted: isPersisted,
                summary: msg.summary || null,
              })
            } else {
              await syncStandaloneProgress(finalTranscript, {
                alreadyPersisted: isPersisted,
              })
              setStandaloneSummary(finalTranscript)
            }
          } else if (msg.type === 'error') {
            if (wsEndingRef.current) {
              if (endFallbackTimerRef.current) {
                window.clearTimeout(endFallbackTimerRef.current)
                endFallbackTimerRef.current = null
              }
              await fallbackEndRef.current?.(latestAnswerRef.current.trim())
              return
            }
            setWsEvaluating(false)
            setWsStatusHint('')
            // If server audio STT failed but browser transcript exists, submit text cleanly
            if (
              ['STT_NOT_CONFIGURED', 'TRANSCRIPTION_FAILED', 'UNCLEAR_AUDIO'].includes(
                msg.code
              ) &&
              latestAnswerRef.current.trim() &&
              ws.readyState === WebSocket.OPEN
            ) {
              ws.send(
                JSON.stringify({
                  type: 'answer',
                  text: latestAnswerRef.current.trim(),
                })
              )
              setWsEvaluating(true)
              return
            }
            setVoiceError(msg.message || 'Examiner encountered an issue.')
          }
        }

        ws.onerror = () => {
          if (cancelled) return
          if (wsEndingRef.current && !wsFinalizedRef.current) {
            fallbackEndRef.current?.(latestAnswerRef.current.trim())
            return
          }
          if (wsExchangesRef.current.length === 0) {
            setLiveSession({ mode: 'fallback' })
          }
        }

        ws.onclose = () => {
          if (cancelled) return
          if (wsEndingRef.current && !wsFinalizedRef.current) {
            fallbackEndRef.current?.(latestAnswerRef.current.trim())
            return
          }
          setLiveSession((prev) =>
            prev?.mode === 'ws' ? { ...prev, connected: false } : prev
          )
        }
      } catch {
        if (!cancelled) {
          setLiveSession({ mode: 'fallback' })
        }
      }
    })()

    return () => {
      cancelled = true
      if (endFallbackTimerRef.current) {
        window.clearTimeout(endFallbackTimerRef.current)
        endFallbackTimerRef.current = null
      }
      if (wsRef.current) {
        try {
          wsRef.current.close(1000, 'Cleanup')
        } catch {
          // ignore
        }
        wsRef.current = null
      }
    }
  }, [effectiveStudentId]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (voiceState === 'listening' && answerInputRef.current) {
      answerInputRef.current.scrollTop = answerInputRef.current.scrollHeight
    }
  }, [liveAnswer, voiceState])

  const persistDraftForIndex = (index, text, existingMap = answersByIndex) => {
    const clean = String(text || '').trim()
    const next = { ...existingMap }
    if (clean) {
      next[index] = clean
    } else {
      delete next[index]
    }
    setAnswersByIndex(next)
    return next
  }

  const switchToQuestion = (targetIdx, updatedMap = answersByIndex) => {
    stopRecognitionSilently()
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel()
    }
    const savedText = updatedMap[targetIdx] || ''
    setLiveAnswer(savedText)
    latestAnswerRef.current = savedText
    baseAnswerRef.current = savedText
    setVoiceState(savedText ? 'ready' : 'idle')
    setVoiceError('')
    setCurrentIndex(targetIdx)
  }

  const speakQuestion = () => {
    if (!currentQuestion?.question) return

    stopRecognitionSilently()
    playServerAudioOrSpeech(
      currentQuestion.question,
      currentQuestion.audioBase64 || null
    )
  }

  const stopSpeaking = () => {
    stopAudioPlayback()
    setVoiceState('ready')
  }

  const startAnswer = async () => {
    if (!currentQuestion) return

    stopAudioPlayback()
    stopRecognitionSilently()
    setVoiceError('')
    recordedChunksRef.current = []
    recordedAudioRef.current = { base64: '', filename: 'answer.webm' }

    const existing = latestAnswerRef.current.trim()
    baseAnswerRef.current = existing
    latestAnswerRef.current = existing
    setInterimHint('')

    let startedAnyCapture = false

    // Start MediaRecorder for Gemini server-side STT when connected over WebSocket
    if (
      isWsLive &&
      navigator.mediaDevices?.getUserMedia &&
      typeof window.MediaRecorder !== 'undefined'
    ) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        mediaStreamRef.current = stream
        const mimeType = window.MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : window.MediaRecorder.isTypeSupported('audio/mp4')
            ? 'audio/mp4'
            : ''
        const recorder = mimeType
          ? new window.MediaRecorder(stream, { mimeType })
          : new window.MediaRecorder(stream)
        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            recordedChunksRef.current.push(ev.data)
          }
        }
        recorder.onstop = () => {
          const blob = new Blob(recordedChunksRef.current, {
            type: mimeType || 'audio/webm',
          })
          if (blob.size > 0) {
            const reader = new FileReader()
            reader.onloadend = () => {
              const dataUrl = String(reader.result || '')
              const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl
              const ext = (mimeType || '').includes('mp4') ? 'answer.mp4' : 'answer.webm'
              recordedAudioRef.current = { base64: b64, filename: ext }
            }
            reader.readAsDataURL(blob)
          }
        }
        mediaRecorderRef.current = recorder
        recorder.start(250)
        startedAnyCapture = true
      } catch {
        // Microphone capture is optional when SpeechRecognition or typing is used
      }
    }

    const SpeechRecognition =
      window.SpeechRecognition || window.webkitSpeechRecognition

    if (!SpeechRecognition) {
      if (startedAnyCapture) {
        setVoiceState('listening')
        return
      }
      setVoiceError(
        'Speech recognition is not supported in this browser. You can still type your answer in the box on the right.'
      )
      return
    }

    setVoiceState('listening')

    const runId = ++recognitionRunIdRef.current
    const recognition = new SpeechRecognition()
    recognition.lang = 'en-US'
    recognition.continuous = true
    recognition.interimResults = true
    recognition.maxAlternatives = 1

    recognition.onresult = (event) => {
      if (runId !== recognitionRunIdRef.current) return

      const finalParts = []
      const interimParts = []

      for (let i = 0; i < event.results.length; i += 1) {
        const result = event.results[i]
        const rawChunk = String(result?.[0]?.transcript || '').trim()
        if (!rawChunk) continue

        if (result.isFinal) {
          const last = finalParts[finalParts.length - 1]
          const joinedSoFar = finalParts.join(' ')

          if (last && rawChunk.toLowerCase() === last.toLowerCase()) {
            continue
          }
          if (
            joinedSoFar.length >= 6 &&
            rawChunk.toLowerCase().startsWith(`${joinedSoFar.toLowerCase()} `)
          ) {
            finalParts.length = 0
          }
          finalParts.push(rawChunk)
        } else {
          interimParts.push(rawChunk)
        }
      }

      const sessionFinal = finalParts.join(' ').replace(/\s+/g, ' ').trim()
      const sessionInterim = interimParts.join(' ').replace(/\s+/g, ' ').trim()

      let activeSpeech
      if (sessionFinal && sessionInterim) {
        const sfLow = sessionFinal.toLowerCase()
        const siLow = sessionInterim.toLowerCase()
        if (siLow === sfLow || siLow.startsWith(`${sfLow} `)) {
          activeSpeech = sessionInterim
        } else {
          activeSpeech = `${sessionFinal} ${sessionInterim}`
        }
      } else {
        activeSpeech = sessionFinal || sessionInterim
      }

      const combined = [baseAnswerRef.current, activeSpeech]
        .filter(Boolean)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()

      latestAnswerRef.current = combined
      setLiveAnswer(combined)
      setInterimHint(sessionInterim)
    }

    recognition.onerror = (event) => {
      if (runId !== recognitionRunIdRef.current) return
      if (event.error === 'aborted') return

      baseAnswerRef.current = latestAnswerRef.current.trim()
      setInterimHint('')
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        return
      }
      setVoiceState('ready')

      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setVoiceError(
          'Microphone permission was blocked. Allow microphone access in your browser, or type your answer on the right.'
        )
      } else if (event.error === 'no-speech') {
        setVoiceError(
          'No speech was detected. Click Start Answer and speak clearly, or type your answer on the right.'
        )
      } else {
        setVoiceError(
          'Could not capture voice clearly. Try again or edit/type your answer on the right.'
        )
      }
    }

    recognition.onend = () => {
      if (runId !== recognitionRunIdRef.current) return
      baseAnswerRef.current = latestAnswerRef.current.trim()
      setInterimHint('')
      if (!mediaRecorderRef.current || mediaRecorderRef.current.state === 'inactive') {
        setVoiceState((prev) => (prev === 'listening' ? 'ready' : prev))
      }
    }

    recognitionRef.current = recognition
    try {
      recognition.start()
    } catch {
      if (!startedAnyCapture) {
        setVoiceState('ready')
        setVoiceError('Could not start microphone. Please try again or type your answer.')
      }
    }
  }

  const stopAnswer = () => {
    stopRecognitionSilently()
    persistDraftForIndex(currentIndex, latestAnswerRef.current)
    setVoiceState('ready')
  }

  const submitWsAnswer = () => {
    if (!isWsLive || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      return
    }
    if (wsEvaluating || isSubmitting) return

    stopRecognitionSilently()
    stopAudioPlayback()
    setVoiceError('')

    const textAnswer = latestAnswerRef.current.trim()
    const audioPayload = recordedAudioRef.current

    if (!textAnswer && audioPayload?.base64) {
      setWsEvaluating(true)
      setWsStatusHint('Sending audio to Gemini STT examiner...')
      wsRef.current.send(
        JSON.stringify({
          type: 'audio',
          data: audioPayload.base64,
          filename: audioPayload.filename || 'answer.webm',
        })
      )
      return
    }

    if (!textAnswer) {
      setVoiceError('Please speak or type your answer before submitting.')
      return
    }

    setWsEvaluating(true)
    setWsStatusHint('Submitting answer for adaptive follow-up...')
    wsRef.current.send(
      JSON.stringify({
        type: 'answer',
        text: textAnswer,
      })
    )
  }

  const fallbackEndVivaSession = async (draftText = '') => {
    if (wsFinalizedRef.current) return
    wsFinalizedRef.current = true
    wsEndingRef.current = false
    if (endFallbackTimerRef.current) {
      window.clearTimeout(endFallbackTimerRef.current)
      endFallbackTimerRef.current = null
    }

    stopRecognitionSilently()
    stopAudioPlayback()
    setWsEvaluating(true)
    setWsStatusHint('Finalizing your Viva results...')

    if (wsRef.current) {
      try {
        wsRef.current.close(1000, 'Ended')
      } catch {
        // ignore ws close
      }
      wsRef.current = null
    }

    const sessionInfo = liveSessionRef.current
    const cleanDraft = String(draftText || '').trim()

    try {
      if (sessionInfo?.sessionId) {
        const controller = new AbortController()
        const abortId = window.setTimeout(() => controller.abort(), 4500)
        try {
          const res = await authFetch(`${FASTAPI_URL}/api/v1/viva/end`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              session_id: sessionInfo.sessionId,
              draft_answer: cleanDraft || undefined,
            }),
          })
          window.clearTimeout(abortId)
          if (res.ok) {
            const data = await res.json().catch(() => ({}))
            const rawTranscript = Array.isArray(data.transcript) ? data.transcript : []
            const finalTranscript = rawTranscript.length
              ? normalizeWsTranscript(
                  rawTranscript,
                  questions?.[0]?.subjectName || sessionInfo?.topic || 'General',
                  sessionInfo?.topic || 'General'
                )
              : wsExchangesRef.current

            const isPersisted =
              data.persisted !== undefined
                ? Boolean(data.persisted)
                : finalTranscript.length > 0

            setWsEvaluating(false)
            setWsStatusHint('')
            if (onCompleteRef.current) {
              onCompleteRef.current(finalTranscript, {
                alreadyPersisted: isPersisted,
                summary: data.summary || null,
              })
            } else {
              await syncStandaloneProgress(finalTranscript, {
                alreadyPersisted: isPersisted,
              })
              setStandaloneSummary(finalTranscript)
            }
            return
          }
        } catch {
          window.clearTimeout(abortId)
        }
      }

      // Offline / error resilient fallback: never trap the student on End Viva
      const combined = [...wsExchangesRef.current]
      if (cleanDraft && currentQuestion?.question) {
        const localEval = evaluateLocallyFallback(currentQuestion, cleanDraft)
        combined.push({
          id: `ws-draft-${combined.length + 1}`,
          questionNumber: combined.length + 1,
          questionPreview: currentQuestion.question,
          examinerText: currentQuestion.question,
          studentText: cleanDraft,
          subjectName: currentQuestion.subjectName || 'General',
          category: currentQuestion.category || currentQuestion.topic || 'General',
          sourceLabel: 'Live AI Examiner',
          expectedAnswer: localEval.expected_answer || '',
          score: Number(localEval.score ?? 0),
          maxScore: Number(localEval.max_score ?? 10),
          verdict: localEval.verdict || (localEval.is_correct ? 'correct' : 'incorrect'),
          isCorrect: Boolean(localEval.is_correct),
          feedback: localEval.feedback || '',
          strengths: localEval.strengths || [],
          areasToImprove: localEval.areas_to_improve || [],
          missingConcepts: localEval.missing_concepts || [],
          evaluation: localEval,
        })
      }

      setWsEvaluating(false)
      setWsStatusHint('')
      if (onCompleteRef.current) {
        onCompleteRef.current(combined, { alreadyPersisted: false })
      } else {
        await syncStandaloneProgress(combined, { alreadyPersisted: false })
        setStandaloneSummary(combined)
      }
    } finally {
      setWsEvaluating(false)
      setWsStatusHint('')
    }
  }

  useEffect(() => {
    fallbackEndRef.current = fallbackEndVivaSession
  })

  const endWsViva = () => {
    if (isSubmitting || wsEvaluating || wsEndingRef.current || wsFinalizedRef.current) {
      return
    }
    stopRecognitionSilently()
    stopAudioPlayback()
    setVoiceError('')

    const draftText = latestAnswerRef.current.trim()
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsEndingRef.current = true
      setWsEvaluating(true)
      setWsStatusHint('Ending Viva session & grading completed answers...')
      try {
        wsRef.current.send(
          JSON.stringify({
            type: 'end',
            draft_answer: draftText || undefined,
          })
        )
        endFallbackTimerRef.current = window.setTimeout(() => {
          fallbackEndVivaSession(draftText)
        }, 5000)
        return
      } catch {
        // Fall through to HTTP/local termination if ws.send fails
      }
    }

    fallbackEndVivaSession(draftText)
  }

  const resetCurrentAnswer = () => {
    stopRecognitionSilently()
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel()
    }
    latestAnswerRef.current = ''
    baseAnswerRef.current = ''
    setLiveAnswer('')
    setInterimHint('')
    setVoiceError('')
    setVoiceState('idle')
    persistDraftForIndex(currentIndex, '')
  }

  const handleManualAnswerChange = (event) => {
    const val = event.target.value
    setLiveAnswer(val)
    latestAnswerRef.current = val
    baseAnswerRef.current = val.trim()
    persistDraftForIndex(currentIndex, val)
  }

  const handlePreviousQuestion = () => {
    if (currentIndex <= 0 || isSubmitting) return
    const updatedMap = persistDraftForIndex(currentIndex, latestAnswerRef.current)
    switchToQuestion(Math.max(0, currentIndex - 1), updatedMap)
  }

  const handleNextQuestion = () => {
    if (!currentQuestion || isSubmitting) return
    const updatedMap = persistDraftForIndex(currentIndex, latestAnswerRef.current)
    switchToQuestion(Math.min(questions.length - 1, currentIndex + 1), updatedMap)
  }

  const finishAndGradeViva = async () => {
    if (isSubmitting) return
    stopRecognitionSilently()
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel()
    }

    setIsSubmitting(true)
    try {
      const updatedMap = persistDraftForIndex(currentIndex, latestAnswerRef.current)

      // Determine which question indices to evaluate:
      // include all questions that have an answer, plus all questions up to currentIndex
      // if the student stepped through them (or question 0 if nothing was answered at all).
      const indicesToGrade = new Set(
        Object.keys(updatedMap).map((k) => Number(k))
      )
      if (indicesToGrade.size === 0) {
        indicesToGrade.add(currentIndex)
      } else {
        for (let i = 0; i < currentIndex; i += 1) {
          indicesToGrade.add(i)
        }
        if (currentIndex >= questions.length - 1) {
          indicesToGrade.add(currentIndex)
        }
      }

      const orderedIndices = Array.from(indicesToGrade)
        .filter((idx) => idx >= 0 && idx < questions.length)
        .sort((a, b) => a - b)

      const batchItems = orderedIndices.map((idx) => {
        const qObj = questions[idx]
        return {
          question_number: idx + 1,
          question: qObj.question,
          answer: updatedMap[idx] || '',
          topic: qObj?.category || qObj?.topic || 'General',
          subject: qObj?.subjectName || 'General',
          expected_answer: getExpectedAnswer(qObj),
          explanation: String(qObj?.explanation || '').trim(),
          source_label: qObj?.sourceLabel || 'Generated',
        }
      })

      let evaluations = null
      try {
        const response = await authFetch(`${FASTAPI_URL}/api/v1/viva/evaluate-batch`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            student_id: effectiveStudentId || undefined,
            document_ids:
              Array.isArray(documentIds) && documentIds.length ? documentIds : undefined,
            items: batchItems,
          }),
        })
        const data = await response.json().catch(() => ({}))
        if (
          response.ok &&
          Array.isArray(data?.evaluations) &&
          data.evaluations.length === orderedIndices.length
        ) {
          evaluations = data.evaluations
        }
      } catch {
        evaluations = null
      }

      const gradedTranscript = orderedIndices.map((idx, pos) => {
        const qObj = questions[idx]
        const ansText = updatedMap[idx] || ''
        const evaluation =
          evaluations?.[pos] || evaluateLocallyFallback(qObj, ansText)
        const expectedAnswer =
          evaluation?.expected_answer || getExpectedAnswer(qObj)

        return {
          id: `${qObj.id || idx}-${idx}`,
          questionNumber: idx + 1,
          questionPreview: qObj.question,
          examinerText: qObj.question,
          studentText: ansText || 'No answer provided.',
          subjectName: qObj?.subjectName || 'General',
          category: qObj?.category || qObj?.topic || 'General',
          sourceLabel: qObj?.sourceLabel || 'Generated',
          expectedAnswer,
          score: Number(evaluation?.score ?? 0),
          maxScore: Number(evaluation?.max_score ?? 10),
          verdict:
            evaluation?.verdict || (evaluation?.is_correct ? 'correct' : 'incorrect'),
          isCorrect: Boolean(evaluation?.is_correct),
          feedback: evaluation?.feedback || '',
          strengths: Array.isArray(evaluation?.strengths) ? evaluation.strengths : [],
          areasToImprove: Array.isArray(evaluation?.areas_to_improve)
            ? evaluation.areas_to_improve
            : [],
          missingConcepts: Array.isArray(evaluation?.missing_concepts)
            ? evaluation.missing_concepts
            : [],
          evaluation,
        }
      })

      if (onComplete) {
        onComplete(gradedTranscript)
      } else {
        await syncStandaloneProgress(gradedTranscript)
        setStandaloneSummary(gradedTranscript)
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  const answeredCount = useMemo(() => {
    const set = new Set(Object.keys(answersByIndex).map((k) => Number(k)))
    if (liveAnswer.trim()) {
      set.add(currentIndex)
    } else {
      set.delete(currentIndex)
    }
    return set.size
  }, [answersByIndex, liveAnswer, currentIndex])

  const standaloneResults = useMemo(
    () =>
      standaloneSummary
        ? computeVivaResultsSummary(standaloneSummary, internalSeconds, questions.length)
        : null,
    [standaloneSummary, internalSeconds, questions.length]
  )

  const syncBanner =
    standaloneSyncStatus === 'saved'
      ? {
          bg: 'rgba(16, 185, 129, 0.12)',
          border: 'rgba(16, 185, 129, 0.35)',
          color: '#6ee7b7',
          icon: 'bi-check-circle-fill',
          text: 'Saved to your student progress: Top Struggles, Study Planner, and Parents Dashboard have been updated.',
        }
      : standaloneSyncStatus === 'partial'
        ? {
            bg: 'rgba(245, 158, 11, 0.12)',
            border: 'rgba(245, 158, 11, 0.35)',
            color: '#fcd34d',
            icon: 'bi-exclamation-triangle-fill',
            text: 'Partially saved your Viva results to your student progress.',
          }
        : standaloneSyncStatus === 'unauthenticated'
          ? {
              bg: 'rgba(56, 189, 248, 0.12)',
              border: 'rgba(56, 189, 248, 0.35)',
              color: '#7dd3fc',
              icon: 'bi-info-circle-fill',
              text: 'Sign in with a student account to add standalone Viva practice to Top Struggles, Study Planner, and Parents Dashboard.',
            }
          : standaloneSyncStatus === 'error'
            ? {
                bg: 'rgba(245, 158, 11, 0.12)',
                border: 'rgba(245, 158, 11, 0.35)',
                color: '#fcd34d',
                icon: 'bi-exclamation-triangle-fill',
                text: 'Could not sync Viva results to the backend server right now.',
              }
            : null

  if (standaloneSummary && standaloneResults) {
    return (
      <div style={{ maxWidth: 1440, margin: '0 auto', padding: 24 }}>
        {syncBanner ? (
          <div
            className="mb-3 px-3 py-2 rounded-3 d-flex align-items-center gap-2"
            style={{
              background: syncBanner.bg,
              border: `1px solid ${syncBanner.border}`,
              color: syncBanner.color,
              fontSize: 13.5,
            }}
          >
            <i className={`bi ${syncBanner.icon}`} />
            <span>{syncBanner.text}</span>
          </div>
        ) : null}
        <VivaResultsView
          results={standaloneResults}
          resetLabel="Practice Again"
          onReset={() => {
            setStandaloneSummary(null)
            setStandaloneSyncStatus(null)
            setInternalSeconds(0)
            setAnswersByIndex({})
            switchToQuestion(0, {})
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
          <h4 style={{ color: '#f8fafc' }}>No Viva questions available</h4>
          <p style={{ color: '#8a94a6' }}>
            Please return to setup and generate the Viva questions again.
          </p>
        </Card>
      </div>
    )
  }

  const displayQuestionNum = isWsLive
    ? liveSession.currentNumber || 1
    : currentIndex + 1
  const displayTotalQuestions = isWsLive
    ? liveSession.maxQuestions || questions.length
    : questions.length
  const displayAnsweredCount = isWsLive
    ? wsAnsweredCount
    : answeredCount
  const progress = displayTotalQuestions
    ? (displayQuestionNum / displayTotalQuestions) * 100
    : 0
  const timerText = elapsedLabel ?? formatTimer(internalSeconds)
  const isLastQuestion = displayQuestionNum >= displayTotalQuestions
  const busyEvaluating = isSubmitting || wsEvaluating

  const isStandalone = !onComplete

  return (
    <div
      className="viva-room-root d-flex flex-column gap-4"
      style={isStandalone ? { maxWidth: 1440, margin: '0 auto', padding: 24 } : undefined}
    >
      <style>{LOCAL_VIVA_STYLES}</style>

      <div className="hero-shell p-4 p-xl-5 d-flex flex-column flex-lg-row align-items-lg-center justify-content-between gap-3">
        <div>
          <div
            className="text-uppercase small mb-2"
            style={{ letterSpacing: '0.16em', color: '#7dd3fc' }}
          >
            {isWsLive
              ? 'Viva Mode · Live Adaptive AI Examiner'
              : 'Viva Mode · Oral Exam Simulator'}
          </div>
          <h2 className="m-0 fw-semibold" style={{ fontSize: 34, color: '#f8fafc' }}>
            Question {displayQuestionNum} of {displayTotalQuestions}
          </h2>
        </div>

        <div className="d-flex flex-column align-items-lg-end gap-2">
          <div className="d-flex flex-wrap gap-2">
            {isWsLive ? (
              <Badge bg="success" className="rounded-pill px-3 py-2 d-flex align-items-center">
                Live WebSocket Session
              </Badge>
            ) : null}
            <Badge bg="" className="summary-badge rounded-pill px-3 py-2">
              <i className="bi bi-clock me-2" style={{ color: '#94a3b8' }} />
              {timerText}
            </Badge>
            <Badge bg="" className="summary-badge rounded-pill px-3 py-2">
              <i className="bi bi-mic-fill me-2" style={{ color: '#38bdf8' }} />
              {displayAnsweredCount} of {displayTotalQuestions} answered
            </Badge>
          </div>
          <div style={{ color: '#94a3b8', fontSize: 13 }}>
            {isWsLive
              ? 'Live adaptive follow-up mode — each spoken/typed answer shapes the next question'
              : 'Speak or type each answer — results & feedback appear at the end like Quiz Mode'}
          </div>
        </div>
      </div>

      <Card className="panel-surface p-4 p-xl-5">
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 mb-3">
          <div className="d-flex flex-wrap gap-2">
            <Badge bg="" className="summary-badge rounded-pill px-3 py-2">
              Source: {currentQuestion.sourceLabel || 'Generated'}
            </Badge>
            <Badge bg="" className="summary-badge rounded-pill px-3 py-2">
              {currentQuestion.subjectName || 'General'}
            </Badge>
            <Badge bg="" className="summary-badge rounded-pill px-3 py-2">
              {currentQuestion.category || currentQuestion.topic || 'General'}
            </Badge>
          </div>

          <div className="d-flex flex-wrap gap-2">
            {isWsLive
              ? Array.from({ length: displayTotalQuestions }, (_, idx) => {
                  const qNum = idx + 1
                  const isActive = qNum === displayQuestionNum
                  const isDone = qNum < displayQuestionNum
                  return (
                    <span
                      key={`ws-pill-${qNum}`}
                      className={`vr-q-pill ${
                        isActive ? 'active' : isDone ? 'answered' : ''
                      }`}
                    >
                      Q{qNum}
                      {isDone ? <i className="bi bi-check2" aria-hidden="true" /> : null}
                    </span>
                  )
                })
              : questions.map((q, idx) => {
                  const hasAns =
                    idx === currentIndex
                      ? Boolean(liveAnswer.trim())
                      : Boolean(answersByIndex[idx])
                  return (
                    <button
                      key={q.id || idx}
                      type="button"
                      disabled={busyEvaluating}
                      onClick={() => {
                        if (idx === currentIndex) return
                        const updatedMap = persistDraftForIndex(currentIndex, latestAnswerRef.current)
                        switchToQuestion(idx, updatedMap)
                      }}
                      className={`vr-q-pill ${
                        idx === currentIndex ? 'active' : hasAns ? 'answered' : ''
                      }`}
                    >
                      Q{idx + 1}
                      {hasAns && idx !== currentIndex ? (
                        <i className="bi bi-check2" aria-hidden="true" />
                      ) : null}
                    </button>
                  )
                })}
          </div>
        </div>

        {wsLastFeedback ? (
          <div
            className="mb-3 p-3 rounded-4"
            style={{
              background: 'rgba(56, 189, 248, 0.08)',
              border: '1px solid rgba(56, 189, 248, 0.28)',
              color: '#e2e8f0',
              fontSize: 13.5,
            }}
          >
            <div className="fw-semibold mb-1" style={{ color: '#7dd3fc' }}>
              Previous Answer (Q{wsLastFeedback.questionNumber}):{' '}
              {wsLastFeedback.score}/{wsLastFeedback.maxScore} · {wsLastFeedback.verdict}
            </div>
            {wsLastFeedback.feedback ? <div>{wsLastFeedback.feedback}</div> : null}
          </div>
        ) : null}

        {wsStatusHint ? (
          <div className="mb-3 text-info small d-flex align-items-center gap-2">
            <Spinner animation="border" size="sm" />
            <span>{wsStatusHint}</span>
          </div>
        ) : null}

        <ProgressBar
          now={progress}
          style={{ height: 8, backgroundColor: 'rgba(15, 23, 42, 0.9)' }}
          className="mb-4"
        />

        <Row className="g-4 align-items-stretch">
          <Col lg={7}>
            <Card
              className="h-100 d-flex flex-column justify-content-between"
              style={{
                background: '#0f172a',
                border: '1px solid #334155',
                borderRadius: 22,
                padding: 24,
              }}
            >
              <div>
                <div
                  className="text-uppercase small mb-2"
                  style={{ letterSpacing: '0.14em', color: '#8a94a6' }}
                >
                  Examiner Question
                </div>

                <h3
                  className="mb-4"
                  style={{ fontSize: 27, lineHeight: 1.4, color: '#f8fafc' }}
                >
                  {currentQuestion.question}
                </h3>

                <div
                  className="rounded-4 p-3 mb-4"
                  style={{ background: '#1e293b', color: '#cbd5e1', fontSize: 14 }}
                >
                  <i className="bi bi-info-circle me-2" style={{ color: '#38bdf8' }} />
                  {isSubmitting
                    ? 'Evaluating your Viva answers and preparing feedback...'
                    : voiceState === 'speaking'
                      ? 'Examiner is speaking the question...'
                      : voiceState === 'listening'
                        ? 'Listening... Speak your answer clearly, then click Stop Answer or Next Question.'
                        : 'Click Hear Question to listen, then Start Answer (or type your answer on the right).'}
                </div>
              </div>

              <div className="d-flex flex-wrap gap-2">
                {voiceState === 'speaking' ? (
                  <Button
                    type="button"
                    variant="outline-warning"
                    onClick={stopSpeaking}
                    disabled={isSubmitting}
                  >
                    <i className="bi bi-volume-mute-fill me-2" />
                    Stop Audio
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="outline-info"
                    onClick={speakQuestion}
                    disabled={isSubmitting}
                  >
                    <i className="bi bi-volume-up-fill me-2" />
                    Hear Question
                  </Button>
                )}

                {voiceState === 'listening' ? (
                  <Button
                    type="button"
                    variant="danger"
                    onClick={stopAnswer}
                    disabled={isSubmitting}
                  >
                    <i className="bi bi-stop-fill me-2" />
                    Stop Answer
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="primary"
                    onClick={startAnswer}
                    disabled={isSubmitting}
                  >
                    <i className="bi bi-mic-fill me-2" />
                    {liveAnswer.trim() ? 'Add Voice' : 'Start Answer'}
                  </Button>
                )}

                {(liveAnswer.trim() || voiceState !== 'idle' || voiceError) ? (
                  <Button
                    type="button"
                    variant="outline-secondary"
                    onClick={resetCurrentAnswer}
                    disabled={isSubmitting}
                  >
                    <i className="bi bi-arrow-counterclockwise me-2" />
                    Reset Answer
                  </Button>
                ) : null}
              </div>
            </Card>
          </Col>

          <Col lg={5}>
            <Card
              className="h-100 d-flex flex-column"
              style={{
                background: '#0f172a',
                border: '1px solid #334155',
                borderRadius: 22,
                padding: 24,
              }}
            >
              <div className="text-center">
                <div className="mic-wrap" style={{ width: 150, height: 150 }}>
                  <Button
                    type="button"
                    onClick={voiceState === 'listening' ? stopAnswer : startAnswer}
                    disabled={isSubmitting}
                    className={`mic-button d-flex align-items-center justify-content-center ${
                      voiceState === 'listening'
                        ? 'listening'
                        : voiceState === 'speaking'
                          ? 'speaking'
                          : 'idle'
                    }`}
                    style={{ width: 92, height: 92, fontSize: 30 }}
                    aria-label={voiceState === 'listening' ? 'Stop recording' : 'Start recording'}
                  >
                    <i
                      className={
                        voiceState === 'listening'
                          ? 'bi bi-mic-fill'
                          : voiceState === 'speaking'
                            ? 'bi bi-soundwave'
                            : 'bi bi-mic'
                      }
                    />
                  </Button>
                </div>

                <h5 className="mt-2 mb-1 d-flex align-items-center justify-content-center gap-2" style={{ color: '#f8fafc' }}>
                  {(voiceState === 'listening' || voiceState === 'speaking') ? (
                    <span className="viva-wave" aria-hidden="true">
                      <span />
                      <span />
                      <span />
                      <span />
                    </span>
                  ) : null}
                  <span>
                    {isSubmitting
                      ? 'Grading Viva...'
                      : voiceState === 'listening'
                        ? 'Listening...'
                        : voiceState === 'speaking'
                          ? 'Speaking...'
                          : liveAnswer.trim()
                            ? 'Answer recorded'
                            : 'Ready'}
                  </span>
                </h5>

                <p className="mb-3" style={{ color: '#8a94a6', fontSize: 13 }}>
                  {voiceState === 'listening'
                    ? interimHint
                      ? 'Transcribing live speech...'
                      : 'Speak your answer clearly'
                    : 'Click mic to speak, or edit/type your answer below'}
                </p>
              </div>

              <div className="flex-grow-1 d-flex flex-column">
                <div className="d-flex justify-content-between align-items-center mb-2">
                  <span className="small" style={{ color: '#8a94a6' }}>
                    Your answer
                  </span>
                  <span className="small" style={{ color: '#64748b' }}>
                    {liveAnswer.trim() ? `${liveAnswer.trim().split(/\s+/).length} words` : '0 words'}
                  </span>
                </div>

                <Form.Control
                  ref={answerInputRef}
                  as="textarea"
                  rows={6}
                  value={liveAnswer}
                  onChange={handleManualAnswerChange}
                  readOnly={voiceState === 'listening' || isSubmitting}
                  placeholder="Your spoken or typed answer will appear here..."
                  className="custom-guidelines-input flex-grow-1"
                  style={{ minHeight: 160 }}
                />
              </div>
            </Card>
          </Col>
        </Row>

        {voiceError ? (
          <div className="alert alert-warning mt-4 mb-0" role="alert">
            <i className="bi bi-exclamation-triangle me-2" />
            {voiceError}
          </div>
        ) : null}

        <div
          className="d-flex flex-column flex-md-row align-items-stretch align-items-md-center justify-content-between gap-3 mt-4 pt-4"
          style={{ borderTop: '1px solid #262626' }}
        >
          <Button
            type="button"
            variant="outline-secondary"
            onClick={handlePreviousQuestion}
            disabled={isWsLive || currentIndex === 0 || busyEvaluating}
            style={{ minWidth: 132, minHeight: 46 }}
          >
            <i className="bi bi-arrow-left me-2" />
            Previous
          </Button>

          <div style={{ color: '#8a94a6', textAlign: 'center' }}>
            {displayAnsweredCount} of {displayTotalQuestions} answered · {timerText} elapsed
          </div>

          <div className="d-flex flex-wrap gap-2 justify-content-end">
            {isWsLive ? (
              <>
                <Button
                  type="button"
                  variant={isLastQuestion ? 'success' : 'primary'}
                  onClick={submitWsAnswer}
                  disabled={busyEvaluating}
                  style={{ minWidth: 185, minHeight: 46 }}
                >
                  {busyEvaluating ? (
                    <>
                      <Spinner as="span" animation="border" size="sm" className="me-2" />
                      Evaluating...
                    </>
                  ) : isLastQuestion ? (
                    <>
                      <i className="bi bi-check-circle me-2" />
                      Submit Final Answer
                    </>
                  ) : (
                    <>
                      Submit &amp; Follow Up
                      <i className="bi bi-arrow-right ms-2" />
                    </>
                  )}
                </Button>

                {!isLastQuestion ? (
                  <Button
                    type="button"
                    variant="outline-danger"
                    onClick={endWsViva}
                    disabled={busyEvaluating}
                    style={{ minHeight: 46 }}
                  >
                    <i className="bi bi-stop-circle me-2" />
                    End Viva
                  </Button>
                ) : null}
              </>
            ) : (
              <>
                {!isLastQuestion ? (
                  <Button
                    type="button"
                    variant="primary"
                    onClick={handleNextQuestion}
                    disabled={busyEvaluating}
                    style={{ minWidth: 150, minHeight: 46 }}
                  >
                    Next Question
                    <i className="bi bi-arrow-right ms-2" />
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="success"
                    onClick={finishAndGradeViva}
                    disabled={busyEvaluating}
                    style={{ minWidth: 180, minHeight: 46 }}
                  >
                    {busyEvaluating ? (
                      <>
                        <Spinner as="span" animation="border" size="sm" className="me-2" />
                        Evaluating Viva...
                      </>
                    ) : (
                      <>
                        <i className="bi bi-check-circle me-2" />
                        Submit Viva
                      </>
                    )}
                  </Button>
                )}

                {!isLastQuestion ? (
                  <Button
                    type="button"
                    variant="outline-danger"
                    onClick={finishAndGradeViva}
                    disabled={busyEvaluating}
                    style={{ minHeight: 46 }}
                  >
                    {busyEvaluating ? (
                      <>
                        <Spinner as="span" animation="border" size="sm" className="me-2" />
                        Evaluating...
                      </>
                    ) : (
                      <>
                        <i className="bi bi-stop-circle me-2" />
                        End Viva
                      </>
                    )}
                  </Button>
                ) : null}
              </>
            )}
          </div>
        </div>
      </Card>
    </div>
  )
}
