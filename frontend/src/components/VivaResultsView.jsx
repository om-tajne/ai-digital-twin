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
    background: #0F172A;
    border: 1px solid #1E293B;
    border-radius: 20px;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.35);
  }
  .viva-results-shell .vr-header-badge {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    background: rgba(56, 189, 248, 0.1);
    border: 1px solid rgba(56, 189, 248, 0.25);
    border-radius: 20px;
    padding: 4px 12px;
    font-size: 12px;
    font-weight: 600;
    color: #38bdf8;
    margin-bottom: 10px;
  }
  .viva-results-shell .vr-pulsing-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #38bdf8;
    box-shadow: 0 0 8px #38bdf8;
  }
  .viva-results-shell .vr-kpi-card {
    background: #131E32;
    border: 1px solid #1E293B;
    border-radius: 16px;
    padding: 20px;
    transition: border-color 150ms ease, transform 150ms ease;
  }
  .viva-results-shell .vr-kpi-card:hover {
    border-color: rgba(56, 189, 248, 0.45);
    transform: translateY(-1px);
  }
  .viva-results-shell .vr-note-bar {
    background: #0F172A;
    border: 1px solid #1E293B;
    border-radius: 16px;
    padding: 16px 20px;
  }
  .viva-results-shell .vr-btn-secondary {
    background: #1E293B;
    border: 1px solid #334155;
    color: #cbd5e1;
    font-size: 14px;
    font-weight: 500;
    padding: 10px 18px;
    border-radius: 10px;
    transition: all 0.2s ease;
  }
  .viva-results-shell .vr-btn-secondary:hover {
    background: #334155;
    color: #ffffff;
  }
  .viva-results-shell .vr-pill {
    border: 1px solid #334155 !important;
    background-color: #1E293B !important;
    color: #cbd5e1 !important;
    font-weight: 500 !important;
    font-size: 12px;
  }
  .viva-results-shell .badge.bg-success {
    border: 1px solid rgba(34, 197, 94, 0.45) !important;
    background-color: rgba(20, 83, 45, 0.45) !important;
    color: #4ade80 !important;
    font-weight: 500 !important;
  }
  .viva-results-shell .badge.bg-warning {
    border: 1px solid rgba(245, 158, 11, 0.45) !important;
    background-color: rgba(120, 53, 15, 0.45) !important;
    color: #fbbf24 !important;
    font-weight: 500 !important;
  }
  .viva-results-shell .badge.bg-danger {
    border: 1px solid rgba(239, 68, 68, 0.45) !important;
    background-color: rgba(127, 29, 29, 0.45) !important;
    color: #fca5a5 !important;
    font-weight: 500 !important;
  }
  .viva-results-shell .vr-review-row {
    background: #131E32;
    border: 1px solid #1E293B;
    border-radius: 16px;
    overflow: hidden;
    transition: border-color 150ms ease;
  }
  .viva-results-shell .vr-review-row:hover {
    border-color: rgba(56, 189, 248, 0.45);
  }
  .viva-results-shell .vr-review-toggle {
    cursor: pointer;
    user-select: none;
  }
  .viva-results-shell .vr-divider {
    border-color: #1E293B !important;
    opacity: 1;
  }
