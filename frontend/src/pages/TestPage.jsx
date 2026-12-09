import { useEffect, useMemo, useRef, useState, useContext } from 'react'
import { useSearchParams } from 'react-router-dom'
import { AuthContext } from '../context/AuthContext'
import {
  Badge,
  Button,
  Card,
  Col,
  Collapse,
  Form,
  ProgressBar,
  Row,
  Spinner,
  Stack,
} from 'react-bootstrap'
import VivaRoom from './VivaRoom.jsx'
import VivaResultsView from '../components/VivaResultsView.jsx'
import { computeVivaResultsSummary } from '../utils/vivaUtils.js'
import { FASTAPI_URL } from '../config.js'
import { authFetch } from '../utils/authFetch'
import {
  TARGETED_PRACTICE_COUNT,
  consumeOrFetchTargetedPractice,
  getCachedPrefetchedPractice,
  invalidatePrefetchedPractice,
  warmDocumentsInBackend,
} from '../utils/practicePrefetch'
import { normalizeSubjectLabel } from '../utils/subjectStore'

const API_URL = FASTAPI_URL

const pageStyles = `
.test-page-shell {
  min-height: 100vh;
  background:
    radial-gradient(circle at top, rgba(56, 189, 248, 0.13), transparent 34%),
    radial-gradient(circle at bottom right, rgba(56, 189, 248, 0.05), transparent 24%),
    #0F172A;
  color: #e2e8f0;
}

.test-page-shell .page-frame {
  width: 100%;
  max-width: 1440px;
  margin: 0 auto;
  padding: 24px;
}

.test-page-shell .hero-shell,
.test-page-shell .panel-surface {
  background: #1E293B;
  border: 1px solid #262626;
  border-radius: 24px;
  box-shadow: 0 28px 80px rgba(0, 0, 0, 0.38);
}

.test-page-shell .mode-card {
  min-height: 152px;
  border-radius: 22px;
  border: 1px solid #262626;
  background: linear-gradient(180deg, rgba(18, 18, 18, 0.96), rgba(10, 10, 10, 0.96));
  transition: transform 150ms ease, border-color 150ms ease, box-shadow 150ms ease, background 150ms ease;
}

.test-page-shell .mode-card:hover {
  transform: translateY(-1px);
  border-color: #3d4b57;
  box-shadow: 0 18px 36px rgba(0, 0, 0, 0.28);
}

.test-page-shell .mode-card.active {
  border-color: #38bdf8;
  box-shadow: 0 0 0 1px rgba(56, 189, 248, 0.18), 0 18px 40px rgba(0, 0, 0, 0.3);
  background: linear-gradient(180deg, rgba(18, 18, 18, 0.98), rgba(10, 10, 10, 0.98));
}

.test-page-shell .mode-card .mode-icon {
  width: 52px;
  height: 52px;
  border-radius: 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid #262626;
  background: rgba(255, 255, 255, 0.02);
  color: #38bdf8;
  font-size: 20px;
}

.test-page-shell .subject-chip {
  border-radius: 999px !important;
  border: 1px solid #262626 !important;
  background: #121212 !important;
  color: #c7d0db !important;
  padding: 10px 14px !important;
}

.test-page-shell .subject-chip.active {
  border-color: #38bdf8 !important;
  background: rgba(56, 189, 248, 0.13) !important;
  color: #7dd3fc !important;
}

.test-page-shell .question-option {
  border-radius: 16px !important;
  min-height: 58px;
  padding: 14px 16px !important;
  border: 1px solid #262626 !important;
  background: #334155 !important;
  color: #e2e8f0 !important;
  text-align: left !important;
  transition: border-color 150ms ease, background 150ms ease, color 150ms ease, transform 150ms ease;
}

.test-page-shell .question-option:hover {
  transform: translateY(-1px);
  border-color: #3b5165 !important;
}

.test-page-shell .question-option.active {
  border-color: #38bdf8 !important;
  background: rgba(56, 189, 248, 0.12) !important;
  color: #f8fbff !important;
}

.test-page-shell .mic-wrap {
  width: 220px;
  height: 220px;
  margin: 0 auto;
  border-radius: 50%;
  display: grid;
  place-items: center;
  position: relative;
}

.test-page-shell .mic-wrap::before,
.test-page-shell .mic-wrap::after {
  content: '';
  position: absolute;
  inset: 16px;
  border-radius: 50%;
  border: 1px solid rgba(56, 189, 248, 0.16);
  pointer-events: none;
}

.test-page-shell .mic-wrap::after {
  inset: 0;
  border-color: rgba(56, 189, 248, 0.1);
}

.test-page-shell .mic-button {
  width: 118px;
  height: 118px;
  border-radius: 50% !important;
  border: 1px solid #262626 !important;
  box-shadow: 0 14px 30px rgba(0, 0, 0, 0.36);
  position: relative;
}

.test-page-shell .mic-button.idle {
  background: linear-gradient(180deg, #334155, #1E293B) !important;
  color: #8a94a6 !important;
}

.test-page-shell .mic-button.listening {
  background: linear-gradient(180deg, rgba(56, 189, 248, 0.28), rgba(56, 189, 248, 0.14)) !important;
  color: #d9f3ff !important;
  animation: pulseRing 1.8s ease-in-out infinite;
}

.test-page-shell .mic-button.speaking {
  background: linear-gradient(180deg, rgba(18, 18, 18, 0.97), rgba(14, 14, 14, 0.97)) !important;
  color: #38bdf8 !important;
  box-shadow: 0 0 0 1px rgba(56, 189, 248, 0.24), 0 18px 32px rgba(0, 0, 0, 0.34);
}

@keyframes pulseRing {
  0% {
    box-shadow: 0 0 0 0 rgba(56, 189, 248, 0.35), 0 18px 32px rgba(0, 0, 0, 0.34);
  }
  70% {
    box-shadow: 0 0 0 18px rgba(56, 189, 248, 0), 0 18px 32px rgba(0, 0, 0, 0.34);
  }
  100% {
    box-shadow: 0 0 0 0 rgba(56, 189, 248, 0), 0 18px 32px rgba(0, 0, 0, 0.34);
  }
}

.test-page-shell .review-row {
  border: 1px solid #262626;
  background: #0f0f0f;
  border-radius: 18px;
  overflow: hidden;
}

.test-page-shell .review-toggle {
  cursor: pointer;
  user-select: none;
}

.test-page-shell .soft-divider {
  border-color: #262626 !important;
  opacity: 1;
}

.test-page-shell .summary-badge,
.test-page-shell .badge {
  border: 1px solid #262626 !important;
  background-color: #121212 !important;
  color: #e2e8f0 !important;
  font-weight: 400 !important;
}

.test-page-shell .badge.bg-success {
  border: 1px solid #166534 !important;
  background-color: #052e16 !important;
  color: #4ade80 !important;
}

.test-page-shell .badge.bg-danger {
  border: 1px solid #991b1b !important;
  background-color: #450a0a !important;
  color: #f87171 !important;
}

.test-page-shell .badge.bg-warning {
  border: 1px solid #92400e !important;
  background-color: #451a03 !important;
  color: #fbbf24 !important;
}

.test-page-shell .custom-scroll {
  scrollbar-width: thin;
  scrollbar-color: #262626 transparent;
}

.test-page-shell .custom-scroll::-webkit-scrollbar {
  width: 6px;
}

.test-page-shell .custom-scroll::-webkit-scrollbar-track {
  background: transparent;
}

.test-page-shell .custom-scroll::-webkit-scrollbar-thumb {
  background: #262626;
  border-radius: 3px;
}

.test-page-shell .custom-scroll::-webkit-scrollbar-thumb:hover {
  background: #38bdf8;
}

.test-page-shell .custom-guidelines-input {
  background-color: #0f172a !important;
  color: #f8fafc !important;
  border: 1px solid #334155 !important;
  border-radius: 16px !important;
  padding: 16px 18px !important;
  font-size: 15px !important;
  line-height: 1.6 !important;
  box-shadow: inset 0 2px 4px rgba(0, 0, 0, 0.25) !important;
  transition: border-color 0.2s ease, box-shadow 0.2s ease, background-color 0.2s ease !important;
  resize: vertical;
}

.test-page-shell .custom-guidelines-input:focus {
  background-color: #0f172a !important;
  color: #ffffff !important;
  border-color: #38bdf8 !important;
  box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.2), inset 0 2px 4px rgba(0, 0, 0, 0.25) !important;
  outline: none !important;
}

.test-page-shell .custom-guidelines-input::placeholder {
  color: #94a3b8 !important;
  opacity: 1 !important;
}

.test-page-shell .custom-guidelines-input::-webkit-input-placeholder {
  color: #94a3b8 !important;
  opacity: 1 !important;
}

.test-page-shell .custom-guidelines-input::-moz-placeholder {
  color: #94a3b8 !important;
  opacity: 1 !important;
}

.test-page-shell .custom-guidelines-input:-ms-input-placeholder {
  color: #94a3b8 !important;
  opacity: 1 !important;
}
`

function formatDuration(totalSeconds) {
  const safeSeconds = Math.max(
    0,
    Math.floor(totalSeconds)
  )

  const minutes = Math.floor(
    safeSeconds / 60
  )

  const seconds = safeSeconds % 60

  return `${String(minutes).padStart(
    2,
    '0'
  )}:${String(seconds).padStart(2, '0')}`
}

function getElapsedSeconds(
  startedAt,
  completedAt
) {
  if (!startedAt) return 0

  return Math.max(
    0,
    Math.round(
      (completedAt - startedAt) / 1000
    )
  )
}

