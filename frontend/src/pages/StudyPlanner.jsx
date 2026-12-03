import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FASTAPI_API_URL } from "../config";
import { authFetch, clearStudentSession } from "../utils/authFetch";

const API_BASE_URL = FASTAPI_API_URL;

const DAILY_LIMIT_OPTIONS = [30, 45, 60, 90, 120, 180];

// ============================================================
// HELPERS
// ============================================================

function getStudentId() {
  try {
    const user = JSON.parse(localStorage.getItem("user"));

    return (
      user?.student_id ||
      user?.studentId ||
      user?.id ||
      localStorage.getItem("student_id") ||
      ""
    );
  } catch {
    return localStorage.getItem("student_id") || "";
  }
}

// Local calendar date as YYYY-MM-DD (toISOString() would use UTC and
// show the wrong day for students in e.g. India after midnight).
function toDateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseDateKey(key) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function addDays(key, days) {
  const date = parseDateKey(key);
  date.setDate(date.getDate() + days);
  return toDateKey(date);
}

function formatLongDate(key) {
  const parsed = parseDateKey(key);
  if (Number.isNaN(parsed.getTime())) return key;
  return parsed.toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function relativeDayLabel(key, todayKey) {
  const diff = Math.round(
    (parseDateKey(key) - parseDateKey(todayKey)) / 86400000
  );

  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  if (diff > 1 && diff < 7) {
    return parseDateKey(key).toLocaleDateString("en-IN", { weekday: "long" });
  }
  return formatLongDate(key);
}

function formatMinutes(total) {
  const mins = Number(total) || 0;
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

const PRIORITY_STYLES = {
  HIGH: {
    label: "High Priority",
    color: "#f87171",
    bg: "rgba(239, 68, 68, 0.15)",
    border: "rgba(239, 68, 68, 0.35)",
    bar: "#ef4444",
  },
  MEDIUM: {
    label: "Medium Priority",
    color: "#fbbf24",
    bg: "rgba(245, 158, 11, 0.15)",
    border: "rgba(245, 158, 11, 0.35)",
    bar: "#f59e0b",
  },
  LOW: {
    label: "Low Priority",
    color: "#38bdf8",
    bg: "rgba(56, 189, 248, 0.15)",
    border: "rgba(56, 189, 248, 0.35)",
    bar: "#38bdf8",
  },
};

function priorityStyle(priority) {
  return (
    PRIORITY_STYLES[String(priority || "").toUpperCase()] ||
    PRIORITY_STYLES.LOW
  );
}

function normalizeTask(task) {
  return {
    id: task.schedule_id,
    topic: task.topic || "Study Task",
    subject: task.subject || "General",
    priority: String(task.priority || "LOW").toUpperCase(),
    scheduledDate: String(task.scheduled_date || "").slice(0, 10),
    duration: Number(task.estimated_minutes || 15),
    completed:
      Boolean(task.completed_today) ||
      String(task.status || "").toUpperCase() === "COMPLETED",
    struggleScore: Number(task.struggle_score || 0),
    repetition: Number(task.repetition || 0),
    easeFactor: Number(task.ease_factor || 2.5),
    intervalDays: Number(task.interval_days || 1),
    status: task.status || "PENDING",
  };
}

// ============================================================
// COMPONENT
// ============================================================

export default function StudyPlanner() {
  const navigate = useNavigate();
  const studentId = getStudentId();
  const todayKey = toDateKey(new Date());

  const [plan, setPlan] = useState({
    todayTasks: [],
    completedToday: [],
    allTasks: [],
  });
  const [selectedDate, setSelectedDate] = useState(todayKey);
  const [maxDailyMinutes, setMaxDailyMinutes] = useState(60);
  const [loading, setLoading] = useState(Boolean(studentId));
  const [error, setError] = useState(
    studentId ? "" : "Student ID not found. Please log in again."
  );
  const [actionError, setActionError] = useState("");
  const [busyTask, setBusyTask] = useState(null);
  const [savingLimit, setSavingLimit] = useState(false);
  const [showInfo, setShowInfo] = useState(false);

  // ------------------------------------------------------------
  // LOAD PLAN
  // ------------------------------------------------------------

  const loadPlanData = useCallback(async (id) => {
    const response = await authFetch(`${API_BASE_URL}/revision/${id}/plan`);

    if (!response.ok) {
      const errorText = await response.text();
      console.error("Revision plan API error:", response.status, errorText);

      if (
        response.status === 401 ||
        response.status === 404 ||
        response.status === 400
      ) {
        clearStudentSession();
        window.location.href = "/login";
        return null;
      }

      let detail = "";
      try {
        detail = JSON.parse(errorText)?.detail || "";
      } catch {
        /* not JSON */
      }
      const serverError = new Error(detail || `Server error ${response.status}`);
      serverError.status = response.status;
      throw serverError;
    }

    const data = await response.json();
    return {
      maxDailyMinutes:
        data.max_daily_minutes !== undefined
          ? Number(data.max_daily_minutes)
          : null,
      plan: {
        todayTasks: (data.today_tasks || []).map(normalizeTask),
        completedToday: (data.completed_today || []).map(normalizeTask),
        allTasks: (data.all_tasks || []).map(normalizeTask),
      },
    };
  }, []);

  const fetchPlan = useCallback(async () => {
    if (!studentId) {
      setError("Student ID not found. Please log in again.");
      setLoading(false);
      return;
    }

    setLoading(true);
    setError("");

    try {
      const result = await loadPlanData(studentId);
      if (!result) return;
      if (result.maxDailyMinutes !== null) {
        setMaxDailyMinutes(result.maxDailyMinutes);
      }
      setPlan(result.plan);
    } catch (err) {
      console.error("Revision planner fetch error:", err);

      setError(
        err.status
          ? `The server could not build your study plan (${String(
              err.message
            ).slice(0, 160)}). Check the FastAPI terminal for details.`
          : `Cannot reach the backend at ${API_BASE_URL}. Make sure FastAPI is running (npm start).`
      );
    } finally {
      setLoading(false);
    }
  }, [studentId, loadPlanData]);

  useEffect(() => {
    if (!studentId) return;
    let cancelled = false;
    (async () => {
      try {
        const result = await loadPlanData(studentId);
        if (!result || cancelled) return;
        if (result.maxDailyMinutes !== null) {
          setMaxDailyMinutes(result.maxDailyMinutes);
        }
        setPlan(result.plan);
        setError("");
      } catch (err) {
        console.error("Revision planner fetch error:", err);
        if (!cancelled) {
          setError(
            err.status
              ? `The server could not build your study plan (${String(
                  err.message
                ).slice(0, 160)}). Check the FastAPI terminal for details.`
              : `Cannot reach the backend at ${API_BASE_URL}. Make sure FastAPI is running (npm start).`
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [studentId, loadPlanData]);

  // ------------------------------------------------------------
  // DERIVED DATA
  // ------------------------------------------------------------

  const dayTasks = useMemo(() => {
    if (selectedDate === todayKey) {
      return [...plan.todayTasks, ...plan.completedToday];
    }
    return plan.allTasks.filter((task) => task.scheduledDate === selectedDate);
  }, [plan, selectedDate, todayKey]);

  const upcomingTasks = useMemo(
    () =>
      plan.allTasks
        .filter((task) => task.scheduledDate > todayKey)
        .sort(
          (a, b) =>
            a.scheduledDate.localeCompare(b.scheduledDate) ||
            b.struggleScore - a.struggleScore
        ),
    [plan, todayKey]
  );

  const upcomingByDate = useMemo(() => {
    const groups = new Map();
    upcomingTasks.forEach((task) => {
      if (!groups.has(task.scheduledDate)) groups.set(task.scheduledDate, []);
      groups.get(task.scheduledDate).push(task);
    });
    return [...groups.entries()];
  }, [upcomingTasks]);

  const weekStrip = useMemo(() => {
    return Array.from({ length: 7 }, (_, i) => {
      const key = addDays(todayKey, i);
      const tasks =
        key === todayKey
          ? plan.todayTasks
          : plan.allTasks.filter((task) => task.scheduledDate === key);
      return {
        key,
        count: tasks.length,
        minutes: tasks.reduce((sum, task) => sum + task.duration, 0),
      };
    });
  }, [plan, todayKey]);

  const completedCount = dayTasks.filter((task) => task.completed).length;
  const pendingTasks = dayTasks.filter((task) => !task.completed);
  const pendingMinutes = pendingTasks.reduce(
    (sum, task) => sum + task.duration,
    0
  );
  const completionPct = dayTasks.length
    ? Math.round((completedCount / dayTasks.length) * 100)
    : 0;
  const loadPct = Math.min(
    100,
    Math.round((pendingMinutes / Math.max(1, maxDailyMinutes)) * 100)
  );
  const hasAnyTasks = plan.allTasks.length > 0;

  // ------------------------------------------------------------
  // ACTIONS
  // ------------------------------------------------------------

  const reviewTask = async (task, qualityScore = 5) => {
    if (!task?.id || !studentId) return;
    setBusyTask(task.id);
    setActionError("");

    try {
      const response = await authFetch(
        `${API_BASE_URL}/revision/${studentId}/review`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            schedule_id: task.id,
            quality_score: qualityScore,
          }),
        }
      );

      if (!response.ok) {
        console.error(
          "Review API error:",
          response.status,
          await response.text()
        );
        throw new Error(`Failed to save review (${response.status})`);
      }

      await fetchPlan();
    } catch (err) {
      console.error("Complete revision error:", err);
      setActionError("Unable to save this review. Please try again.");
    } finally {
      setBusyTask(null);
    }
  };

  const changeDailyLimit = async (nextLimit) => {
    const parsed = Number(nextLimit);
    if (!Number.isFinite(parsed) || parsed <= 0 || !studentId) return;

    const previous = maxDailyMinutes;
    setMaxDailyMinutes(parsed);
    setSavingLimit(true);
    setActionError("");

    try {
      const response = await authFetch(
        `${API_BASE_URL}/revision/${studentId}/settings`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ max_daily_minutes: parsed }),
        }
      );

      if (!response.ok) {
        console.error(
          "Settings API error:",
          response.status,
          await response.text()
        );
        throw new Error(`Failed to update daily limit (${response.status})`);
      }

      await fetchPlan();
    } catch (err) {
      console.error("Update daily limit error:", err);
      setMaxDailyMinutes(previous);
      setActionError("Unable to update daily study limit. Please try again.");
    } finally {
      setSavingLimit(false);
    }
  };

  return (
    <div className="sp-root">
      <style>{`
        .sp-root {
          min-height: 100vh;
          background: #0F172A;
          color: #F8FAFC;
          padding: 32px 16px 56px;
        }

        .sp-inner {
          max-width: 1120px;
          margin: 0 auto;
        }

        .sp-card {
          background: #1E293B;
          border: 1px solid #334155;
          border-radius: 16px;
          padding: 20px;
        }

        .sp-strip {
          display: grid;
          grid-template-columns: repeat(7, minmax(0, 1fr));
          gap: 8px;
        }

        .sp-day-btn {
          background: #0F172A;
          border: 1px solid #334155;
          border-radius: 12px;
          padding: 10px 8px;
          color: #CBD5E1;
          text-align: center;
          cursor: pointer;
          transition: all 0.2s ease;
        }

        .sp-day-btn:hover {
          border-color: #14B8A6;
        }

        .sp-day-btn.active {
          background: rgba(20, 184, 166, 0.16);
          border-color: #14B8A6;
          color: #FFFFFF;
        }

        .sp-progress-track {
          height: 8px;
          background: #0F172A;
          border-radius: 999px;
          overflow: hidden;
        }

        .sp-progress-fill {
          height: 100%;
          background: linear-gradient(90deg, #14B8A6, #5EEAD4);
          border-radius: 999px;
          transition: width 0.35s ease;
        }

        .sp-task-row {
          background: #0F172A;
          border: 1px solid #334155;
          border-radius: 14px;
          padding: 16px 18px;
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 16px;
        }

        @media (max-width: 768px) {
          .sp-strip {
            grid-template-columns: repeat(2, minmax(0, 1fr));
          }
          .sp-task-row {
            flex-direction: column;
            align-items: flex-start;
          }
        }
      `}</style>

      <div className="sp-inner">
        {/* HEADER */}
        <div className="d-flex flex-wrap justify-content-between align-items-start gap-3 mb-4">
          <div>
            <h1 className="fw-bold mb-1">SM-2 Study Planner</h1>
            <p className="text-secondary mb-0">
              Spaced-repetition schedule tuned to your mastery deficits and
              daily time limit.
            </p>
          </div>

          <div className="d-flex flex-wrap align-items-center gap-2">
            <button
              type="button"
              className="btn btn-sm btn-outline-info"
              onClick={() => setShowInfo((prev) => !prev)}
            >
              {showInfo ? "Hide SM-2 Info" : "How SM-2 Works"}
            </button>

            <select
              aria-label="Daily study limit in minutes"
              className="form-select form-select-sm bg-dark text-light border-secondary"
              style={{ width: "auto" }}
              value={maxDailyMinutes}
              disabled={savingLimit || loading || !studentId}
              onChange={(e) => changeDailyLimit(e.target.value)}
            >
              {DAILY_LIMIT_OPTIONS.map((mins) => (
                <option key={mins} value={mins}>
                  {mins} min / day
                </option>
              ))}
            </select>

            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={fetchPlan}
              disabled={loading || !studentId}
            >
              {loading ? "Syncing..." : "Refresh"}
            </button>
          </div>
        </div>

        {showInfo && (
          <div className="sp-card mb-4 small text-secondary">
            <strong className="text-light">SM-2 Scheduling:</strong> Topics with
            higher struggle scores and decaying recall are prioritized up to your
            daily minute budget. Completing a review updates its ease factor and
            schedules the next interval.
          </div>
        )}

        {error && (
          <div className="alert alert-danger d-flex justify-content-between align-items-center gap-3">
            <span>{error}</span>
            {studentId && (
              <button
                type="button"
                className="btn btn-sm btn-outline-light"
                onClick={fetchPlan}
              >
                Retry
              </button>
            )}
          </div>
        )}

        {actionError && (
          <div className="alert alert-warning" role="alert">
            {actionError}
          </div>
        )}

        {loading ? (
          <div className="sp-card text-center py-5 text-secondary">
            <div className="spinner-border text-info mb-3" role="status" />
            <div>Loading your SM-2 study plan...</div>
          </div>
        ) : (
          <>
            {/* 7-DAY STRIP */}
            <div className="sp-card mb-4">
              <div className="d-flex justify-content-between align-items-center mb-3">
                <span className="fw-semibold">7-Day Schedule</span>
                <span className="small text-secondary">
                  {formatLongDate(selectedDate)}
                </span>
              </div>

              <div className="sp-strip">
                {weekStrip.map((day) => {
                  const isActive = day.key === selectedDate;
                  return (
                    <button
                      key={day.key}
                      type="button"
                      className={`sp-day-btn ${isActive ? "active" : ""}`}
                      onClick={() => setSelectedDate(day.key)}
                    >
                      <div className="small fw-bold">
                        {relativeDayLabel(day.key, todayKey)}
                      </div>
                      <div className="small text-secondary mt-1">
                        {day.count} {day.count === 1 ? "task" : "tasks"} •{" "}
                        {formatMinutes(day.minutes)}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* SUMMARY METRICS */}
            <div className="row g-3 mb-4">
              <div className="col-md-6">
                <div className="sp-card h-100">
                  <div className="d-flex justify-content-between small text-secondary mb-2">
                    <span>Day Completion</span>
                    <strong className="text-info">{completionPct}%</strong>
                  </div>
                  <div className="sp-progress-track mb-2">
                    <div
                      className="sp-progress-fill"
                      style={{ width: `${completionPct}%` }}
                    />
                  </div>
                  <div className="small text-secondary">
                    {completedCount} of {dayTasks.length} tasks completed
                  </div>
                </div>
              </div>

              <div className="col-md-6">
                <div className="sp-card h-100">
                  <div className="d-flex justify-content-between small text-secondary mb-2">
                    <span>Pending Workload</span>
                    <strong className="text-warning">
                      {formatMinutes(pendingMinutes)} /{" "}
                      {formatMinutes(maxDailyMinutes)}
                    </strong>
                  </div>
                  <div className="sp-progress-track mb-2">
                    <div
                      className="sp-progress-fill"
                      style={{ width: `${loadPct}%` }}
                    />
                  </div>
                  <div className="small text-secondary">
                    {loadPct}% of daily study limit
                  </div>
                </div>
              </div>
            </div>

            {/* SELECTED DAY TASKS */}
            <div className="sp-card mb-4">
              <div className="d-flex justify-content-between align-items-center mb-3">
                <h2 className="h5 mb-0 fw-bold">
                  {relativeDayLabel(selectedDate, todayKey)}&apos;s Tasks
                </h2>
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary text-light"
                  onClick={() => navigate("/test")}
                >
                  Practice Test
                </button>
              </div>

              {dayTasks.length === 0 ? (
                <div className="text-center py-4 text-secondary">
                  {hasAnyTasks
                    ? "No revision tasks scheduled for this date."
                    : "No revision tasks yet. Complete a quiz or upload study material to generate tasks."}
                </div>
              ) : (
                <div className="d-flex flex-column gap-3">
                  {dayTasks.map((task) => {
                    const badge = priorityStyle(task.priority);
                    const isBusy = busyTask === task.id;
                    return (
                      <div key={task.id} className="sp-task-row">
                        <div>
                          <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
                            <span className="fw-bold">{task.topic}</span>
                            <span className="badge bg-dark border border-secondary text-light">
                              {task.subject}
                            </span>
                            <span
                              className="badge"
                              style={{
                                color: badge.color,
                                backgroundColor: badge.bg,
                                border: `1px solid ${badge.border}`,
                              }}
                            >
                              {badge.label}
                            </span>
                          </div>
                          <div className="small text-secondary">
                            Est. {formatMinutes(task.duration)} • Interval:{" "}
                            {task.intervalDays}d • Ease:{" "}
                            {task.easeFactor.toFixed(2)} • Struggle:{" "}
                            {task.struggleScore.toFixed(2)}
                          </div>
                        </div>

                        <div className="d-flex gap-2 flex-shrink-0">
                          {task.completed ? (
                            <span className="badge bg-success px-3 py-2">
                              Completed
                            </span>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-sm btn-success"
                              disabled={isBusy}
                              onClick={() => reviewTask(task, 5)}
                            >
                              {isBusy ? "Saving..." : "Mark Reviewed"}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* UPCOMING SCHEDULE */}
            {upcomingByDate.length > 0 && (
              <div className="sp-card">
                <h2 className="h5 mb-3 fw-bold">Upcoming Reviews</h2>
                <div className="d-flex flex-column gap-3">
                  {upcomingByDate.map(([dateKey, items]) => (
                    <div
                      key={dateKey}
                      className="p-3 rounded-3"
                      style={{
                        background: "#0F172A",
                        border: "1px solid #334155",
                      }}
                    >
                      <div className="d-flex justify-content-between align-items-center mb-2">
                        <strong className="text-info">
                          {relativeDayLabel(dateKey, todayKey)} (
                          {formatLongDate(dateKey)})
                        </strong>
                        <span className="small text-secondary">
                          {items.length}{" "}
                          {items.length === 1 ? "topic" : "topics"}
                        </span>
                      </div>
                      <div className="d-flex flex-wrap gap-2">
                        {items.map((item) => (
                          <span
                            key={item.id}
                            className="badge bg-dark border border-secondary text-light px-3 py-2"
                          >
                            {item.topic} ({formatMinutes(item.duration)})
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}