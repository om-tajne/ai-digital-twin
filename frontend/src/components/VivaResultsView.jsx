import { useMemo, useState } from 'react'
import { Badge, Button, Card, Col, Collapse, ProgressBar, Row } from 'react-bootstrap'

function formatDuration(totalSeconds) {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds || 0))
  const minutes = Math.floor(safeSeconds / 60)
  const seconds = safeSeconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

const RESULTS_STYLES = `
  .viva-results-shell {
    color: #e2e8f0;
  }
  .viva-results-shell .vr-hero,
  .viva-results-shell .vr-panel {
    background: linear-gradient(180deg, rgba(30, 41, 59, 0.96), rgba(15, 23, 42, 0.98));
    border: 1px solid rgba(148, 163, 184, 0.14);
    border-radius: 24px;
    box-shadow: 0 24px 64px rgba(0, 0, 0, 0.35);
  }
  .viva-results-shell .vr-kpi-card {
    background: rgba(15, 23, 42, 0.72);
    border: 1px solid rgba(148, 163, 184, 0.16);
    border-radius: 20px;
    padding: 20px;
    transition: border-color 150ms ease, transform 150ms ease;
  }
  .viva-results-shell .vr-kpi-card:hover {
    border-color: rgba(56, 189, 248, 0.35);
    transform: translateY(-1px);
  }
  .viva-results-shell .vr-pill {
    border: 1px solid rgba(148, 163, 184, 0.22) !important;
    background-color: rgba(15, 23, 42, 0.9) !important;
    color: #cbd5e1 !important;
    font-weight: 500 !important;
    font-size: 12.5px;
  }
  .viva-results-shell .badge.bg-success {
    border: 1px solid rgba(34, 197, 94, 0.45) !important;
    background-color: rgba(20, 83, 45, 0.45) !important;
    color: #4ade80 !important;
    font-weight: 600 !important;
  }
  .viva-results-shell .badge.bg-warning {
    border: 1px solid rgba(245, 158, 11, 0.45) !important;
    background-color: rgba(120, 53, 15, 0.45) !important;
    color: #fbbf24 !important;
    font-weight: 600 !important;
  }
  .viva-results-shell .badge.bg-danger {
    border: 1px solid rgba(239, 68, 68, 0.45) !important;
    background-color: rgba(127, 29, 29, 0.45) !important;
    color: #fca5a5 !important;
    font-weight: 600 !important;
  }
  .viva-results-shell .vr-filter-btn {
    border-radius: 999px;
    border: 1px solid rgba(148, 163, 184, 0.22);
    background: rgba(15, 23, 42, 0.8);
    color: #94a3b8;
    font-size: 13px;
    padding: 7px 14px;
    transition: all 150ms ease;
  }
  .viva-results-shell .vr-filter-btn:hover {
    color: #f8fafc;
    border-color: rgba(148, 163, 184, 0.45);
  }
  .viva-results-shell .vr-filter-btn.active {
    background: rgba(56, 189, 248, 0.14);
    border-color: #38bdf8;
    color: #7dd3fc;
  }
  .viva-results-shell .vr-exchange-card {
    background: rgba(11, 18, 32, 0.92);
    border: 1px solid rgba(148, 163, 184, 0.16);
    border-radius: 20px;
    overflow: hidden;
    transition: border-color 150ms ease, box-shadow 150ms ease;
  }
  .viva-results-shell .vr-exchange-card:hover {
    border-color: rgba(148, 163, 184, 0.3);
  }
  .viva-results-shell .vr-subbox {
    background: rgba(15, 23, 42, 0.85);
    border: 1px solid rgba(51, 65, 85, 0.8);
    border-radius: 14px;
    padding: 14px 16px;
  }
`