`

function getVerdictTheme(verdict) {
  if (verdict === 'correct') {
    return {
      bg: 'success',
      label: 'Correct',
    }
  }
  if (verdict === 'partially_correct') {
    return {
      bg: 'warning',
      label: 'Partial',
    }
  }
  return {
    bg: 'danger',
    label: 'Incorrect',
  }
}

export default function VivaResultsView({
  results,
  computedMastery = null,
  onReset,
  resetLabel = 'Return to Home',
}) {
  const [expandedRows, setExpandedRows] = useState({})

  const transcript = useMemo(
    () => (Array.isArray(results?.transcript) ? results.transcript : []),
    [results]
  )

  const toggleRow = (id) => {
    setExpandedRows((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  if (!results) return null

  const accuracy = results.accuracy ?? 0
  const scoreColor =
    accuracy >= 70 ? '#22c55e' : accuracy >= 50 ? '#38bdf8' : '#f59e0b'
  const masteryPct = computedMastery?.percentage ?? accuracy
  const masteryColor =
    masteryPct >= 70 ? '#22c55e' : masteryPct >= 50 ? '#38bdf8' : '#f59e0b'
  const incorrectTotal = (results.incorrectCount || 0) + (results.partialCount || 0)

  const summaryCards = [
    {
      title: 'Accuracy',
      value: `${accuracy}%`,
      subtitle: 'Score across all submitted questions',
      color: scoreColor,
      progress: accuracy,
    },
    {
      title: 'Mastery',
      value: `${masteryPct}%`,
      subtitle: computedMastery?.label || 'BKT-based knowledge score',
      color: masteryColor,
      progress: masteryPct,
    },
    {
      title: 'Correct',
      value: results.correctCount || 0,
      subtitle: 'Answers matching expected concepts',
      color: '#22c55e',
    },
    {
      title: 'Incorrect',
      value: incorrectTotal,
      subtitle:
        results.partialCount > 0
          ? `${results.incorrectCount} incorrect · ${results.partialCount} partial`
          : 'Questions needing another pass',
      color: incorrectTotal > 0 ? '#f87171' : '#22c55e',
    },
    {
      title: 'Time Elapsed',
      value: formatDuration(results.timeElapsedSeconds),
      subtitle: 'Total active viva time',
    },
    {
      title: 'Items Reviewed',
      value: results.reviewedCount || transcript.length,
      subtitle: 'Question set included in this run',
    },
  ]

  return (
    <div className="viva-results-shell d-flex flex-column gap-4">
      <style>{RESULTS_STYLES}</style>

      {/* Hero Header */}
      <div className="vr-hero p-4 p-xl-5 d-flex flex-column flex-lg-row align-items-lg-center justify-content-between gap-3">
        <div>
          <div className="vr-header-badge">
            <span className="vr-pulsing-dot" />
            <span>Practice Complete</span>
          </div>
          <h2 className="m-0 fw-semibold" style={{ fontSize: 34, color: '#f8fafc' }}>
            Viva Results
          </h2>
        </div>

        <div className="d-flex flex-wrap gap-2">
          {onReset ? (
            <Button
              type="button"
              variant="secondary"
              className="vr-btn-secondary"
              onClick={onReset}
              style={{ minWidth: 168 }}
            >
              {resetLabel}
            </Button>
          ) : null}
        </div>
      </div>

      {/* KPI Cards */}
      <Row className="g-3 row-cols-1 row-cols-md-2 row-cols-xl-6">
        {summaryCards.map((card) => (
          <Col key={card.title}>
            <div className="vr-kpi-card h-100 d-flex flex-column justify-content-between">
              <div>
                <div
                  className="text-uppercase small mb-2 d-flex justify-content-between align-items-center"
                  style={{ letterSpacing: '0.13em', color: '#94a3b8', fontSize: 11.5 }}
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
                    fontSize: 30,
                    lineHeight: 1.15,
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
                      backgroundColor: '#0B1120',
                    }}
                    className="mb-2"
                    variant={
                      card.progress >= 70 ? 'success' : card.progress >= 50 ? 'info' : 'warning'
                    }
                  />
                ) : null}
                <div
                  className="text-truncate"
                  style={{ fontSize: 12.5, color: '#94a3b8', lineHeight: 1.4 }}
                  title={card.subtitle}
                >
                  {card.subtitle}
                </div>
              </div>
            </div>
          </Col>
        ))}
      </Row>

      {/* Compact Note Bar */}
      <div className="vr-note-bar d-flex flex-wrap align-items-center justify-content-between gap-2">
        <div style={{ color: '#94a3b8', fontSize: 14 }}>
          Expanded rows show your answer and the expected answer for each item.
        </div>
        <div style={{ color: '#cbd5e1', fontSize: 14 }}>
          {results.reviewedCount || transcript.length} question
          {(results.reviewedCount || transcript.length) === 1 ? '' : 's'} reviewed
        </div>
      </div>

      {/* Question Review Breakdown (matching Quiz Mode) */}
      <Card className="vr-panel p-4 p-xl-5">
        <div className="d-flex align-items-center justify-content-between gap-3 mb-4">
          <div>
            <div
              className="text-uppercase small mb-2"
              style={{ letterSpacing: '0.16em', color: '#94a3b8' }}
            >
              Breakdown
            </div>
            <h3 className="m-0 fw-semibold" style={{ fontSize: 28, color: '#f8fafc' }}>
              Question review
            </h3>
          </div>

          <Badge bg="" className="vr-pill rounded-pill px-3 py-2">
            Viva Mode
          </Badge>
        </div>

        <div className="d-flex flex-column gap-3">
          {transcript.length > 0 ? (
            transcript.map((entry, idx) => {
              const rowId = entry.id || `viva-row-${idx}`
              const expanded = Boolean(expandedRows[rowId])
              const ev = entry.evaluation || {}
              const score = Number(entry.score ?? ev.score ?? 0)
              const verdict =
                entry.verdict ||
                ev.verdict ||
                (score >= 7
                  ? 'correct'
                  : score >= 4
                  ? 'partially_correct'
                  : 'incorrect')
              const theme = getVerdictTheme(verdict)
              const expectedText = entry.expectedAnswer || ev.expected_answer || ''

              return (
                <div key={rowId} className="vr-review-row">
                  <button
                    type="button"
                    className="vr-review-toggle w-100 border-0 bg-transparent text-start text-light p-3 p-md-4"
                    onClick={() => toggleRow(rowId)}
                    style={{ outline: 'none' }}
                  >
                    <div className="d-flex align-items-start justify-content-between gap-3">
                      <div className="flex-grow-1">
                        <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
                          <Badge bg="" className="vr-pill rounded-pill px-3 py-2">
                            {entry.subjectName || 'General'}
                          </Badge>
                          <Badge bg="" className="vr-pill rounded-pill px-3 py-2">
                            {entry.category || 'General'}
                          </Badge>
                          <Badge bg={theme.bg} className="rounded-pill px-3 py-2">
                            {theme.label}
                          </Badge>
                        </div>

                        <div style={{ color: '#e2e8f0', fontSize: 15, lineHeight: 1.5 }}>
                          {entry.examinerText}
                        </div>
                      </div>

                      <i
                        className={`bi ${expanded ? 'bi-chevron-up' : 'bi-chevron-down'}`}
                        aria-hidden="true"
                        style={{ color: '#94a3b8', fontSize: 18 }}
                      />
                    </div>
                  </button>

                  <Collapse in={expanded}>
                    <div>
                      <div className="px-3 px-md-4 pb-4 pt-0">
                        <hr className="vr-divider my-0 mb-3" />

                        <div style={{ color: '#e2e8f0', lineHeight: 1.6, fontSize: 14.5 }}>
                          <div className="mb-2">
                            <span style={{ color: '#94a3b8' }}>Source:</span>{' '}
                            {entry.sourceLabel || 'Generated'}
                          </div>

                          <div className="mb-2">
                            <span style={{ color: '#94a3b8' }}>Your answer:</span>{' '}
                            {entry.studentText || 'No answer provided.'}
                          </div>

                          <div>
                            <span style={{ color: '#94a3b8' }}>Expected answer:</span>{' '}
                            {expectedText || 'Unavailable'}
                          </div>
                        </div>
                      </div>
                    </div>
                  </Collapse>
                </div>
              )
            })
          ) : (
            <div className="text-center py-4" style={{ color: '#94a3b8' }}>
              No Viva responses recorded in this run.
            </div>
          )}
        </div>
      </Card>
    </div>
  )
}