function normalizeGeneratedQuestions(
  rawQuestions,
  defaultSubject = 'General'
) {
  if (!Array.isArray(rawQuestions)) {
    return []
  }

  return rawQuestions.map(
    (question, index) => {
      const rawOptions = Array.isArray(
        question?.options
      )
        ? question.options
        : Array.isArray(
            question?.choices
          )
        ? question.choices
        : Array.isArray(
            question?.answers
          )
        ? question.answers
        : []

      const options = rawOptions.map(
        (option, optionIndex) => {
          if (typeof option === 'string') {
            return {
              id: String.fromCharCode(
                97 + optionIndex
              ),
              text: option,
            }
          }

          return {
            id:
              option?.id ||
              option?.key ||
              option?.value ||
              String.fromCharCode(
                97 + optionIndex
              ),

            text:
              option?.text ||
              option?.value ||
              option?.label ||
              '',
          }
        }
      )

      const correctAnswer =
        question?.correctOptionId ||
        question?.correct_option_id ||
        question?.correct_answer ||
        question?.answer ||
        null

      const correctOption = options.find(
        (option) =>
          String(option.id) === String(correctAnswer) ||
          String(option.text).trim().toLowerCase() ===
            String(correctAnswer).trim().toLowerCase()
      )

      const resolvedCorrectText =
        correctOption?.text ||
        (typeof correctAnswer === 'string' && correctAnswer.length > 1
          ? correctAnswer
          : '') ||
        question?.expected_answer ||
        question?.expectedAnswer ||
        question?.sampleStudentResponse ||
        question?.sample_student_response ||
        ''

      const resolvedExplanation = String(question?.explanation || '').trim()
      const resolvedExpectedAnswer =
        String(question?.expected_answer || question?.expectedAnswer || '').trim() ||
        (resolvedCorrectText && resolvedExplanation && !resolvedExplanation.toLowerCase().includes(resolvedCorrectText.toLowerCase())
          ? `${resolvedCorrectText}. ${resolvedExplanation}`
          : resolvedExplanation || resolvedCorrectText)

      return {
        ...question,

        id:
          question?.id ||
          question?.question_id ||
          `generated-${index}`,

        question:
          question?.question ||
          question?.question_text ||
          question?.text ||
          'Question unavailable',

        options,

        correctOptionId: correctOption?.id || null,
        expectedAnswer: resolvedExpectedAnswer,
        explanation: resolvedExplanation,
        hint: String(question?.hint || '').trim(),

        subjectName:
          question?.subjectName ||
          question?.subject ||
          defaultSubject ||
          'General',

        category:
          question?.category ||
          question?.topic ||
          'General',

        sourceLabel:
          question?.sourceLabel ||
          question?.source ||
          question?.source_citation ||
          'Generated',

        sampleStudentResponse:
          question?.sampleStudentResponse ||
          question?.sample_student_response ||
          resolvedExpectedAnswer,
      }
    }
  )
}

function createQuizResults(
  questions,
  answers,
  startedAt,
  completedAt
) {
  const safeQuestions =
    Array.isArray(questions)
      ? questions
      : []

  const breakdown =
    safeQuestions.map((question) => {
      const selectedOptionId =
        answers?.[question.id] ||
        null

      const options =
        Array.isArray(question?.options)
          ? question.options
          : []

      const selectedOption =
        options.find(
          (option) =>
            option.id ===
            selectedOptionId
        ) || null

      const correctOption =
        options.find(
          (option) =>
            option.id ===
            question.correctOptionId
        ) || null

      return {
        id: question.id,

        subjectName:
          question.subjectName ||
          'General',

        category:
          question.category ||
          'General',

        sourceLabel:
          question.sourceLabel ||
          'Generated',

        question:
          question.question ||
          'Question unavailable',

        selectedOptionText:
          selectedOption
            ? selectedOption.text
            : 'No answer selected',

        correctOptionText:
          correctOption
            ? correctOption.text
            : 'Unavailable',

        isCorrect:
          selectedOptionId ===
          question.correctOptionId,
      }
    })

  const correctCount =
    breakdown.filter(
      (item) => item.isCorrect
    ).length

  const incorrectCount =
    breakdown.length - correctCount

  return {
    accuracy: breakdown.length
      ? Math.round(
          (correctCount /
            breakdown.length) *
            100
        )
      : 0,

    correctCount,
    incorrectCount,

    reviewedCount:
      breakdown.length,

    timeElapsedSeconds:
      getElapsedSeconds(
        startedAt,
        completedAt
      ),

    breakdown,
  }
}

function createVivaResults(
  transcript,
  startedAt,
  completedAt,
  questionCount,
  serverSummary = null
) {
  return computeVivaResultsSummary(
    transcript,
    getElapsedSeconds(startedAt, completedAt),
    questionCount,
    serverSummary
  )
}

function ResultsMetricCard({
  title,
  value,
  subtitle,
  accent = false,
  statusColor,
}) {
  return (
    <Card
      className="panel-surface h-100"
      body
      style={{
        padding: 20,
        borderRadius: 20,
        background: '#1E293B',
        border: '1px solid #334155',
        boxShadow: accent ? '0 10px 30px rgba(0, 0, 0, 0.3)' : 'none',
      }}
    >
      <div
        className="text-uppercase small mb-2 d-flex justify-content-between align-items-center"
        style={{
          letterSpacing: '0.14em',
          color: '#8a94a6',
          fontSize: 12,
        }}
      >
        <span>{title}</span>
        {statusColor && (
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              backgroundColor: statusColor,
              display: 'inline-block',
              boxShadow: `0 0 8px ${statusColor}`,
            }}
          />
        )}
      </div>

      <div
        className="fw-semibold"
        style={{
          fontSize: accent ? 34 : 26,
          lineHeight: 1.05,
          color: statusColor || (accent ? '#7dd3fc' : '#f8fafc'),
        }}
      >
        {value}
      </div>

      {subtitle ? (
        <div
          className="mt-2 text-truncate"
          style={{
            fontSize: 13,
            color: '#94a3b8',
          }}
          title={subtitle}
        >
          {subtitle}
        </div>
      ) : null}
    </Card>
  )
}

function ExpandableRow({
  item,
  expanded,
  onToggle,
  header,
  details,
  badge,
}) {
  return (
    <div className="review-row">
      <button
        type="button"
        className="review-toggle w-100 border-0 bg-transparent text-start text-light p-3 p-md-4"
        onClick={onToggle}
        style={{ outline: 'none' }}
      >
        <div className="d-flex align-items-start justify-content-between gap-3">
          <div className="flex-grow-1">
            <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
              {header}
            </div>

            <div
              className="text-light"
              style={{ color: '#dbe3ea' }}
            >
              {item.questionPreview}
            </div>
          </div>

          <i
            className={`bi ${
              expanded
                ? 'bi-chevron-up'
                : 'bi-chevron-down'
            }`}
            aria-hidden="true"
            style={{
              color: '#8a94a6',
              fontSize: 18,
            }}
          />
        </div>
      </button>

      <Collapse in={expanded}>
        <div>
          <div className="px-3 px-md-4 pb-4 pt-0">
            <hr className="soft-divider my-0 mb-3" />

            {details}

            {badge ? (
              <div className="mt-3">
                {badge}
              </div>
            ) : null}
          </div>
        </div>
      </Collapse>
    </div>
  )
}

function ResultsShell({
  title,
  eyebrow,
  summaryCards,
  footerNote,
  children,
  onReset,
}) {
  const safeSummaryCards =
    Array.isArray(summaryCards)
      ? summaryCards
      : []

  const summaryClassName =
    safeSummaryCards.length >= 5
      ? 'row-cols-xl-5'
      : 'row-cols-xl-4'

  return (
    <div className="d-flex flex-column gap-4">
      <div className="hero-shell p-4 p-xl-5 d-flex flex-column flex-lg-row align-items-lg-center justify-content-between gap-3 gap-lg-4">
        <div>
          <div
            className="text-uppercase small mb-2"
            style={{
              letterSpacing: '0.16em',
              color: '#8a94a6',
            }}
          >
            {eyebrow}
          </div>

          <h2
            className="m-0 fw-semibold"
            style={{
              fontSize: 34,
              color: '#f8fafc',
            }}
          >
            {title}
          </h2>
        </div>

        <Button
          variant="outline-secondary"
          onClick={onReset}
          style={{ minWidth: 168 }}
        >
          Return to Home
        </Button>
      </div>

      <Row
        className={`g-3 row-cols-1 row-cols-md-2 ${summaryClassName}`}
      >
        {safeSummaryCards.map(
          (card) => (
            <Col key={card.title}>
              <ResultsMetricCard
                {...card}
              />
            </Col>
          )
        )}
      </Row>

      {footerNote ? (
        <Card
          className="panel-surface"
          body
          style={{ padding: 18 }}
        >
          <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
            <div
              style={{
                color: '#8a94a6',
              }}
            >
              {footerNote.left}
            </div>

            <div
              style={{
                color: '#cbd5e1',
              }}
            >
              {footerNote.right}
            </div>
          </div>
        </Card>
      ) : null}

      {children}
    </div>
  )
}