function getVerdictTheme(verdict) {
  if (verdict === 'correct') {
    return {
      bg: 'success',
      label: 'Correct',
      icon: 'bi-check-circle-fill',
      accent: '#22c55e',
    }
  }
  if (verdict === 'partially_correct') {
    return {
      bg: 'warning',
      label: 'Partially Correct',
      icon: 'bi-exclamation-circle-fill',
      accent: '#f59e0b',
    }
  }
  return {
    bg: 'danger',
    label: 'Incorrect',
    icon: 'bi-x-circle-fill',
    accent: '#ef4444',
  }
}

export default function VivaResultsView({
  results,
  computedMastery = null,
  onReset,
  resetLabel = 'Return to Home',
}) {
  const [filter, setFilter] = useState('all')
  const [expandedRows, setExpandedRows] = useState(() => {
    const map = {}
    const list = Array.isArray(results?.transcript) ? results.transcript : []
    // Auto-expand the first exchange (or first incorrect/partial) for immediate clarity
    const firstNeedsReview = list.find(
      (entry) => (entry?.verdict || entry?.evaluation?.verdict) !== 'correct'
    )
    const initialTarget = firstNeedsReview || list[0]
    if (initialTarget?.id) {
      map[initialTarget.id] = true
    }
    return map
  })

  const transcript = useMemo(
    () => (Array.isArray(results?.transcript) ? results.transcript : []),
    [results]
  )

  const filteredTranscript = useMemo(() => {
    if (filter === 'all') return transcript
    return transcript.filter((entry) => {
      const ev = entry?.evaluation || {}
      const score = Number(entry?.score ?? ev.score ?? 0)
      const verdict =
        entry?.verdict ||
        ev.verdict ||
        (score >= 7 ? 'correct' : score >= 4 ? 'partially_correct' : 'incorrect')
      return verdict === filter
    })
  }, [transcript, filter])

  const allExpanded = useMemo(
    () =>
      filteredTranscript.length > 0 &&
      filteredTranscript.every((entry) => Boolean(expandedRows[entry.id])),
    [filteredTranscript, expandedRows]
  )

  const toggleRow = (id) => {
    setExpandedRows((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  const toggleAllRows = () => {
    if (allExpanded) {
      setExpandedRows({})
    } else {
      const next = {}
      for (const entry of filteredTranscript) {
        if (entry?.id) next[entry.id] = true
      }
      setExpandedRows(next)
    }
  }

  if (!results) return null

  const accuracy = results.accuracy ?? 0
  const scoreColor =
    accuracy >= 70 ? '#22c55e' : accuracy >= 45 ? '#38bdf8' : '#f59e0b'
  const masteryPct = computedMastery?.percentage ?? accuracy
  const masteryColor =
    masteryPct >= 70 ? '#22c55e' : masteryPct >= 50 ? '#38bdf8' : '#f59e0b'
  const needsWorkCount = (results.incorrectCount || 0) + (results.partialCount || 0)

  const summaryCards = [
    {
      title: 'Viva Score',
      value: `${accuracy}%`,
      subtitle: `${results.averageScore}/10 avg · ${results.performanceLabel}`,
      color: scoreColor,
      progress: accuracy,
    },
    computedMastery
      ? {
          title: 'Mastery',
          value: `${masteryPct}%`,
          subtitle: computedMastery.label || 'BKT-based knowledge score',
          color: masteryColor,
          progress: masteryPct,
        }
      : {
          title: 'Assessment',
          value: results.performanceLabel,
          subtitle: 'Conceptual viva standing',
          color: scoreColor,
        },
    {
      title: 'Correct',
      value: results.correctCount,
      subtitle: 'Answers meeting viva standard',
      color: '#22c55e',
    },
    {
      title: 'Needs Work',
      value: needsWorkCount,
      subtitle: `${results.incorrectCount} incorrect · ${results.partialCount} partial`,
      color:
        results.incorrectCount > 0
          ? '#f87171'
          : results.partialCount > 0
          ? '#fbbf24'
          : '#22c55e',
    },
    {
      title: 'Time Elapsed',
      value: formatDuration(results.timeElapsedSeconds),
      subtitle: 'Active oral practice time',
    },
    {
      title: 'Exchanges',
      value: results.reviewedCount,
      subtitle: 'Questions graded in session',
    },
  ]

  return (
    <div className="viva-results-shell d-flex flex-column gap-4">
      <style>{RESULTS_STYLES}</style>

      {/* Hero Header */}
      <div className="vr-hero p-4 p-xl-5 d-flex flex-column flex-lg-row align-items-lg-center justify-content-between gap-3">
        <div>
          <div
            className="text-uppercase small mb-2 d-flex align-items-center gap-2"
            style={{ letterSpacing: '0.16em', color: '#7dd3fc' }}
          >
            <i className="bi bi-award-fill" />
            Practice Complete · Viva Assessment
          </div>
          <h2 className="m-0 fw-semibold" style={{ fontSize: 34, color: '#f8fafc' }}>
            Viva Results
          </h2>
          <p className="mt-2 mb-0" style={{ color: '#94a3b8', fontSize: 15 }}>
            {results.performanceLabel} — {results.reviewedCount} question
            {results.reviewedCount === 1 ? '' : 's'} reviewed with model answers and feedback.
          </p>
        </div>

        <div className="d-flex flex-wrap gap-2">
          {onReset ? (
            <Button
              type="button"
              variant="outline-info"
              onClick={onReset}
              style={{ minWidth: 168, minHeight: 46, borderRadius: 14, fontWeight: 500 }}
            >
              <i className="bi bi-arrow-repeat me-2" />
              {resetLabel}
            </Button>
          ) : null}
        </div>
      </div>

      {/* KPI Cards */}
      <Row className="g-3 row-cols-1 row-cols-sm-2 row-cols-lg-3">
        {summaryCards.map((card) => (
          <Col key={card.title}>
            <div className="vr-kpi-card h-100 d-flex flex-column justify-content-between">
              <div>
                <div
                  className="text-uppercase small mb-2 d-flex justify-content-between align-items-center"
                  style={{ letterSpacing: '0.13em', color: '#8a94a6', fontSize: 11.5 }}
                >
                  <span>{card.title}</span>
                  {card.color ? (
                    <span
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        backgroundColor: card.color,
                        boxShadow: `0 0 8px ${card.color}`,
                      }}
                    />
                  ) : null}
                </div>
                <div
                  className="fw-semibold"
                  style={{
                    fontSize: typeof card.value === 'string' && card.value.length > 10 ? 22 : 30,
                    lineHeight: 1.2,
                    color: card.color || '#f8fafc',
                  }}
                >
                  {card.value}
                </div>
              </div>

              <div className="mt-2">
                {typeof card.progress === 'number' ? (
                  <ProgressBar
                    now={card.progress}
                    style={{
                      height: 5,
                      backgroundColor: 'rgba(148, 163, 184, 0.16)',
                    }}
                    className="mb-2"
                    variant={
                      card.progress >= 70 ? 'success' : card.progress >= 45 ? 'info' : 'warning'
                    }
                  />
                ) : null}
                <div style={{ fontSize: 13, color: '#94a3b8', lineHeight: 1.4 }}>
                  {card.subtitle}
                </div>
              </div>
            </div>
          </Col>
        ))}
      </Row>

      {/* Strengths & Areas To Improve Summary */}
      <Row className="g-3">
        <Col lg={6}>
          <Card className="vr-panel h-100" body style={{ padding: 22 }}>
            <div className="d-flex align-items-center gap-2 mb-3">
              <span
                className="d-inline-flex align-items-center justify-content-center rounded-3"
                style={{
                  width: 34,
                  height: 34,
                  background: 'rgba(34, 197, 94, 0.14)',
                  border: '1px solid rgba(34, 197, 94, 0.35)',
                  color: '#4ade80',
                }}
              >
                <i className="bi bi-check-circle-fill" />
              </span>
              <div>
                <div
                  className="text-uppercase small fw-semibold"
                  style={{ letterSpacing: '0.12em', color: '#4ade80', fontSize: 12 }}
                >
                  Strengths
                </div>
                <div style={{ color: '#94a3b8', fontSize: 12.5 }}>
                  Concepts you articulated well
                </div>
              </div>
            </div>

            {Array.isArray(results.strengths) && results.strengths.length > 0 ? (
              <ul className="m-0 ps-3 d-flex flex-column gap-2" style={{ color: '#e2e8f0', lineHeight: 1.6 }}>
                {results.strengths.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            ) : (
              <div style={{ color: '#94a3b8', lineHeight: 1.6, fontSize: 14 }}>
                No strong conceptual matches yet. Review the feedback and model answers below, then try another pass.
              </div>
            )}
          </Card>
        </Col>

        <Col lg={6}>
          <Card className="vr-panel h-100" body style={{ padding: 22 }}>
            <div className="d-flex align-items-center gap-2 mb-3">
              <span
                className="d-inline-flex align-items-center justify-content-center rounded-3"
                style={{
                  width: 34,
                  height: 34,
                  background: 'rgba(245, 158, 11, 0.14)',
                  border: '1px solid rgba(245, 158, 11, 0.35)',
                  color: '#fbbf24',
                }}
              >
                <i className="bi bi-lightbulb-fill" />
              </span>
              <div>
                <div
                  className="text-uppercase small fw-semibold"
                  style={{ letterSpacing: '0.12em', color: '#fbbf24', fontSize: 12 }}
                >
                  Areas To Improve
                </div>
                <div style={{ color: '#94a3b8', fontSize: 12.5 }}>
                  Focus points for your next practice
                </div>
              </div>
            </div>

            {Array.isArray(results.areasToImprove) && results.areasToImprove.length > 0 ? (
              <ul className="m-0 ps-3 d-flex flex-column gap-2" style={{ color: '#e2e8f0', lineHeight: 1.6 }}>
                {results.areasToImprove.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            ) : (
              <div style={{ color: '#94a3b8', lineHeight: 1.6, fontSize: 14 }}>
                Great work — your answers covered the key concepts accurately.
              </div>
            )}
          </Card>
        </Col>
      </Row>

      {/* Detailed Transcript & Evaluation Breakdown */}
      <Card className="vr-panel p-4 p-xl-5">
        <div className="d-flex flex-column flex-lg-row align-items-lg-center justify-content-between gap-3 mb-4">
          <div>
            <div
              className="text-uppercase small mb-1"
              style={{ letterSpacing: '0.16em', color: '#8a94a6' }}
            >
              Question-by-Question Review
            </div>
            <h3 className="m-0 fw-semibold" style={{ fontSize: 26, color: '#f8fafc' }}>
              Examiner &amp; student exchanges
            </h3>
          </div>

          <div className="d-flex flex-wrap align-items-center gap-2">
            <button
              type="button"
              className={`vr-filter-btn ${filter === 'all' ? 'active' : ''}`}
              onClick={() => setFilter('all')}
            >
              All ({transcript.length})
            </button>
            <button
              type="button"
              className={`vr-filter-btn ${filter === 'correct' ? 'active' : ''}`}
              onClick={() => setFilter('correct')}
            >
              Correct ({results.correctCount})
            </button>
            {results.partialCount > 0 ? (
              <button
                type="button"
                className={`vr-filter-btn ${filter === 'partially_correct' ? 'active' : ''}`}
                onClick={() => setFilter('partially_correct')}
              >
                Partial ({results.partialCount})
              </button>
            ) : null}
            <button
              type="button"
              className={`vr-filter-btn ${filter === 'incorrect' ? 'active' : ''}`}
              onClick={() => setFilter('incorrect')}
            >
              Incorrect ({results.incorrectCount})
            </button>
            {filteredTranscript.length > 0 ? (
              <button
                type="button"
                className="vr-filter-btn"
                onClick={toggleAllRows}
              >
                {allExpanded ? 'Collapse All' : 'Expand All'}
              </button>
            ) : null}
          </div>
        </div>

        <div className="d-flex flex-column gap-3">
          {filteredTranscript.length > 0 ? (
            filteredTranscript.map((entry, idx) => {
              const expanded = Boolean(expandedRows[entry.id])
              const ev = entry.evaluation || {}
              const score = Number(entry.score ?? ev.score ?? 0)
              const maxScore = Number(entry.maxScore ?? ev.max_score ?? 10)
              const verdict =
                entry.verdict ||
                ev.verdict ||
                (score >= 7
                  ? 'correct'
                  : score >= 4
                  ? 'partially_correct'
                  : 'incorrect')
              const theme = getVerdictTheme(verdict)
              const feedbackText = entry.feedback || ev.feedback || ''
              const expectedText = entry.expectedAnswer || ev.expected_answer || ''
              const itemStrengths = Array.isArray(entry.strengths)
                ? entry.strengths
                : Array.isArray(ev.strengths)
                ? ev.strengths
                : []
              const itemImprovements = Array.isArray(entry.areasToImprove)
                ? entry.areasToImprove
                : Array.isArray(ev.areas_to_improve)
                ? ev.areas_to_improve
                : []
              const qNum = entry.questionNumber || idx + 1

              return (
                <div
                  key={entry.id}
                  className="vr-exchange-card"
                  style={{ borderLeft: `4px solid ${theme.accent}` }}
                >
                  <button
                    type="button"
                    className="w-100 border-0 bg-transparent text-start p-3 p-md-4"
                    onClick={() => toggleRow(entry.id)}
                    style={{ outline: 'none' }}
                  >
                    <div className="d-flex align-items-start justify-content-between gap-3">
                      <div className="flex-grow-1">
                        <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
                          <Badge bg="" className="vr-pill rounded-pill px-3 py-2">
                            Q{qNum}
                          </Badge>
                          <Badge bg={theme.bg} className="rounded-pill px-3 py-2">
                            <i className={`bi ${theme.icon} me-1`} />
                            {theme.label}
                          </Badge>
                          <Badge bg="" className="vr-pill rounded-pill px-3 py-2">
                            Score: {score}/{maxScore}
                          </Badge>
                          {entry.subjectName && entry.subjectName !== 'General' ? (
                            <Badge bg="" className="vr-pill rounded-pill px-3 py-2">
                              {entry.subjectName}
                            </Badge>
                          ) : null}
                          <Badge bg="" className="vr-pill rounded-pill px-3 py-2">
                            {entry.category || 'General'}
                          </Badge>
                        </div>

                        <div
                          className="fw-semibold mb-2"
                          style={{ color: '#f8fafc', fontSize: 17, lineHeight: 1.45 }}
                        >
                          {entry.examinerText}
                        </div>

                        <div style={{ color: '#cbd5e1', fontSize: 14.5, lineHeight: 1.5 }}>
                          <span style={{ color: '#8a94a6' }}>Your answer:</span>{' '}
                          {entry.studentText}
                        </div>
                      </div>

                      <span
                        className="d-inline-flex align-items-center justify-content-center rounded-circle flex-shrink-0"
                        style={{
                          width: 34,
                          height: 34,
                          background: 'rgba(30, 41, 59, 0.9)',
                          border: '1px solid rgba(148, 163, 184, 0.2)',
                          color: '#94a3b8',
                        }}
                      >
                        <i
                          className={`bi ${expanded ? 'bi-chevron-up' : 'bi-chevron-down'}`}
                          aria-hidden="true"
                        />
                      </span>
                    </div>
                  </button>

                  <Collapse in={expanded}>
                    <div>
                      <div className="px-3 px-md-4 pb-4 pt-1 d-flex flex-column gap-3">
                        <div style={{ height: 1, background: 'rgba(148, 163, 184, 0.14)' }} />

                        {feedbackText ? (
                          <div className="vr-subbox">
                            <div
                              className="small fw-semibold text-uppercase mb-1"
                              style={{ letterSpacing: '0.1em', color: '#94a3b8', fontSize: 11.5 }}
                            >
                              Examiner Feedback
                            </div>
                            <div style={{ color: '#f1f5f9', fontSize: 14.5, lineHeight: 1.6 }}>
                              {feedbackText}
                            </div>
                          </div>
                        ) : null}

                        {(itemStrengths.length > 0 || itemImprovements.length > 0) ? (
                          <Row className="g-3">
                            {itemStrengths.length > 0 ? (
                              <Col md={itemImprovements.length > 0 ? 6 : 12}>
                                <div
                                  className="vr-subbox h-100"
                                  style={{ borderColor: 'rgba(34, 197, 94, 0.28)' }}
                                >
                                  <div
                                    className="small fw-semibold text-uppercase mb-2"
                                    style={{ letterSpacing: '0.1em', color: '#4ade80', fontSize: 11.5 }}
                                  >
                                    <i className="bi bi-check2 me-1" />
                                    What You Got Right
                                  </div>
                                  <ul
                                    className="m-0 ps-3 d-flex flex-column gap-1"
                                    style={{ color: '#e2e8f0', fontSize: 14, lineHeight: 1.55 }}
                                  >
                                    {itemStrengths.map((s) => (
                                      <li key={s}>{s}</li>
                                    ))}
                                  </ul>
                                </div>
                              </Col>
                            ) : null}

                            {itemImprovements.length > 0 ? (
                              <Col md={itemStrengths.length > 0 ? 6 : 12}>
                                <div
                                  className="vr-subbox h-100"
                                  style={{ borderColor: 'rgba(245, 158, 11, 0.3)' }}
                                >
                                  <div
                                    className="small fw-semibold text-uppercase mb-2"
                                    style={{ letterSpacing: '0.1em', color: '#fbbf24', fontSize: 11.5 }}
                                  >
                                    <i className="bi bi-arrow-up-right-circle me-1" />
                                    Areas To Improve
                                  </div>
                                  <ul
                                    className="m-0 ps-3 d-flex flex-column gap-1"
                                    style={{ color: '#e2e8f0', fontSize: 14, lineHeight: 1.55 }}
                                  >
                                    {itemImprovements.map((a) => (
                                      <li key={a}>{a}</li>
                                    ))}
                                  </ul>
                                </div>
                              </Col>
                            ) : null}
                          </Row>
                        ) : null}

                        {expectedText ? (
                          <div
                            className="vr-subbox"
                            style={{
                              background: 'rgba(14, 116, 144, 0.12)',
                              borderColor: 'rgba(56, 189, 248, 0.28)',
                            }}
                          >
                            <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-1">
                              <span
                                className="small fw-semibold text-uppercase"
                                style={{ letterSpacing: '0.1em', color: '#7dd3fc', fontSize: 11.5 }}
                              >
                                <i className="bi bi-journal-check me-1" />
                                Expected / Model Answer
                              </span>
                              {entry.sourceLabel ? (
                                <span style={{ color: '#94a3b8', fontSize: 12 }}>
                                  Source: {entry.sourceLabel}
                                </span>
                              ) : null}
                            </div>
                            <div style={{ color: '#e0f2fe', fontSize: 14.5, lineHeight: 1.6 }}>
                              {expectedText}
                            </div>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </Collapse>
                </div>
              )
            })
          ) : (
            <div className="vr-subbox text-center py-4" style={{ color: '#94a3b8' }}>
              No exchanges match the selected filter.
            </div>
          )}
        </div>
      </Card>
    </div>
  )
}
