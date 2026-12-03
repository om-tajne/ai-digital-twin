import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Badge,
  Card,
  Col,
  ProgressBar,
  Row,
  Spinner,
} from "react-bootstrap";
import { AuthContext } from "../context/AuthContext";
import { FASTAPI_URL } from "../config";
import { authFetch } from "../utils/authFetch";

const API_URL = FASTAPI_URL;

export default function StudentProfile() {
  const { user } = useContext(AuthContext);

  const studentId = user?.student_id || user?.id;
  const [mastery, setMastery] = useState([]);
  const [loading, setLoading] = useState(Boolean(studentId));
  const [error, setError] = useState("");
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const loadMasteryData = useCallback(async (id) => {
    const response = await authFetch(`${API_URL}/api/v1/mastery/${id}`);

    if (!response.ok) {
      throw new Error(`Failed to fetch mastery data: ${response.status}`);
    }

    const data = await response.json();

    return Array.isArray(data)
      ? data
      : Array.isArray(data.mastery)
      ? data.mastery
      : Array.isArray(data.data)
      ? data.data
      : [];
  }, []);

  // Manual refresh (Retry button, window focus)
  const fetchMastery = useCallback(
    async ({ silent = false } = {}) => {
      if (!studentId) {
        if (!isMountedRef.current) return;
        setMastery([]);
        setError("Student ID not found. Please login again.");
        setLoading(false);
        return;
      }

      try {
        if (!silent) {
          setLoading(true);
        }
        setError("");
        const masteryData = await loadMasteryData(studentId);
        if (isMountedRef.current) {
          setMastery(masteryData);
        }
      } catch (err) {
        console.error("Failed to fetch mastery:", err);
        if (isMountedRef.current) {
          setError("Unable to load mastery data. Please try again.");
          if (!silent) {
            setMastery([]);
          }
        }
      } finally {
        if (isMountedRef.current && !silent) {
          setLoading(false);
        }
      }
    },
    [studentId, loadMasteryData]
  );

  // Initial load (cancellation-safe)
  useEffect(() => {
    if (!studentId) {
      setMastery([]);
      setError("Student ID not found. Please login again.");
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);

    (async () => {
      try {
        const masteryData = await loadMasteryData(studentId);
        if (!cancelled) {
          setMastery(masteryData);
          setError("");
        }
      } catch (err) {
        console.error("Failed to fetch mastery:", err);
        if (!cancelled) {
          setError("Unable to load mastery data. Please try again.");
          setMastery([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [studentId, loadMasteryData]);

  // Refresh silently when the tab regains focus
  useEffect(() => {
    if (!studentId) return;

    const handleFocus = () => {
      if (document.visibilityState === "visible") {
        fetchMastery({ silent: true });
      }
    };

    window.addEventListener("focus", handleFocus);

    return () => {
      window.removeEventListener("focus", handleFocus);
    };
  }, [studentId, fetchMastery]);

  const subjectSummary = useMemo(() => {
    return mastery.reduce((grouped, item) => {
      const subject = item.subject || "General";

      if (!grouped[subject]) {
        grouped[subject] = [];
      }

      grouped[subject].push(item);
      return grouped;
    }, {});
  }, [mastery]);

  const getPercentage = (item) => {
    let value = 0;

    if (item.mastery_percentage !== undefined) {
      value = Number(item.mastery_percentage);
    } else if (item.percentage !== undefined) {
      value = Number(item.percentage);
    } else if (item.mastery_score !== undefined) {
      value = Number(item.mastery_score) * 100;
    } else if (item.score !== undefined) {
      value = Number(item.score) * 100;
    } else if (
      item.correct_answers !== undefined &&
      Number(item.total_questions) > 0
    ) {
      value =
        (Number(item.correct_answers) / Number(item.total_questions)) * 100;
    }

    return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;
  };

  const getMasteryColor = (percentage) => {
    if (percentage >= 80) return "#14B8A6";
    if (percentage >= 50) return "#F97316";
    return "#F87171";
  };

  const getProgressVariant = (percentage) => {
    if (percentage >= 80) return "success";
    if (percentage >= 50) return "warning";
    return "danger";
  };

  if (loading) {
    return (
      <div className="sp-page sp-loading">
        <style>{STYLES}</style>

        <div className="text-center">
          <Spinner animation="border" className="sp-spinner" />
          <p className="mt-3 mb-0 sp-muted">Loading mastery profile...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="sp-page">
      <style>{STYLES}</style>

      <div className="sp-container">
        {/* HEADER */}

        <div className="sp-header mb-4">
          <div className="sp-eyebrow">
            <i className="bi bi-person-badge me-2" />
            STUDENT PROFILE
          </div>

          <div className="d-flex flex-wrap justify-content-between align-items-center gap-3">
            <div>
              <h1 className="sp-heading">
                {user?.full_name || user?.name || "Student"}
              </h1>

              <p className="sp-subtitle mb-0">
                Track your topic-wise learning mastery and academic progress.
              </p>
            </div>

            <div className="sp-header-icon">
              <i className="bi bi-mortarboard-fill" />
            </div>
          </div>

          <div className="sp-header-line" />
        </div>

        {/* ERROR */}

        {error && (
          <Alert className="sp-error mb-4">
            <div className="d-flex justify-content-between align-items-center flex-wrap gap-3">
              <span>
                <i className="bi bi-exclamation-circle me-2" />
                {error}
              </span>

              <button
                type="button"
                className="sp-retry-btn"
                onClick={() => fetchMastery()}
              >
                <i className="bi bi-arrow-clockwise me-1" />
                Retry
              </button>
            </div>
          </Alert>
        )}

        {/* EMPTY STATE */}

        {!error && mastery.length === 0 && (
          <Card className="sp-empty-card">
            <div className="sp-empty-icon">
              <i className="bi bi-journal-bookmark" />
            </div>

            <h4>No Mastery Data Yet</h4>

            <p>
              Complete a practice test to generate your topic-wise mastery
              scores.
            </p>

            <button
              type="button"
              className="sp-retry-btn mx-auto"
              onClick={() => fetchMastery()}
            >
              <i className="bi bi-arrow-clockwise me-2" />
              Refresh Profile
            </button>
          </Card>
        )}

        {/* SUBJECT SECTIONS */}

        {!error &&
          Object.entries(subjectSummary).map(([subject, topics]) => (
            <section key={subject} className="sp-subject-section">
              <div className="sp-subject-heading">
                <div>
                  <div className="sp-section-label">SUBJECT OVERVIEW</div>

                  <h3>{subject}</h3>
                </div>

                <Badge className="sp-topic-count">
                  <i className="bi bi-journal-text me-2" />
                  {topics.length} {topics.length === 1 ? "Topic" : "Topics"}
                </Badge>
              </div>

              <Row className="g-3">
                {topics.map((item, index) => {
                  const percentage = getPercentage(item);
                  const masteryColor = getMasteryColor(percentage);

                  return (
                    <Col
                      key={`${item.subject || subject}-${item.topic || index}-${index}`}
                      xs={12}
                      md={6}
                      xl={4}
                    >
                      <Card className="sp-topic-card h-100">
                        {/* TOPIC HEADER */}

                        <div className="d-flex justify-content-between align-items-start gap-2 mb-4">
                          <div>
                            <div className="sp-topic-label">
                              TOPIC {String(index + 1).padStart(2, "0")}
                            </div>

                            <h5 className="sp-topic-title">
                              {item.topic || "General"}
                            </h5>
                          </div>

                          <div
                            className="sp-percentage"
                            style={{ color: masteryColor }}
                          >
                            {percentage.toFixed(1)}%
                          </div>
                        </div>

                        {/* PROGRESS */}

                        <div className="sp-progress-heading">
                          <span>Mastery Level</span>
                          <span>{percentage.toFixed(1)} / 100</span>
                        </div>

                        <ProgressBar
                          now={percentage}
                          variant={getProgressVariant(percentage)}
                          className="sp-progress"
                        />

                        {/* STATUS */}

                        <div className="sp-status-row">
                          <span className="sp-status-label">
                            <i
                              className="bi bi-circle-fill me-2"
                              style={{ color: masteryColor, fontSize: "8px" }}
                            />
                            {percentage >= 80
                              ? "Strong Mastery"
                              : percentage >= 50
                              ? "Developing"
                              : "Needs Practice"}
                          </span>

                          <span className="sp-status-value">
                            {percentage >= 80
                              ? "Excellent"
                              : percentage >= 50
                              ? "Improving"
                              : "Focus"}
                          </span>
                        </div>

                        {/* CORRECT / TOTAL */}

                        <div className="sp-stats-box">
                          <div className="sp-stat">
                            <span className="sp-stat-label">
                              Correct Answers
                            </span>

                            <strong className="sp-teal">
                              {item.correct_answers ?? "—"}
                            </strong>
                          </div>

                          <div className="sp-stat-divider" />

                          <div className="sp-stat">
                            <span className="sp-stat-label">
                              Total Questions
                            </span>

                            <strong>{item.total_questions ?? "—"}</strong>
                          </div>
                        </div>

                        {/* BKT SCORE */}

                        {item.mastery_score !== undefined && (
                          <div className="sp-bkt">
                            <span>
                              <i className="bi bi-cpu me-2" />
                              BKT Mastery Score
                            </span>

                            <strong>
                              {Number(item.mastery_score).toFixed(4)}
                            </strong>
                          </div>
                        )}
                      </Card>
                    </Col>
                  );
                })}
              </Row>
            </section>
          ))}
      </div>
    </div>
  );
}

const STYLES = `
.sp-page {
  min-height: 100vh;
  padding: 32px 20px;
  background: #0F172A;
  color: #F8FAFC;
}

.sp-loading {
  display: flex;
  align-items: center;
  justify-content: center;
}

.sp-container {
  width: 100%;
  max-width: 1200px;
  margin: 0 auto;
}

.sp-spinner {
  color: #14B8A6;
  width: 3rem;
  height: 3rem;
}

.sp-muted {
  color: #94A3B8;
}

/* HEADER */

.sp-header {
  position: relative;
  overflow: hidden;
  padding: 30px;
  border-radius: 20px;
  background: linear-gradient(135deg, #1E293B, #102A35);
  border: 1px solid rgba(94, 234, 212, 0.18);
  box-shadow: 0 12px 35px rgba(0, 0, 0, 0.2);
}

.sp-eyebrow {
  color: #5EEAD4;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 2px;
  margin-bottom: 14px;
}

.sp-heading {
  color: #F8FAFC;
  font-size: clamp(26px, 4vw, 36px);
  font-weight: 750;
  margin-bottom: 8px;
}

.sp-subtitle {
  color: #94A3B8;
  font-size: 15px;
}

.sp-header-icon {
  width: 65px;
  height: 65px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 18px;
  color: #5EEAD4;
  font-size: 30px;
  background: rgba(20, 184, 166, 0.12);
  border: 1px solid rgba(94, 234, 212, 0.25);
}

.sp-header-line {
  width: 70px;
  height: 4px;
  margin-top: 22px;
  border-radius: 10px;
  background: linear-gradient(90deg, #14B8A6, #F97316);
}

/* SUBJECT */

.sp-subject-section {
  margin-bottom: 42px;
}

.sp-subject-heading {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 15px;
  margin-bottom: 18px;
}

.sp-section-label {
  color: #5EEAD4;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 1.8px;
  margin-bottom: 5px;
}

.sp-subject-heading h3 {
  color: #F8FAFC;
  font-size: 23px;
  font-weight: 700;
  margin: 0;
}

.sp-topic-count {
  padding: 9px 15px;
  color: #5EEAD4;
  background: rgba(20, 184, 166, 0.1);
  border: 1px solid rgba(94, 234, 212, 0.25);
  border-radius: 30px;
  font-size: 12px;
}

/* TOPIC CARD */

.sp-topic-card {
  padding: 23px;
  color: #F8FAFC;
  background: linear-gradient(145deg, #1E293B, #102A35);
  border: 1px solid rgba(94, 234, 212, 0.15);
  border-radius: 17px;
  box-shadow: 0 5px 18px rgba(0, 0, 0, 0.18);
  transition: transform 0.25s ease, border-color 0.25s ease, box-shadow 0.25s ease;
}

.sp-topic-card:hover {
  transform: translateY(-6px);
  border-color: rgba(249, 115, 22, 0.65);
  box-shadow: 0 12px 28px rgba(249, 115, 22, 0.12);
}

.sp-topic-label {
  color: #94A3B8;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 1.4px;
  margin-bottom: 7px;
}

.sp-topic-title {
  color: #F8FAFC;
  font-size: 17px;
  font-weight: 650;
  line-height: 1.4;
  margin: 0;
  overflow-wrap: anywhere;
}

.sp-percentage {
  font-size: 23px;
  font-weight: 800;
  white-space: nowrap;
}

.sp-progress-heading {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  color: #94A3B8;
  font-size: 12px;
  margin-bottom: 9px;
}

.sp-progress {
  height: 9px;
  overflow: hidden;
  border-radius: 20px;
  background: #0F172A;
}

.sp-progress .progress-bar {
  border-radius: 20px;
}

.sp-progress .bg-success {
  background: #14B8A6 !important;
}

.sp-progress .bg-warning {
  background: #F97316 !important;
}

.sp-progress .bg-danger {
  background: #EF4444 !important;
}

/* STATUS */

.sp-status-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  margin-top: 13px;
  margin-bottom: 19px;
}

.sp-status-label {
  color: #CBD5E1;
  font-size: 12px;
}

.sp-status-value {
  color: #5EEAD4;
  font-size: 11px;
  font-weight: 700;
}

/* STATS */

.sp-stats-box {
  display: flex;
  align-items: center;
  justify-content: space-around;
  gap: 10px;
  padding: 14px 10px;
  background: rgba(15, 23, 42, 0.65);
  border: 1px solid rgba(148, 163, 184, 0.12);
  border-radius: 12px;
}

.sp-stat {
  display: flex;
  flex-direction: column;
  gap: 5px;
  flex: 1;
}

.sp-stat-label {
  color: #94A3B8;
  font-size: 11px;
}

.sp-stat strong {
  color: #F8FAFC;
  font-size: 17px;
}

.sp-stat .sp-teal {
  color: #5EEAD4;
}

.sp-stat-divider {
  width: 1px;
  height: 35px;
  background: rgba(148, 163, 184, 0.2);
}

.sp-bkt {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  margin-top: 15px;
  padding-top: 13px;
  border-top: 1px solid rgba(148, 163, 184, 0.15);
  color: #94A3B8;
  font-size: 11px;
}

.sp-bkt strong {
  color: #F97316;
  font-size: 13px;
}

/* EMPTY STATE */

.sp-empty-card {
  padding: 45px 25px;
  text-align: center;
  color: #F8FAFC;
  background: linear-gradient(145deg, #1E293B, #102A35);
  border: 1px solid rgba(94, 234, 212, 0.18);
  border-radius: 18px;
}

.sp-empty-icon {
  color: #5EEAD4;
  font-size: 42px;
  margin-bottom: 15px;
}

.sp-empty-card h4 {
  color: #F8FAFC;
  font-weight: 700;
}

.sp-empty-card p {
  color: #94A3B8;
  margin: 10px 0 20px;
}

/* ERROR */

.sp-error {
  color: #FECACA;
  background: rgba(127, 29, 29, 0.25);
  border: 1px solid rgba(248, 113, 113, 0.4);
  border-radius: 12px;
}

.sp-retry-btn {
  padding: 9px 17px;
  color: #5EEAD4;
  background: rgba(20, 184, 166, 0.1);
  border: 1px solid #14B8A6;
  border-radius: 9px;
  font-size: 13px;
  font-weight: 600;
  transition: all 0.2s ease;
}

.sp-retry-btn:hover {
  color: #FFFFFF;
  background: #F97316;
  border-color: #F97316;
}

/* RESPONSIVE */

@media (max-width: 768px) {
  .sp-page {
    padding: 20px 13px;
  }

  .sp-header {
    padding: 22px;
  }

  .sp-header-icon {
    width: 50px;
    height: 50px;
    font-size: 23px;
  }

  .sp-subject-heading h3 {
    font-size: 19px;
  }

  .sp-topic-card {
    padding: 19px;
  }
}

@media (max-width: 480px) {
  .sp-subject-heading {
    align-items: flex-start;
    flex-direction: column;
  }

  .sp-header {
    padding: 19px;
  }

  .sp-percentage {
    font-size: 20px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .sp-topic-card,
  .sp-retry-btn {
    transition: none;
  }
}
`;