export default function TestPage() {
  const { user } =
    useContext(AuthContext)
  const [searchParams, setSearchParams] = useSearchParams()

  // Targeted practice: arriving with ?topic=... (from Top Struggles / Study
  // Planner) skips the setup screen and quizzes on that topic only.
  const targetTopic = (searchParams.get('topic') || '').trim()
  const rawTargetSubject = (searchParams.get('subject') || '').trim()
  const targetSubject =
    rawTargetSubject && rawTargetSubject.toLowerCase() !== 'general'
      ? rawTargetSubject
      : ''

  const formatTargetedQuestions = (rawQuestions) =>
    normalizeGeneratedQuestions(rawQuestions)
      .filter(
        (question) =>
          Array.isArray(question.options) && question.options.length >= 2
      )
      .map((question) => ({
        ...question,
        category: targetTopic,
        subjectName: targetSubject || question.subjectName || 'General',
      }))
      .slice(0, TARGETED_PRACTICE_COUNT)

  const [initialPrefetchedQuestions] = useState(() => {
    const sid = user?.student_id || user?.id
    const cached =
      targetTopic && sid
        ? getCachedPrefetchedPractice(sid, targetTopic, targetSubject)
        : null
    const formatted = cached ? formatTargetedQuestions(cached.questions) : []
    return formatted.length ? formatted : null
  })

  const consumedInitialPrefetchRef = useRef(false)

  const [targetStatus, setTargetStatus] = useState(() =>
    initialPrefetchedQuestions ? 'idle' : targetTopic ? 'loading' : 'idle'
  )
  const [targetError, setTargetError] = useState('')
  const [masterySaveError, setMasterySaveError] = useState('')
  const targetRunKey = useRef('')

  const [sessionState, setSessionState] = useState(() =>
    initialPrefetchedQuestions ? 'quiz' : 'setup'
  )

  const [mode, setMode] = useState(() =>
    initialPrefetchedQuestions ? 'quiz' : null
  )

  const [
    selectedSubjects,
    setSelectedSubjects,
  ] = useState([])
  const [subjectFilter, setSubjectFilter] = useState('ALL')

  const [uploadedDocuments, setUploadedDocuments] = useState([])
  const [documentsLoading, setDocumentsLoading] = useState(true)
  const [documentsError, setDocumentsError] = useState('')
  const [documentsReloadKey, setDocumentsReloadKey] = useState(0)
  const [generationError, setGenerationError] = useState('')
  const [isGenerating, setIsGenerating] = useState(false)

  const [
    questionCount,
    setQuestionCount,
  ] = useState(10)

  const [
    customGuidelines,
    setCustomGuidelines,
  ] = useState('')

  const [questions, setQuestions] = useState(
    () => initialPrefetchedQuestions || []
  )

  const [
    currentQuestionIndex,
    setCurrentQuestionIndex,
  ] = useState(0)

  const [answers, setAnswers] =
    useState({})

  const [
    sessionStartedAt,
    setSessionStartedAt,
  ] = useState(() => (initialPrefetchedQuestions ? Date.now() : null))

  const [
    sessionCompletedAt,
    setSessionCompletedAt,
  ] = useState(null)

  const [
    quizResults,
    setQuizResults,
  ] = useState(null)

  const [
    masteryResult,
    setMasteryResult,
  ] = useState(null)

  const [
    submitting,
    setSubmitting,
  ] = useState(false)

  const [
    vivaResults,
    setVivaResults,
  ] = useState(null)

  const [
    expandedRows,
    setExpandedRows,
  ] = useState({})

  const [
    displayNow,
    setDisplayNow,
  ] = useState(() => Date.now())

  const [revealedHintId, setRevealedHintId] = useState(null)

  const clearSessionState = () => {
    targetRunKey.current = ''
    setMasterySaveError('')
    setTargetStatus('idle')
    setSessionState('setup')
    setMode(null)
    setSelectedSubjects([])
    setSubjectFilter('ALL')
    setGenerationError('')
    setQuestionCount(10)
    setCustomGuidelines('')
    setQuestions([])
    setCurrentQuestionIndex(0)
    setAnswers({})
    setSessionStartedAt(null)
    setSessionCompletedAt(null)
    setQuizResults(null)
    setMasteryResult(null)
    setSubmitting(false)
    setVivaResults(null)
    setExpandedRows({})
    setRevealedHintId(null)
  }

  useEffect(() => {
    if (
      sessionState !== 'quiz' &&
      sessionState !== 'viva'
    ) {
      return undefined
    }

    const intervalId =
      window.setInterval(() => {
        setDisplayNow(Date.now())
      }, 1000)

    return () =>
      window.clearInterval(
        intervalId
      )
  }, [
    sessionState,
    sessionStartedAt,
  ])

  const subjectMap = useMemo(() => {
    return new Map(
      uploadedDocuments.map((document) => [
        document.document_id,
        document,
      ])
    )
  }, [uploadedDocuments])

  const setupPreviewQuestions = useMemo(() => [], [])

  const activeQuestions =
    sessionState === 'setup'
      ? setupPreviewQuestions
      : Array.isArray(questions)
      ? questions
      : []

  const currentQuestion =
    activeQuestions[currentQuestionIndex] || null

  const elapsedSeconds =
    sessionStartedAt
      ? getElapsedSeconds(
          sessionStartedAt,
          sessionCompletedAt ?? displayNow
        )
      : 0

  const elapsedLabel = formatDuration(elapsedSeconds)

  const selectedDocumentsList = useMemo(() => {
    return selectedSubjects
      .map((documentId) => subjectMap.get(documentId))
      .filter(Boolean)
  }, [selectedSubjects, subjectMap])

  const selectedSubjectNames = useMemo(() => {
    const byLow = new Map()
    for (const doc of selectedDocumentsList) {
      const name =
        normalizeSubjectLabel(doc?.subject) ||
        doc?.filename?.replace(/\.pdf$/i, '') ||
        'Uploaded Notes'
      const low = name.toLowerCase()
      if (name && !byLow.has(low)) {
        byLow.set(low, name)
      }
    }
    return Array.from(byLow.values())
  }, [selectedDocumentsList])

  const subjectGroups = useMemo(() => {
    const groups = new Map()
    for (const doc of uploadedDocuments) {
      const rawSubject =
        normalizeSubjectLabel(doc?.subject) ||
        doc?.filename?.replace(/\.pdf$/i, '') ||
        'Uploaded Notes'
      const key = rawSubject.toLowerCase()
      if (!groups.has(key)) {
        groups.set(key, {
          key,
          name: rawSubject,
          documents: [],
        })
      }
      groups.get(key).documents.push(doc)
    }
    return Array.from(groups.values()).sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    )
  }, [uploadedDocuments])

  const activeSubjectFilter = useMemo(() => {
    if (subjectFilter === 'ALL') return 'ALL'
    return subjectGroups.some((g) => g.key === subjectFilter)
      ? subjectFilter
      : 'ALL'
  }, [subjectFilter, subjectGroups])

  const visibleSubjectGroups = useMemo(() => {
    if (activeSubjectFilter === 'ALL') return subjectGroups
    return subjectGroups.filter((g) => g.key === activeSubjectFilter)
  }, [subjectGroups, activeSubjectFilter])

  const completeSubjectScope = useMemo(() => {
    if (selectedSubjectNames.length !== 1 || !selectedDocumentsList.length) {
      return null
    }
    const targetLow = selectedSubjectNames[0].toLowerCase()
    const group = subjectGroups.find((g) => g.key === targetLow)
    if (!group || group.documents.length < 2) return null
    const allSelected = group.documents.every((d) =>
      selectedSubjects.includes(d.document_id)
    )
    return allSelected
      ? { subject: group.name, count: group.documents.length }
      : null
  }, [selectedSubjectNames, selectedDocumentsList, subjectGroups, selectedSubjects])

  useEffect(() => {
    const fetchUploadedDocuments = async () => {
      const studentId = user?.student_id || user?.id

      if (!studentId) {
        setUploadedDocuments([])
        setDocumentsLoading(false)
        return
      }

      setDocumentsLoading(true)
      setDocumentsError('')

      // Never hang on "Loading..." forever: give up after 15s and offer a retry
      const controller = new AbortController()
      const timeoutId = setTimeout(() => controller.abort(), 15000)

      try {
        const response = await authFetch(
          `${API_URL}/api/v1/documents/${studentId}`,
          { signal: controller.signal }
        )

        const data = await response.json().catch(() => ({}))

        if (!response.ok) {
          throw new Error(
            data?.detail ||
              `Failed to load uploaded PDFs (${response.status})`
          )
        }

        const documents = Array.isArray(data)
          ? data
          : Array.isArray(data?.documents)
          ? data.documents
          : []

        const normalizedDocuments = documents
          .filter((document) => document?.document_id)
          .map((document) => ({
            ...document,
            subject:
              document.subject ||
              document.filename?.replace(/\.pdf$/i, '') ||
              'Uploaded Notes',
          }))

        setUploadedDocuments(normalizedDocuments)
        if (!searchParams.get('topic') && normalizedDocuments.length) {
          warmDocumentsInBackend(
            studentId,
            normalizedDocuments.map((d) => d.document_id)
          )
        }

        const queryDocId = (searchParams.get('document_id') || '').trim()
        const querySub = searchParams.get('subject')?.trim().toLowerCase()
        const queryTop = searchParams.get('topic')?.trim().toLowerCase()

        let preselectedIds = []
        if (queryDocId) {
          const exactDoc = normalizedDocuments.find(
            (d) => String(d.document_id) === queryDocId
          )
          if (exactDoc) {
            preselectedIds = [exactDoc.document_id]
            const subjKey = normalizeSubjectLabel(exactDoc.subject).toLowerCase()
            if (subjKey) setSubjectFilter(subjKey)
          }
        } else if (querySub || queryTop) {
          const exactSubjDocs = querySub
            ? normalizedDocuments.filter(
                (d) => normalizeSubjectLabel(d.subject).toLowerCase() === querySub
              )
            : []
          const matchedDocs = exactSubjDocs.length
            ? exactSubjDocs
            : normalizedDocuments.filter(
                (d) =>
                  (querySub &&
                    (d.subject?.toLowerCase().includes(querySub) ||
                      d.filename?.toLowerCase().includes(querySub))) ||
                  (queryTop &&
                    (d.subject?.toLowerCase().includes(queryTop) ||
                      d.filename?.toLowerCase().includes(queryTop)))
              )
          preselectedIds = matchedDocs.map((d) => d.document_id)
          if (exactSubjDocs.length && querySub) {
            setSubjectFilter(querySub)
          }
        }

        if (preselectedIds.length) {
          setSelectedSubjects(preselectedIds)
        } else {
          setSelectedSubjects((previous) =>
            previous.filter((documentId) =>
              normalizedDocuments.some(
                (document) => document.document_id === documentId
              )
            )
          )
        }
      } catch (error) {
        console.error('Failed to load uploaded documents:', error)
        setUploadedDocuments([])
        setDocumentsError(
          error?.name === 'AbortError'
            ? 'The server took too long to respond. It may be busy processing a PDF - please retry in a moment.'
            : error?.message === 'Failed to fetch'
            ? `Cannot reach the backend at ${API_URL}. Make sure the FastAPI server is running.`
            : error?.message || 'Unable to load uploaded notes.'
        )
      } finally {
        clearTimeout(timeoutId)
        setDocumentsLoading(false)
      }
    }

    fetchUploadedDocuments()
  }, [user?.student_id, user?.id, documentsReloadKey, searchParams])

  const initializeSession = async () => {
    setGenerationError('')

    const studentId = user?.student_id || user?.id
    const selectedDocumentIds = Array.isArray(selectedSubjects) ? selectedSubjects : []

    if (!studentId) {
      setGenerationError('Please log in before starting a test.')
      return
    }

    if (!mode) {
      setGenerationError('Please select Quiz Mode or Viva Mode.')
      return
    }

    if (!selectedDocumentIds.length) {
      setGenerationError('Please select at least one of your uploaded PDFs.')
      return
    }

    const selectedDocuments = selectedDocumentIds.map((id) => subjectMap.get(id)).filter(Boolean)

    if (!selectedDocuments.length) {
      setGenerationError('The selected PDFs are no longer available. Please refresh and try again.')
      return
    }

    setIsGenerating(true)

    try {
      const uniqueSubjects = []
      const seenSubjects = new Set()
      for (const document of selectedDocuments) {
        const sName =
          normalizeSubjectLabel(document.subject) ||
          document.filename?.replace(/\.pdf$/i, '') ||
          'Uploaded Notes'
        const low = sName.toLowerCase()
        if (sName && !seenSubjects.has(low)) {
          seenSubjects.add(low)
          uniqueSubjects.push(sName)
        }
      }
      const topic = uniqueSubjects.join(', ')
      const defaultSubject =
        uniqueSubjects.length === 1 ? uniqueSubjects[0] : 'General'

      console.log('SELECTED DOCUMENTS:', selectedDocuments)
      console.log('DOCUMENT IDS USED:', selectedDocumentIds)

      const response = await authFetch(
        `${API_URL}/api/v1/tests/generate`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            student_id: studentId,
            document_ids: selectedDocumentIds,
            topic,
            subject: uniqueSubjects.length === 1 ? uniqueSubjects[0] : undefined,
            num_questions: questionCount,
            guidelines: customGuidelines.trim() || undefined,
            mode,
          }),
        }
      )

      const data = await response.json().catch(() => ({}))

      if (!response.ok) {
        throw new Error(
          data?.detail ||
            data?.message ||
            `Test generation failed: ${response.status}`
        )
      }

      console.log('GENERATE TEST RESPONSE:', data)

      let generatedQuestions = normalizeGeneratedQuestions(
        data?.questions,
        defaultSubject
      ).map((q) => {
        if (uniqueSubjects.length === 1) {
          const currentSubj = normalizeSubjectLabel(q.subjectName)
          if (!currentSubj || currentSubj.toLowerCase() === 'general') {
            return { ...q, subjectName: uniqueSubjects[0] }
          }
          return q
        }
        // When mixing multiple subjects, infer subject from source citation if possible
        const currentSubj = normalizeSubjectLabel(q.subjectName)
        if (!currentSubj || currentSubj.toLowerCase() === 'general') {
          const srcLow = String(q.sourceLabel || '').toLowerCase()
          const matchedDoc = selectedDocuments.find((doc) => {
            const fn = String(doc.filename || '').toLowerCase()
            const stem = fn.replace(/\.pdf$/i, '')
            return (fn && srcLow.includes(fn)) || (stem && srcLow.includes(stem))
          })
          if (matchedDoc?.subject) {
            return { ...q, subjectName: normalizeSubjectLabel(matchedDoc.subject) }
          }
        }
        return q
      })

      if (mode === 'quiz') {
        generatedQuestions = generatedQuestions.filter(
          (question) =>
            Array.isArray(question.options) &&
            question.options.length >= 2
        )
      }

      if (!generatedQuestions.length) {
        throw new Error(
          'No valid questions were generated from the selected PDFs. Make sure all selected PDFs have finished processing.'
        )
      }

      setQuestions(generatedQuestions.slice(0, questionCount))
      setAnswers({})
      setCurrentQuestionIndex(0)
      setQuizResults(null)
      setMasteryResult(null)
      setVivaResults(null)
      setExpandedRows({})
      setSessionStartedAt(Date.now())
      setSessionCompletedAt(null)
      setSessionState(mode === 'quiz' ? 'quiz' : 'viva')
    } catch (error) {
      console.error('Failed to generate test questions:', error)
      setQuestions([])
      setGenerationError(
        error?.message ||
          'Unable to generate questions from the selected PDFs.'
      )
    } finally {
      setIsGenerating(false)
    }
  }

  const startTargetedPractice = async () => {
    const studentId = user?.student_id || user?.id

    if (!studentId) {
      setTargetError('Please log in before starting practice.')
      setTargetStatus('error')
      return
    }

    setTargetStatus('loading')
    setTargetError('')

    try {
      const data = await consumeOrFetchTargetedPractice({
        studentId,
        topic: targetTopic,
        subject: targetSubject,
        numQuestions: TARGETED_PRACTICE_COUNT,
      })

      const generated = formatTargetedQuestions(data?.questions)

      if (!generated.length) {
        throw new Error(
          `No questions could be generated for "${targetTopic}". Make sure your notes for it have finished processing.`
        )
      }

      setQuestions(generated)
      setAnswers({})
      setCurrentQuestionIndex(0)
      setQuizResults(null)
      setMasteryResult(null)
      setVivaResults(null)
      setExpandedRows({})
      setMode('quiz')
      setSessionStartedAt(Date.now())
      setSessionCompletedAt(null)
      setSessionState('quiz')
      setTargetStatus('idle')
    } catch (error) {
      console.error('Targeted practice failed:', error)
      setTargetError(
        error?.message === 'Failed to fetch'
          ? `Cannot reach the backend at ${API_URL}. Make sure the FastAPI server is running.`
          : error?.message || 'Unable to generate practice questions.'
      )
      setTargetStatus('error')
    }
  }

  useEffect(() => {
    if (!targetTopic) {
      return
    }

    const studentId = user?.student_id || user?.id
    if (!studentId) return

    const runKey = `${studentId}|${targetTopic}|${targetSubject}`
    if (targetRunKey.current === runKey) return
    targetRunKey.current = runKey

    if (initialPrefetchedQuestions && !consumedInitialPrefetchRef.current) {
      consumedInitialPrefetchRef.current = true
      invalidatePrefetchedPractice(studentId, targetTopic, targetSubject)
      return
    }

    startTargetedPractice()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetTopic, targetSubject, user?.student_id, user?.id])

  const leaveTargetedPractice = () => {
    targetRunKey.current = ''
    setTargetStatus('idle')
    setTargetError('')
    setSearchParams({}, { replace: true })
    resetToSetup()
  }

  const resetToSetup = () => {
    setSearchParams({}, { replace: true })
    clearSessionState()
  }

  const toggleSubject = (documentId) => {
    setGenerationError('')
    const isRemoving = selectedSubjects.includes(documentId)
    if (!isRemoving) {
      const studentId = user?.student_id || user?.id
      if (studentId) {
        warmDocumentsInBackend(studentId, [documentId])
      }
    }
    setSelectedSubjects((previous) =>
      isRemoving
        ? previous.filter((id) => id !== documentId)
        : [...previous, documentId]
    )
  }

  const selectAllInSubjectGroup = (group) => {
    setGenerationError('')
    const groupDocIds = group.documents.map((d) => d.document_id)
    const allAlreadySelected = groupDocIds.every((id) =>
      selectedSubjects.includes(id)
    )
    if (allAlreadySelected) {
      setSelectedSubjects((prev) =>
        prev.filter((id) => !groupDocIds.includes(id))
      )
      return
    }
    const studentId = user?.student_id || user?.id
    if (studentId && groupDocIds.length) {
      warmDocumentsInBackend(studentId, groupDocIds)
    }
    setSelectedSubjects((prev) => {
      const next = new Set(prev)
      groupDocIds.forEach((id) => next.add(id))
      return Array.from(next)
    })
  }

  const clearSubjectGroup = (group) => {
    setGenerationError('')
    const groupIds = new Set(group.documents.map((d) => d.document_id))
    setSelectedSubjects((prev) => prev.filter((id) => !groupIds.has(id)))
  }

  const toggleExpandedRow = (
    rowId
  ) => {
    setExpandedRows((prev) => ({
      ...prev,
      [rowId]: !prev[rowId],
    }))
  }

  const handleAnswerSelect = (
    questionId,
    optionId
  ) => {
    setAnswers((prev) => ({
      ...prev,
      [questionId]: optionId,
    }))
  }

  const persistQuizRecord = async (studentId, result) => {
    const breakdown = Array.isArray(result?.breakdown) ? result.breakdown : [];
    if (!studentId || !breakdown.length) return;

    const subjects = [
      ...new Set(
        breakdown
          .map((item) => String(item.subjectName || "").trim())
          .filter(Boolean)
      ),
    ];
    const subjectLabel = (subjects.join(", ") || "General").slice(0, 100);
    const quizTitle = `Quiz (${breakdown.length}Q): ${subjectLabel}`.slice(0, 255);

    try {
      const resp = await authFetch(`${API_URL}/api/v1/tests`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          student_id: String(studentId),
          title: quizTitle,
          subject: subjectLabel,
          questions: breakdown.map((item) => ({
            topic: String(item.category || "General").slice(0, 255),
            question_text: String(item.question || "Question unavailable"),
            correct_answer: String(item.correctOptionText || "Unavailable").slice(0, 255),
          })),
        }),
      });
      if (!resp.ok) {
        console.warn("Quiz test record persistence returned", resp.status);
      }
    } catch (err) {
      console.warn("Quiz test record persistence skipped:", err);
    }
  };

  /*
   * FINAL QUIZ SUBMISSION
   *
   * 1. Calculate frontend quiz result
   * 2. Persist Test record and send each answer to mastery endpoint
   * 3. Receive BKT mastery response
   * 4. Store mastery response in React
   * 5. Show mastery on Results page
   */
  const handleSubmitQuiz = async () => {
    if (submitting) return;

    const completedAt = new Date().getTime();

    const result = createQuizResults(
      questions,
      answers,
      sessionStartedAt,
      completedAt
    );

    // Instant transition to results screen with ZERO lag
    setQuizResults(result);
    setSessionCompletedAt(completedAt);
    setSessionState("results");

    const studentId = user?.student_id || user?.id;
    if (!studentId) {
      console.warn("No logged-in student found. Mastery was not updated.");
      return;
    }

    await Promise.all([
      persistQuizRecord(studentId, result),
      saveMasteryUpdates(
        result.breakdown.map((item) => ({
          subject: item.subjectName || "General",
          topic: item.category || "General",
          isCorrect: Boolean(item.isCorrect),
        }))
      ),
    ]);
  };

  // Sends one mastery update per answered question; Top Struggles, the Study
  // Planner and Topic Mastery are all computed from these rows.
  const saveMasteryUpdates = async (items) => {
    const studentId = user?.student_id || user?.id;
    if (!studentId || !items.length) return;

    setSubmitting(true);
    setMasterySaveError("");

    try {
      // Sequential per topic order doesn't matter, but parallel writes to the
      // same (subject, topic) row can race, so send them one after another.
      const masteryMap = {};
      let failed = 0;

      for (const item of items) {
        try {
          const response = await authFetch(`${API_URL}/api/v1/mastery/update`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              student_id: studentId,
              subject: item.subject,
              topic: item.topic,
              is_correct: item.isCorrect,
            }),
          });

          if (response.ok) {
            const data = await response.json();
            masteryMap[`${item.subject}-${item.topic}`] = data;
          } else {
            failed += 1;
            console.error("Mastery update failed:", response.status, await response.text());
          }
        } catch (err) {
          failed += 1;
          console.error(`Failed to update mastery for ${item.subject} -> ${item.topic}:`, err);
        }
      }

      const allMasteryResults = Object.values(masteryMap);
      if (allMasteryResults.length > 0) {
        setMasteryResult(allMasteryResults);
      }

      if (failed > 0) {
        setMasterySaveError(
          `Your result was not fully saved (${failed} of ${items.length} updates failed), so Top Struggles, Study Planner and Topic Mastery may not reflect this test. Check that the backend is running.`
        );
      }
    } catch (error) {
      console.error("Mastery processing failed:", error);
      setMasterySaveError("Your result could not be saved to your mastery profile.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleVivaComplete = async (completedTranscript, options = {}) => {
    const completedAt = new Date().getTime()

    const safeTranscript = Array.isArray(completedTranscript)
      ? completedTranscript.filter((entry) => entry?.examinerText)
      : []

    const initialResult = createVivaResults(
      safeTranscript,
      sessionStartedAt,
      completedAt,
      questions.length,
      options?.summary || null
    )

    setVivaResults(initialResult)
    setSessionCompletedAt(completedAt)
    setSessionState('results')

    const studentId = user?.student_id || user?.id
    const topicLabel = selectedSubjectNames.join(', ') || 'General'

    // Persist viva session & exchanges to backend (skip if WebSocket session already persisted it)
    if (safeTranscript.length > 0 && !options?.alreadyPersisted) {
      authFetch(`${API_URL}/api/v1/viva/complete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          student_id: studentId || undefined,
          topic: topicLabel,
          started_at_ms: sessionStartedAt,
          completed_at_ms: completedAt,
          exchanges: safeTranscript.map((entry, idx) => ({
            question_number: entry.questionNumber || idx + 1,
            question: entry.examinerText,
            answer: entry.studentText || '',
            topic: entry.category || 'General',
            subject: entry.subjectName || 'General',
            expected_answer: entry.expectedAnswer || '',
            evaluation: entry.evaluation || {
              score: entry.score ?? 0,
              verdict: entry.verdict || 'incorrect',
              is_correct: Boolean(entry.isCorrect),
              feedback: entry.feedback || '',
              strengths: entry.strengths || [],
              areas_to_improve: entry.areasToImprove || [],
            },
          })),
        }),
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data?.summary) {
            setVivaResults(
              createVivaResults(
                safeTranscript,
                sessionStartedAt,
                completedAt,
                questions.length,
                data.summary
              )
            )
          }
        })
        .catch((err) => console.warn('Viva session persistence skipped:', err))
    }

    // Update BKT mastery using real evaluation correctness
    await saveMasteryUpdates(
      safeTranscript.map((entry) => ({
        subject: entry.subjectName || 'General',
        topic: entry.category || 'General',
        isCorrect: Boolean(entry.isCorrect ?? entry.evaluation?.is_correct),
      }))
    )
  }

  const modeCards = [
    {
      id: 'quiz',
      title: 'Quiz Mode',
      description:
        'Answer objective questions with a reviewable score breakdown.',
      icon: 'bi-ui-checks-grid',
    },
    {
      id: 'viva',
      title: 'Viva Mode',
      description:
        'Practice spoken reasoning with a transcript-driven review.',
      icon: 'bi-mic-fill',
    },
  ]

  const setupView = (
    <Row className="g-4 align-items-start">
      <Col xxl={8}>
        <Card className="hero-shell p-4 p-xl-5 h-100">
          <div className="mb-4">
            <div
              className="text-uppercase small mb-2"
              style={{
                letterSpacing:
                  '0.16em',
                color: '#8a94a6',
              }}
            >
              Session Setup
            </div>

            <h2
              className="m-0 fw-semibold"
              style={{
                fontSize: 32,
                color: '#f8fafc',
              }}
            >
              Choose your practice flow
            </h2>
          </div>

          <div className="mb-4">
            <div className="d-flex align-items-center justify-content-between mb-3">
              <h3
                className="m-0"
                style={{
                  fontSize: 18,
                  color: '#f8fafc',
                }}
              >
                Select Mode
              </h3>

              <span
                style={{
                  color: '#8a94a6',
                }}
              >
                Pick one to continue
              </span>
            </div>

            <Row className="g-3">
              {modeCards.map(
                (card) => {
                  const isActive =
                    mode === card.id

                  return (
                    <Col
                      md={6}
                      key={card.id}
                    >
                      <Button
                        type="button"
                        className={`mode-card w-100 text-start p-4 ${
                          isActive
                            ? 'active'
                            : ''
                        }`}
                        onClick={() =>
                          setMode(
                            card.id
                          )
                        }
                      >
                        <div className="d-flex align-items-start gap-3">
                          <div className="mode-icon">
                            <i
                              className={`bi ${card.icon}`}
                              aria-hidden="true"
                            />
                          </div>

                          <div className="flex-grow-1">
                            <div
                              className="fw-semibold mb-2"
                              style={{
                                fontSize: 22,
                                color:
                                  '#f8fafc',
                              }}
                            >
                              {
                                card.title
                              }
                            </div>

                            <div
                              style={{
                                color:
                                  '#8a94a6',
                                lineHeight:
                                  1.5,
                              }}
                            >
                              {
                                card.description
                              }
                            </div>
                          </div>
                        </div>
                      </Button>
                    </Col>
                  )
                }
              )}
            </Row>
          </div>

          <div className="mb-4">
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
              <div>
                <h3 className="m-0" style={{ fontSize: 18, color: '#f8fafc' }}>
                  Select Subject &amp; Notes
                </h3>
                <div style={{ color: '#8a94a6', fontSize: 13 }}>
                  Pick 1 PDF, multiple PDFs, or take a complete test across all notes combined for a subject.
                </div>
              </div>
              <div className="d-flex align-items-center gap-2">
                <span style={{ color: '#38bdf8', fontSize: 13, fontWeight: 600 }}>
                  {selectedSubjects.length
                    ? `${selectedSubjects.length} PDF${selectedSubjects.length === 1 ? '' : 's'} selected`
                    : 'No PDF selected'}
                </span>
                {selectedSubjects.length > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline-secondary"
                    onClick={() => setSelectedSubjects([])}
                  >
                    Clear all
                  </Button>
                )}
              </div>
            </div>

            {documentsLoading ? (
              <div className="panel-surface p-4 text-center" style={{ color: '#8a94a6' }}>
                Loading your uploaded notes...
              </div>
            ) : documentsError ? (
              <div className="alert alert-danger d-flex align-items-center justify-content-between gap-3" role="alert">
                <span>{documentsError}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline-light"
                  onClick={() => setDocumentsReloadKey((key) => key + 1)}
                >
                  Retry
                </Button>
              </div>
            ) : uploadedDocuments.length === 0 ? (
              <div className="panel-surface p-4" style={{ color: '#8a94a6' }}>
                No processed PDFs found. Upload your study notes first, then return here.
              </div>
            ) : (
              <div className="d-flex flex-column gap-3">
                {/* Subject filter pills */}
                {subjectGroups.length > 1 && (
                  <div className="d-flex flex-wrap align-items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      className={`subject-chip ${activeSubjectFilter === 'ALL' ? 'active' : ''}`}
                      onClick={() => setSubjectFilter('ALL')}
                    >
                      All Subjects ({uploadedDocuments.length})
                    </Button>
                    {subjectGroups.map((group) => (
                      <Button
                        key={group.key}
                        type="button"
                        size="sm"
                        className={`subject-chip ${activeSubjectFilter === group.key ? 'active' : ''}`}
                        onClick={() => setSubjectFilter(group.key)}
                      >
                        {group.name} ({group.documents.length})
                      </Button>
                    ))}
                  </div>
                )}

                {/* Subject groups with Complete Test + per-PDF toggles */}
                {visibleSubjectGroups.map((group) => {
                  const selectedInGroup = group.documents.filter((d) =>
                    selectedSubjects.includes(d.document_id)
                  ).length
                  const isAllGroupSelected =
                    group.documents.length > 0 &&
                    selectedInGroup === group.documents.length

                  return (
                    <div
                      key={group.key}
                      className="panel-surface p-3"
                      style={{ borderRadius: 16, border: '1px solid #262626' }}
                    >
                      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
                        <div className="d-flex align-items-center gap-2 flex-wrap">
                          <i className="bi bi-folder-fill" style={{ color: '#38bdf8' }} aria-hidden="true" />
                          <span className="fw-semibold" style={{ color: '#f8fafc', fontSize: 15 }}>
                            {group.name}
                          </span>
                          <Badge className="summary-badge rounded-pill px-2 py-1">
                            {group.documents.length} PDF{group.documents.length === 1 ? '' : 's'}
                          </Badge>
                          {selectedInGroup > 0 && (
                            <span style={{ color: '#7dd3fc', fontSize: 12.5 }}>
                              {isAllGroupSelected && group.documents.length > 1
                                ? 'All notes combined selected'
                                : `${selectedInGroup} selected`}
                            </span>
                          )}
                        </div>

                        <div className="d-flex align-items-center gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant={isAllGroupSelected ? 'info' : 'outline-info'}
                            onClick={() => selectAllInSubjectGroup(group)}
                            style={{ borderRadius: 999, fontWeight: 600 }}
                          >
                            <i
                              className={`bi ${
                                isAllGroupSelected ? 'bi-check2-all' : 'bi-layers-fill'
                              } me-1`}
                              aria-hidden="true"
                            />
                            {group.documents.length > 1
                              ? isAllGroupSelected
                                ? `All ${group.documents.length} PDFs Combined`
                                : `Complete ${group.name} Test (All ${group.documents.length} PDFs)`
                              : isAllGroupSelected
                              ? 'Selected'
                              : 'Select PDF'}
                          </Button>
                          {selectedInGroup > 0 && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline-secondary"
                              onClick={() => clearSubjectGroup(group)}
                              style={{ borderRadius: 999 }}
                            >
                              Clear
                            </Button>
                          )}
                        </div>
                      </div>

                      <div className="d-flex flex-wrap gap-2">
                        {group.documents.map((document) => {
                          const isActive = selectedSubjects.includes(document.document_id)
                          const pdfLabel =
                            document.filename ||
                            document.subject ||
                            'Uploaded Notes'

                          return (
                            <Button
                              key={document.document_id}
                              type="button"
                              size="sm"
                              className={`subject-chip ${isActive ? 'active' : ''}`}
                              onClick={() => toggleSubject(document.document_id)}
                              title={`${pdfLabel} (${group.name})`}
                            >
                              <i
                                className={`bi ${
                                  isActive
                                    ? 'bi-check-square-fill'
                                    : 'bi-file-earmark-pdf'
                                } me-2`}
                                aria-hidden="true"
                              />
                              {pdfLabel}
                            </Button>
                          )
                        })}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          <div className="mb-4">
            <div className="d-flex align-items-center justify-content-between mb-2">
              <h3
                className="m-0"
                style={{
                  fontSize: 18,
                  color: '#f8fafc',
                }}
              >
                Number of Questions
              </h3>

              <span
                style={{
                  color: '#8a94a6',
                }}
              >
                Range 5-15
              </span>
            </div>

            <div className="panel-surface p-3 p-md-4">
              <Form.Range
                min={5}
                max={15}
                value={questionCount}
                onChange={(event) =>
                  setQuestionCount(
                    Number(
                      event.target.value
                    )
                  )
                }
              />

              <div
                className="d-flex justify-content-between mt-2"
                style={{
                  color: '#8a94a6',
                  fontSize: 13,
                }}
              >
                <span>5</span>
                <span>15</span>
              </div>
            </div>
          </div>

          <div>
            <div className="d-flex align-items-center justify-content-between mb-2">
              <h3
                className="m-0"
                style={{
                  fontSize: 18,
                  color: '#f8fafc',
                }}
              >
                Custom Guidelines
              </h3>

              <span
                style={{
                  color: '#8a94a6',
                }}
              >
                Optional session notes
              </span>
            </div>

            <Form.Control
              as="textarea"
              rows={4}
              value={customGuidelines}
              onChange={(event) =>
                setCustomGuidelines(
                  event.target.value
                )
              }
              placeholder="Add any reminders, focus areas, or constraints for this session..."
              className="custom-guidelines-input w-100"
            />
            <div className="d-flex justify-content-between align-items-center mt-2 px-1">
              <span style={{ fontSize: 13, color: '#94a3b8' }}>
                Tip: E.g., &quot;Focus on graph algorithms&quot;, &quot;Make questions conceptual&quot;
              </span>
              {customGuidelines.trim() && (
                <button
                  type="button"
                  onClick={() => setCustomGuidelines('')}
                  className="btn btn-link p-0 text-decoration-none"
                  style={{ fontSize: 13, color: '#38bdf8' }}
                >
                  Clear notes
                </button>
              )}
            </div>
          </div>
        </Card>
      </Col>

      <Col xxl={4}>
        <Card className="hero-shell p-4 h-100">
          <div className="mb-4">
            <div
              className="text-uppercase small mb-1"
              style={{
                letterSpacing:
                  '0.16em',
                color: '#8a94a6',
              }}
            >
              Session Summary
            </div>

            <h3
              className="m-0 fw-semibold"
              style={{
                fontSize: 24,
                color: '#f8fafc',
              }}
            >
              Live preview
            </h3>
          </div>

          <Stack gap={3}>
            <Card
              className="panel-surface"
              body
              style={{ padding: 18 }}
            >
              <div
                className="text-uppercase small mb-2"
                style={{
                  letterSpacing:
                    '0.14em',
                  color: '#8a94a6',
                }}
              >
                Mode
              </div>

              <div
                className="fw-semibold"
                style={{
                  fontSize: 22,
                  color: '#f8fafc',
                }}
              >
                {mode
                  ? mode === 'quiz'
                    ? 'Quiz Mode'
                    : 'Viva Mode'
                  : 'Select a mode'}
              </div>
            </Card>

            <Card
              className="panel-surface"
              body
              style={{ padding: 18 }}
            >
              <div
                className="text-uppercase small mb-2"
                style={{
                  letterSpacing:
                    '0.14em',
                  color: '#8a94a6',
                }}
              >
                Subjects &amp; Scope
              </div>

              <div className="d-flex flex-wrap gap-2 mb-2">
                {selectedSubjectNames.map(
                  (name) => (
                    <span
                      key={name}
                      className="rounded-pill px-3 py-2 fw-semibold"
                      style={{
                        backgroundColor:
                          'rgba(56, 189, 248, 0.14)',
                        border:
                          '1px solid rgba(56, 189, 248, 0.35)',
                        color:
                          '#7dd3fc',
                        fontSize: 13,
                        lineHeight: 1,
                        display:
                          'inline-block',
                      }}
                    >
                      {name}
                    </span>
                  )
                )}
              </div>

              {completeSubjectScope && (
                <div className="small fw-semibold mb-2" style={{ color: '#34d399' }}>
                  <i className="bi bi-layers-fill me-1" aria-hidden="true" />
                  Complete Subject Test (All {completeSubjectScope.count} PDFs combined)
                </div>
              )}

              {selectedDocumentsList.length > 0 && (
                <div className="d-flex flex-wrap gap-1 mt-1">
                  {selectedDocumentsList.map((doc) => (
                    <span
                      key={doc.document_id}
                      className="rounded-pill px-2 py-1"
                      style={{
                        backgroundColor: '#121212',
                        border: '1px solid #262626',
                        color: '#cbd5e1',
                        fontSize: 11.5,
                      }}
                    >
                      <i className="bi bi-file-earmark-pdf me-1" aria-hidden="true" />
                      {doc.filename || doc.subject}
                    </span>
                  ))}
                </div>
              )}

              <div
                className="mt-3"
                style={{
                  color: '#8a94a6',
                  fontSize: 13,
                }}
              >
                {selectedSubjects.length
                  ? `Questions will be generated from ${selectedSubjects.length} selected PDF${selectedSubjects.length === 1 ? '' : 's'} (tracked under ${selectedSubjectNames.join(', ')}).`
                  : 'Select 1 PDF, multiple PDFs, or a Complete Subject Test from your uploaded notes.'}
              </div>
            </Card>

            <Card
              className="panel-surface"
              body
              style={{ padding: 18 }}
            >
              <div
                className="text-uppercase small mb-2"
                style={{
                  letterSpacing:
                    '0.14em',
                  color: '#8a94a6',
                }}
              >
                Question Count
              </div>

              <div
                className="fw-semibold"
                style={{
                  fontSize: 22,
                  color: '#f8fafc',
                }}
              >
                {questionCount}
              </div>

              <div
                className="mt-2"
                style={{
                  color: '#8a94a6',
                  fontSize: 13,
                }}
              >
                Questions are generated from all selected uploaded PDFs when you initialize the session.
              </div>
            </Card>

            <Card
              className="panel-surface"
              body
              style={{ padding: 18 }}
            >
              <div
                className="text-uppercase small mb-2"
                style={{
                  letterSpacing:
                    '0.14em',
                  color: '#8a94a6',
                }}
              >
                Guidelines
              </div>

              <div
                style={{
                  color:
                    customGuidelines.trim()
                      ? '#e2e8f0'
                      : '#8a94a6',
                  lineHeight: 1.6,
                  whiteSpace:
                    'pre-wrap',
                }}
              >
                {customGuidelines.trim() ||
                  'No custom guidelines added.'}
              </div>
            </Card>

            {isGenerating && (
              <div
                className="p-3 mb-2 rounded-4 text-start"
                style={{
                  background: 'rgba(56, 189, 248, 0.08)',
                  border: '1px solid rgba(56, 189, 248, 0.3)',
                }}
              >
                <div className="d-flex align-items-center gap-2 mb-1" style={{ color: '#38bdf8', fontWeight: 600, fontSize: 14 }}>
                  <Spinner animation="border" size="sm" style={{ width: 14, height: 14, borderWidth: 2 }} />
                  <span>Loading & Initializing Session...</span>
                </div>
                <div style={{ color: '#94a3b8', fontSize: 13, lineHeight: 1.5 }}>
                  Preparing your tailored practice items and calibrating questions.
                </div>
              </div>
            )}

            {generationError && !isGenerating ? (
              <div
                className="p-3 mb-2 rounded-4 text-start d-flex align-items-start gap-2"
                style={{
                  background: 'rgba(239, 68, 68, 0.1)',
                  border: '1px solid rgba(239, 68, 68, 0.3)',
                  color: '#fca5a5',
                  fontSize: 13,
                }}
              >
                <i className="bi bi-exclamation-triangle-fill mt-1" style={{ color: '#ef4444' }} />
                <div className="flex-grow-1">
                  <div className="fw-semibold text-danger">Session Initialization Failed</div>
                  <div>{generationError}</div>
                </div>
              </div>
            ) : null}

            <Button
              type="button"
              size="lg"
              className="w-100 d-flex align-items-center justify-content-center gap-2"
              onClick={
                initializeSession
              }
              disabled={
                isGenerating ||
                !mode ||
                documentsLoading ||
                uploadedDocuments.length === 0 ||
                selectedSubjects.length === 0
              }
              style={{
                borderRadius: 18,
                minHeight: 56,
                fontWeight: 600,
                fontSize: 16,
              }}
            >
              {isGenerating ? (
                <>
                  <Spinner as="span" animation="border" size="sm" role="status" aria-hidden="true" />
                  <span>Generating AI Session...</span>
                </>
              ) : (
                <span>Initialize Session</span>
              )}
            </Button>
          </Stack>
        </Card>
      </Col>
    </Row>
  )

  const quizView =
    currentQuestion ? (
      <div className="d-flex flex-column gap-4">
        <div className="hero-shell p-4 p-xl-5 d-flex flex-column flex-lg-row align-items-lg-center justify-content-between gap-3 gap-lg-4">
          <div>
            <div
              className="text-uppercase small mb-2"
              style={{
                letterSpacing:
                  '0.16em',
                color: '#8a94a6',
              }}
            >
              Quiz Mode
            </div>

            <h2
              className="m-0 fw-semibold"
              style={{
                fontSize: 34,
                color: '#f8fafc',
              }}
            >
              Question{' '}
              {currentQuestionIndex +
                1}{' '}
              of {questions.length}
            </h2>
          </div>

          <div className="d-flex flex-column align-items-lg-end gap-2">
            <Badge className="summary-badge rounded-pill px-3 py-2">
              Timer {elapsedLabel}
            </Badge>

            <div
              style={{
                color: '#8a94a6',
                fontSize: 13,
              }}
            >
              Objective practice with answer
              review
            </div>
          </div>
        </div>

        <Card className="panel-surface p-4 p-xl-5">
          <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 mb-3">
            <Badge className="summary-badge rounded-pill px-3 py-2">
              Source:{' '}
              {currentQuestion.sourceLabel ||
                'Generated'}
            </Badge>

            <Badge className="summary-badge rounded-pill px-3 py-2">
              {currentQuestion.category ||
                'General'}
            </Badge>
          </div>

          <ProgressBar
            now={
              questions.length
                ? ((currentQuestionIndex +
                    1) /
                    questions.length) *
                  100
                : 0
            }
            style={{
              height: 10,
              backgroundColor:
                '#1E293B',
            }}
            className="mb-4"
          />

          <h3
            className="mb-3"
            style={{
              fontSize: 28,
              lineHeight: 1.3,
              color: '#f8fafc',
            }}
          >
            {currentQuestion.question}
          </h3>

          {currentQuestion.hint ? (
            <div className="mb-4">
              <Button
                type="button"
                size="sm"
                variant="outline-info"
                onClick={() =>
                  setRevealedHintId((prev) =>
                    prev === currentQuestion.id ? null : currentQuestion.id
                  )
                }
              >
                <i
                  className={`bi ${
                    revealedHintId === currentQuestion.id
                      ? 'bi-lightbulb-fill'
                      : 'bi-lightbulb'
                  } me-2`}
                />
                {revealedHintId === currentQuestion.id ? 'Hide Hint' : 'Show Hint'}
              </Button>

              {revealedHintId === currentQuestion.id ? (
                <div
                  className="mt-2 p-3 rounded-3"
                  style={{
                    background: 'rgba(56, 189, 248, 0.08)',
                    border: '1px solid rgba(56, 189, 248, 0.35)',
                    color: '#bae6fd',
                    fontSize: 14,
                  }}
                >
                  <strong className="me-1">Hint:</strong>
                  {currentQuestion.hint}
                </div>
              ) : null}
            </div>
          ) : (
            <div className="mb-4" />
          )}

          <div className="d-grid gap-3">
            {(
              Array.isArray(
                currentQuestion.options
              )
                ? currentQuestion.options
                : []
            ).map((option) => {
              const selected =
                answers[
                  currentQuestion.id
                ] === option.id

              return (
                <Button
                  key={option.id}
                  type="button"
                  className={`question-option ${
                    selected
                      ? 'active'
                      : ''
                  }`}
                  variant="secondary"
                  onClick={() =>
                    handleAnswerSelect(
                      currentQuestion.id,
                      option.id
                    )
                  }
                >
                  <div className="d-flex align-items-start gap-3">
                    <div
                      className="d-inline-flex align-items-center justify-content-center"
                      style={{
                        width: 30,
                        height: 30,
                        borderRadius: 10,
                        border:
                          '1px solid #262626',
                        background:
                          selected
                            ? 'rgba(56, 189, 248, 0.16)'
                            : '#121212',
                        color:
                          selected
                            ? '#7dd3fc'
                            : '#8a94a6',
                        flex:
                          '0 0 auto',
                      }}
                    >
                      {String(
                        option.id
                      ).toUpperCase()}
                    </div>

                    <div className="flex-grow-1">
                      {option.text}
                    </div>
                  </div>
                </Button>
              )
            })}
          </div>

          {(!Array.isArray(
            currentQuestion.options
          ) ||
            currentQuestion.options
              .length === 0) && (
            <div
              className="alert alert-warning mt-3"
              role="alert"
            >
              No answer options were returned
              for this question.
            </div>
          )}

          <div
            className="d-flex flex-column flex-md-row align-items-stretch align-items-md-center justify-content-between gap-3 mt-4 pt-4 border-top"
            style={{
              borderColor:
                '#262626',
            }}
          >
            <Button
              type="button"
              variant="outline-secondary"
              onClick={() =>
                setCurrentQuestionIndex(
                  (prev) =>
                    Math.max(
                      0,
                      prev - 1
                    )
                )
              }
              disabled={
                currentQuestionIndex ===
                0
              }
              style={{
                minWidth: 132,
                minHeight: 48,
              }}
            >
              Previous
            </Button>

            <div
              className="d-flex align-items-center gap-2"
              style={{
                color: '#8a94a6',
              }}
            >
              <i
                className="bi bi-clock"
                aria-hidden="true"
              />

              <span>
                {elapsedLabel}{' '}
                elapsed
              </span>
            </div>

            <div className="d-flex gap-2">
              {currentQuestionIndex <
              questions.length - 1 ? (
                <Button
                  type="button"
                  variant="primary"
                  onClick={() =>
                    setCurrentQuestionIndex(
                      (prev) =>
                        Math.min(
                          questions.length -
                            1,
                          prev + 1
                        )
                    )
                  }
                  style={{
                    minWidth: 132,
                    minHeight: 48,
                  }}
                >
                  Next
                </Button>
              ) : null}

              {currentQuestionIndex ===
              questions.length - 1 ? (
                <Button
                  type="button"
                  variant="primary"
                  onClick={
                    handleSubmitQuiz
                  }
                  disabled={submitting}
                  style={{
                    minWidth: 132,
                    minHeight: 48,
                  }}
                >
                  {submitting
                    ? 'Submitting...'
                    : 'Submit'}
                </Button>
              ) : null}
            </div>
          </div>
        </Card>
      </div>
    ) : (
      <Card className="panel-surface p-5 text-center">
        <h4
          style={{
            color: '#f8fafc',
          }}
        >
          No quiz questions available
        </h4>

        <p
          style={{
            color: '#8a94a6',
          }}
        >
          Please return to setup and try again.
        </p>

        <Button
          onClick={resetToSetup}
        >
          Return to Home
        </Button>
      </Card>
    )

  const computedMastery = useMemo(() => {
    if (!masteryResult) return null
    if (Array.isArray(masteryResult)) {
      if (masteryResult.length === 0) return null
      const valid = masteryResult.filter(
        (m) =>
          m &&
          (m.mastery_percentage !== undefined ||
            m.mastery_score !== undefined)
      )
      if (valid.length === 0) return null
      const scores = valid
        .map((m) =>
          Number(
            m.mastery_percentage ??
              (typeof m.mastery_score === 'number' ? m.mastery_score * 100 : 0)
          )
        )
        .filter((v) => !isNaN(v))
      const avgScore =
        scores.length > 0
          ? Math.round(
              scores.reduce((a, b) => a + b, 0) / scores.length
            )
          : 0
      const subjects = [
        ...new Set(valid.map((m) => m.subject).filter(Boolean)),
      ]
      const topicsCount = valid.length
      return {
        percentage: avgScore,
        label:
          subjects.length > 0
            ? `${subjects.join(', ')} • ${topicsCount} topic${
                topicsCount > 1 ? 's' : ''
              }`
            : `${topicsCount} topic${
                topicsCount > 1 ? 's' : ''
              } updated`,
      }
    }
    const score = Math.round(
      Number(
        masteryResult.mastery_percentage ??
          (typeof masteryResult.mastery_score === 'number'
            ? masteryResult.mastery_score * 100
            : 0)
      )
    )
    return {
      percentage: isNaN(score) ? 0 : score,
      label: `${masteryResult.subject || 'General'} • ${
        masteryResult.topic || 'General'
      }`,
    }
  }, [masteryResult])

  const resultsView =
    sessionState === 'results' &&
    mode === 'quiz' &&
    quizResults ? (
      <ResultsShell
        title="Quiz Results"
        eyebrow="Practice Complete"
        onReset={resetToSetup}
        summaryCards={[
          {
            title: 'Accuracy',
            value: `${quizResults.accuracy}%`,
            subtitle:
              'Score across all submitted questions',
            accent: true,
            statusColor:
              quizResults.accuracy >= 70
                ? '#22c55e'
                : quizResults.accuracy >= 50
                ? '#38bdf8'
                : '#f59e0b',
          },

          {
            title: 'Mastery',
            value: computedMastery
              ? `${computedMastery.percentage}%`
              : `${quizResults.accuracy}%`,
            subtitle: computedMastery
              ? computedMastery.label
              : 'BKT-based knowledge score',
            accent: true,
            statusColor:
              (computedMastery?.percentage ?? quizResults.accuracy) >=
              70
                ? '#22c55e'
                : (computedMastery?.percentage ??
                    quizResults.accuracy) >= 50
                ? '#38bdf8'
                : '#f59e0b',
          },

          {
            title: 'Correct',
            value:
              quizResults.correctCount,
            subtitle:
              'Questions matched with the key',
            statusColor: '#22c55e',
          },

          {
            title: 'Incorrect',
            value:
              quizResults.incorrectCount,
            subtitle:
              'Questions needing another pass',
            statusColor:
              quizResults.incorrectCount > 0
                ? '#f87171'
                : '#22c55e',
          },

          {
            title: 'Time Elapsed',
            value:
              formatDuration(
                quizResults.timeElapsedSeconds
              ),
            subtitle:
              'Total active quiz time',
          },

          {
            title: 'Items Reviewed',
            value:
              quizResults.reviewedCount,
            subtitle:
              'Question set included in this run',
          },
        ]}
        footerNote={{
          left: 'Expanded rows show the selected answer and the expected answer for each item.',
          right: `${quizResults.reviewedCount} questions reviewed`,
        }}
      >
        <Card className="panel-surface p-4 p-xl-5">
          <div className="d-flex align-items-center justify-content-between gap-3 mb-4">
            <div>
              <div
                className="text-uppercase small mb-2"
                style={{
                  letterSpacing:
                    '0.16em',
                  color:
                    '#8a94a6',
                }}
              >
                Breakdown
              </div>

              <h3
                className="m-0 fw-semibold"
                style={{
                  fontSize: 28,
                  color:
                    '#f8fafc',
                }}
              >
                Question review
              </h3>
            </div>

            <Badge className="summary-badge rounded-pill px-3 py-2">
              Quiz Mode
            </Badge>
          </div>

          <div className="d-flex flex-column gap-3">
            {Array.isArray(
              quizResults.breakdown
            ) &&
              quizResults.breakdown.map(
                (item) => {
                  const expanded =
                    Boolean(
                      expandedRows[
                        item.id
                      ]
                    )

                  return (
                    <ExpandableRow
                      key={item.id}
                      item={{
                        ...item,
                        questionPreview:
                          item.question,
                      }}
                      expanded={
                        expanded
                      }
                      onToggle={() =>
                        toggleExpandedRow(
                          item.id
                        )
                      }
                      header={
                        <>
                          <Badge className="summary-badge rounded-pill px-3 py-2">
                            {
                              item.subjectName
                            }
                          </Badge>

                          <Badge className="summary-badge rounded-pill px-3 py-2">
                            {
                              item.category
                            }
                          </Badge>

                          <Badge
                            bg={
                              item.isCorrect
                                ? 'success'
                                : 'danger'
                            }
                            className="rounded-pill px-3 py-2"
                          >
                            {item.isCorrect
                              ? 'Correct'
                              : 'Incorrect'}
                          </Badge>
                        </>
                      }
                      details={
                        <div
                          style={{
                            color:
                              '#e2e8f0',
                            lineHeight:
                              1.6,
                          }}
                        >
                          <div className="mb-2">
                            <span
                              style={{
                                color:
                                  '#8a94a6',
                              }}
                            >
                              Source:
                            </span>{' '}
                            {
                              item.sourceLabel
                            }
                          </div>

                          <div className="mb-2">
                            <span
                              style={{
                                color:
                                  '#8a94a6',
                              }}
                            >
                              Selected
                              answer:
                            </span>{' '}
                            {
                              item.selectedOptionText
                            }
                          </div>

                          <div>
                            <span
                              style={{
                                color:
                                  '#8a94a6',
                              }}
                            >
                              Correct
                              answer:
                            </span>{' '}
                            {
                              item.correctOptionText
                            }
                          </div>
                        </div>
                      }
                      badge={null}
                    />
                  )
                }
              )}
          </div>
        </Card>
      </ResultsShell>
    ) : sessionState ===
        'results' &&
      mode === 'viva' &&
      vivaResults ? (
      <VivaResultsView
        results={vivaResults}
        computedMastery={computedMastery}
        onReset={resetToSetup}
        resetLabel="Return to Home"
      />
    ) : null

  return (
    <div className="test-page-shell">
      <style>
        {pageStyles}
      </style>

      <div className="page-frame">
        {sessionState === 'setup' && targetTopic && targetStatus !== 'idle' ? (
          <div
            className="hero-shell p-4 p-xl-5 mb-4 text-center"
            style={{ maxWidth: 640, margin: '40px auto' }}
          >
            <div
              className="text-uppercase small mb-2"
              style={{ letterSpacing: '0.16em', color: '#8a94a6' }}
            >
              Targeted Practice
            </div>
            <h2 className="fw-semibold mb-3" style={{ color: '#f8fafc', fontSize: 28 }}>
              {targetTopic}
              {targetSubject ? (
                <span style={{ color: '#94a3b8', fontSize: 16 }}> · {targetSubject}</span>
              ) : null}
            </h2>

            {targetStatus === 'loading' ? (
              <>
                <Spinner animation="border" style={{ color: '#38bdf8' }} />
                <p className="mt-3 mb-0" style={{ color: '#94a3b8' }}>
                  Preparing questions on {targetTopic} from your notes...
                </p>
              </>
            ) : (
              <>
                <div
                  className="p-3 mb-3 rounded-4 text-start"
                  style={{
                    background: 'rgba(239, 68, 68, 0.1)',
                    border: '1px solid rgba(239, 68, 68, 0.3)',
                    color: '#fca5a5',
                    fontSize: 14,
                  }}
                >
                  {targetError}
                </div>
                <div className="d-flex gap-2 justify-content-center flex-wrap">
                  <Button onClick={startTargetedPractice}>Try again</Button>
                  <Button variant="outline-light" onClick={leaveTargetedPractice}>
                    Choose notes manually
                  </Button>
                </div>
              </>
            )}
          </div>
        ) : null}

        {sessionState === 'setup' && !(targetTopic && targetStatus !== 'idle') ? (
          <div className="hero-shell p-4 p-xl-5 mb-4 d-flex flex-column flex-lg-row align-items-lg-center justify-content-between gap-3 gap-lg-4">
            <div>
              <div
                className="text-uppercase small mb-2"
                style={{
                  letterSpacing:
                    '0.16em',
                  color:
                    '#8a94a6',
                }}
              >
                Digital Twin Practice
              </div>

              <h1
                className="m-0 fw-semibold"
                style={{
                  fontSize: 34,
                  color:
                    '#f8fafc',
                }}
              >
                Practice Flow
              </h1>
            </div>
          </div>
        ) : null}

        {sessionState === 'setup' && !(targetTopic && targetStatus !== 'idle')
          ? setupView
          : null}

        {sessionState ===
        'quiz'
          ? quizView
          : null}

        {sessionState === 'viva' ? (
          <VivaRoom
            questions={questions}
            initialQuestionIndex={currentQuestionIndex}
            studentId={user?.student_id || user?.id || null}
            documentIds={selectedSubjects}
            elapsedLabel={elapsedLabel}
            onComplete={handleVivaComplete}
          />
        ) : null}

        {sessionState === 'results' && masterySaveError ? (
          <div
            className="p-3 mb-3 rounded-4"
            style={{
              background: 'rgba(245, 158, 11, 0.12)',
              border: '1px solid rgba(245, 158, 11, 0.4)',
              color: '#fcd34d',
              fontSize: 14,
            }}
          >
            <i className="bi bi-exclamation-triangle-fill me-2" />
            {masterySaveError}
          </div>
        ) : null}

        {resultsView}
      </div>
    </div>
  )
}