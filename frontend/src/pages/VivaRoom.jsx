
import { useEffect, useState } from 'react'
import { Badge, Button, Card, ProgressBar, Row, Col } from 'react-bootstrap'

const vivaStyles = `
.viva-room {
  color: #F8FAFC;
}

.viva-room .hero-shell,
.viva-room .panel-surface {
  background: linear-gradient(145deg, #1E293B, #102A35);
  border: 1px solid rgba(94, 234, 212, 0.18);
  border-radius: 24px;
  box-shadow: 0 18px 45px rgba(0, 0, 0, 0.25);
}

.viva-room .viva-inner-card {
  background: #0F172A;
  border: 1px solid rgba(94, 234, 212, 0.18);
  border-radius: 22px;
  padding: 24px;
  height: 100%;
}

.viva-room .viva-option {
  width: 100%;
  padding: 18px 20px;
  border-radius: 16px;
  border: 1px solid rgba(94, 234, 212, 0.18);
  background: #1E293B;
  color: #F8FAFC;
  cursor: pointer;
  transition: all 0.25s ease;
  display: flex;
  align-items: center;
  gap: 15px;
  text-align: left;
}

.viva-room .viva-option:hover {
  border-color: #F97316;
  background: rgba(249, 115, 22, 0.1);
  transform: translateY(-2px);
}

.viva-room .viva-option.active {
  border: 2px solid #14B8A6;
  background: rgba(20, 184, 166, 0.13);
  box-shadow: 0 0 0 1px rgba(20, 184, 166, 0.12);
}

.viva-room .option-letter {
  width: 42px;
  height: 42px;
  border-radius: 50%;
  background: #334155;
  color: #F8FAFC;
  font-weight: 700;
  font-size: 16px;
  flex: 0 0 auto;
  transition: all 0.2s ease;
}

.viva-room .viva-option.active .option-letter {
  background: #14B8A6;
  color: #0F172A;
}

.viva-room .selected-check {
  color: #5EEAD4;
  font-size: 21px;
}

.viva-room .viva-avatar {
  width: 110px;
  height: 110px;
  border-radius: 50%;
  background: linear-gradient(145deg, #0F766E, #134E4A);
  border: 1px solid rgba(94, 234, 212, 0.3);
  color: #5EEAD4;
  font-size: 38px;
}

.viva-room .answer-preview {
  min-height: 130px;
  background: #1E293B;
  border: 1px solid rgba(94, 234, 212, 0.18);
  color: #CBD5E1;
}

.viva-room .summary-badge,
.viva-room .badge {
  border: 1px solid rgba(94, 234, 212, 0.2) !important;
  background: #1E293B !important;
  color: #5EEAD4 !important;
  font-weight: 500 !important;
}

.viva-room .progress {
  background-color: #334155 !important;
  border-radius: 30px;
  overflow: hidden;
}

.viva-room .progress-bar {
  background: linear-gradient(90deg, #0F766E, #5EEAD4) !important;
}

.viva-room .btn-primary {
  background: linear-gradient(135deg, #0D9488, #14B8A6) !important;
  border: 1px solid #14B8A6 !important;
  color: #FFFFFF !important;
  font-weight: 600;
  transition: all 0.25s ease;
}

.viva-room .btn-primary:hover:not(:disabled) {
  background: linear-gradient(135deg, #F97316, #EA580C) !important;
  border-color: #F97316 !important;
  transform: translateY(-2px);
}

.viva-room .btn-success {
  background: linear-gradient(135deg, #0F766E, #14B8A6) !important;
  border: 1px solid #14B8A6 !important;
  color: #FFFFFF !important;
  font-weight: 600;
}

.viva-room .btn-success:hover:not(:disabled) {
  background: linear-gradient(135deg, #F97316, #EA580C) !important;
  border-color: #F97316 !important;
}

.viva-room .btn-outline-danger {
  color: #FDBA74 !important;
  border-color: #F97316 !important;
}

.viva-room .btn-outline-danger:hover {
  background: #F97316 !important;
  color: #FFFFFF !important;
}

.viva-room .btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.viva-room .alert-warning {
  background: rgba(249, 115, 22, 0.1);
  border: 1px solid rgba(249, 115, 22, 0.4);
  color: #FDBA74;
}

@media (max-width: 768px) {
  .viva-room .hero-shell,
  .viva-room .panel-surface {
    border-radius: 18px;
  }

  .viva-room .viva-inner-card {
    padding: 18px;
  }

  .viva-room h2 {
    font-size: 27px !important;
  }

  .viva-room h3 {
    font-size: 23px !important;
  }

  .viva-room .viva-option {
    padding: 14px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .viva-room *,
  .viva-room *::before,
  .viva-room *::after {
    transition: none !important;
    animation: none !important;
  }
}
`

export default function VivaRoom({
  questions = [],
  initialQuestionIndex = 0,
  onComplete,
}) {
  const [currentIndex, setCurrentIndex] = useState(initialQuestionIndex || 0)
  const [selectedAnswer, setSelectedAnswer] = useState(null)
  const [answers, setAnswers] = useState([])

  const currentQuestion = questions[currentIndex] || null

  useEffect(() => {
    const existingAnswer = answers.find(
      (item) => item.questionId === currentQuestion?.id
    )

    setSelectedAnswer(existingAnswer?.selectedAnswer ?? null)
  }, [currentIndex, currentQuestion?.id])

  if (!currentQuestion) {
    return (
      <div className="viva-room">
        <style>{vivaStyles}</style>
        <Card className="panel-surface p-5 text-center">
          <h4 style={{ color: '#F8FAFC' }}>No Viva questions available</h4>
          <p style={{ color: '#94A3B8' }}>
            Please return to setup and generate the Viva questions again.
          </p>
        </Card>
      </div>
    )
  }

  const progress = questions.length
    ? ((currentIndex + 1) / questions.length) * 100
    : 0

  const getOptions = () => {
    const rawOptions =
      currentQuestion.options ||
      currentQuestion.choices ||
      currentQuestion.answers ||
      []

    return rawOptions.slice(0, 4).map((option, index) => {
      if (typeof option === 'string') {
        return {
          label: String.fromCharCode(65 + index),
          text: option,
          value: option,
        }
      }

      const text =
        option?.text ||
        option?.option ||
        option?.answer ||
        option?.value ||
        ''

      return {
        label:
          option?.label ||
          option?.key ||
          String.fromCharCode(65 + index),
        text,
        value: option?.value || text,
      }
    })
  }

  const options = getOptions()

  const selectAnswer = (option) => {
    setSelectedAnswer(option.value)

    setAnswers((previous) => {
      const filtered = previous.filter(
        (item) => item.questionId !== currentQuestion.id
      )

      return [
        ...filtered,
        {
          questionId: currentQuestion.id || currentIndex,
          question: currentQuestion.question,
          selectedAnswer: option.value,
          selectedOption: option.text,
          subjectName: currentQuestion.subjectName || 'General',
          category: currentQuestion.category || 'General',
          sourceLabel: currentQuestion.sourceLabel || 'Generated',
        },
      ]
    })
  }

  const nextQuestion = () => {
    if (selectedAnswer === null) return

    setCurrentIndex((previous) =>
      Math.min(questions.length - 1, previous + 1)
    )
  }

  const endViva = () => {
    onComplete?.(answers)
  }

  return (
    <div className="viva-room">
      <style>{vivaStyles}</style>

      <div className="d-flex flex-column gap-4">

        {/* Header */}
        <div className="hero-shell p-4 p-xl-5 d-flex flex-column flex-lg-row align-items-lg-center justify-content-between gap-3">
          <div>
            <div
              className="text-uppercase small mb-2"
              style={{
                letterSpacing: '0.16em',
                color: '#94A3B8',
              }}
            >
              Viva Room
            </div>

            <h2
              className="m-0 fw-semibold"
              style={{
                fontSize: 34,
                color: '#F8FAFC',
              }}
            >
              Question {currentIndex + 1} of {questions.length}
            </h2>
          </div>

          <Badge className="summary-badge rounded-pill px-3 py-2">
            <i className="bi bi-list-check me-2" />
            MCQ VIVA
          </Badge>
        </div>

        {/* Main Card */}
        <Card className="panel-surface p-4 p-xl-5">
          <ProgressBar
            now={progress}
            style={{ height: 10 }}
            className="mb-4"
          />

          <Row className="g-4">
            <Col lg={8}>
              <Card className="viva-inner-card">

                <div className="d-flex flex-wrap gap-2 mb-3">
                  <Badge className="summary-badge rounded-pill px-3 py-2">
                    {currentQuestion.subjectName || 'General'}
                  </Badge>

                  <Badge className="summary-badge rounded-pill px-3 py-2">
                    {currentQuestion.category || 'General'}
                  </Badge>
                </div>

                <div
                  className="text-uppercase small mb-2"
                  style={{
                    letterSpacing: '0.14em',
                    color: '#94A3B8',
                  }}
                >
                  Viva Question
                </div>

                <h3
                  className="mb-4"
                  style={{
                    fontSize: 27,
                    lineHeight: 1.4,
                    color: '#F8FAFC',
                  }}
                >
                  {currentQuestion.question}
                </h3>

                <div className="d-flex flex-column gap-3">
                  {options.map((option, index) => {
                    const isSelected = selectedAnswer === option.value

                    return (
                      <button
                        key={`${option.label}-${index}`}
                        type="button"
                        onClick={() => selectAnswer(option)}
                        className={`viva-option ${isSelected ? 'active' : ''}`}
                      >
                        <span className="option-letter d-flex align-items-center justify-content-center">
                          {option.label}
                        </span>

                        <span
                          style={{
                            fontSize: 16,
                            lineHeight: 1.5,
                            fontWeight: isSelected ? 600 : 400,
                          }}
                        >
                          {option.text}
                        </span>

                        {isSelected && (
                          <i className="bi bi-check-circle-fill selected-check ms-auto" />
                        )}
                      </button>
                    )
                  })}
                </div>

                {options.length < 4 && (
                  <div className="alert alert-warning mt-4 mb-0">
                    <i className="bi bi-exclamation-triangle me-2" />
                    This question does not contain 4 options. Please regenerate
                    the Viva questions.
                  </div>
                )}
              </Card>
            </Col>

            {/* Right Side */}
            <Col lg={4}>
              <Card className="viva-inner-card">
                <div className="text-center">
                  <div className="viva-avatar mx-auto mb-3 d-flex align-items-center justify-content-center">
                    <i className="bi bi-person-video3" />
                  </div>

                  <h5 style={{ color: '#F8FAFC' }}>
                    {selectedAnswer !== null ? 'Answer Selected' : 'Select an Answer'}
                  </h5>

                  <p style={{ color: '#94A3B8', fontSize: 13 }}>
                    Choose one of the four options
                  </p>
                </div>

                <div className="answer-preview mt-3 rounded-4 p-3">
                  <div
                    className="small mb-2"
                    style={{ color: '#94A3B8' }}
                  >
                    Your answer
                  </div>

                  {selectedAnswer !== null ? (
                    <div>
                      <div
                        className="mb-2"
                        style={{
                          color: '#5EEAD4',
                          fontWeight: 600,
                        }}
                      >
                        Selected Option
                      </div>

                      <div style={{ color: '#F8FAFC' }}>
                        {options.find(
                          (option) => option.value === selectedAnswer
                        )?.text || selectedAnswer}
                      </div>
                    </div>
                  ) : (
                    <span style={{ color: '#94A3B8' }}>
                      No option selected yet.
                    </span>
                  )}
                </div>

                <div className="mt-4">
                  <div
                    className="d-flex justify-content-between small mb-2"
                    style={{ color: '#94A3B8' }}
                  >
                    <span>Progress</span>
                    <span>
                      {currentIndex + 1}/{questions.length}
                    </span>
                  </div>

                  <ProgressBar
                    now={progress}
                    style={{ height: 7 }}
                  />
                </div>
              </Card>
            </Col>
          </Row>

          {/* Bottom Controls */}
          <div
            className="d-flex flex-column flex-md-row align-items-stretch align-items-md-center justify-content-between gap-3 mt-4 pt-4"
            style={{
              borderTop: '1px solid rgba(94, 234, 212, 0.16)',
            }}
          >
            <div style={{ color: '#94A3B8' }}>
              {answers.length} answer{answers.length === 1 ? '' : 's'} recorded
            </div>

            <div className="d-flex flex-wrap gap-2">
              {currentIndex < questions.length - 1 ? (
                <Button
                  type="button"
                  variant="primary"
                  onClick={nextQuestion}
                  disabled={selectedAnswer === null}
                >
                  Next Question
                  <i className="bi bi-arrow-right ms-2" />
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="success"
                  onClick={endViva}
                  disabled={selectedAnswer === null}
                >
                  <i className="bi bi-check-circle me-2" />
                  Finish Viva
                </Button>
              )}

              <Button
                type="button"
                variant="outline-danger"
                onClick={endViva}
              >
                <i className="bi bi-stop-circle me-2" />
                End Viva
              </Button>
            </div>
          </div>
        </Card>
      </div>
    </div>
  )
}
