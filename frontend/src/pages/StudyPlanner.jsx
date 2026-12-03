
import { useEffect, useMemo, useState } from "react";

const API_BASE_URL =
  import.meta.env.VITE_API_URL || "http://127.0.0.1:8000/api/v1";

const COLORS = {
  background: "#0F172A",
  primary: "#14B8A6",
  secondary: "#102A35",
  card: "#1E293B",
  cardLight: "#172B3A",
  border: "#334155",
  text: "#F8FAFC",
  muted: "#94A3B8",
  orange: "#F97316",
  tealLight: "#5EEAD4",
};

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

function getToday() {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function formatDate(dateString) {
  if (!dateString) return "No date";

  const date = new Date(dateString);

  if (Number.isNaN(date.getTime())) return dateString;

  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function getPriorityColor(priority) {
  const value = String(priority || "").toLowerCase();

  if (value === "high") return COLORS.orange;
  if (value === "medium") return "#D97706";
  if (value === "low") return COLORS.primary;

  return "#64748B";
}

function normalizeTask(task) {
  return {
    id: task.schedule_id,
    topic: task.topic || "Study Task",
    subject: task.subject || "General",
    taskType: task.task_type || "Revision",
    priority: task.priority || "LOW",
    scheduledDate: task.scheduled_date || getToday(),
    duration: Number(task.estimated_minutes || 15),
    completed: String(task.status || "").toUpperCase() === "COMPLETED",
    struggleScore: Number(task.struggle_score || 0),
    repetition: Number(task.repetition || 0),
    easeFactor: Number(task.ease_factor || 2.5),
    intervalDays: Number(task.interval_days || 1),
    lastReviewedAt: task.last_reviewed_at || null,
    status: task.status || "PENDING",
  };
}

export default function StudyPlanner() {
  const [selectedDate, setSelectedDate] = useState(getToday());
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [completingTask, setCompletingTask] = useState(null);
  const [error, setError] = useState("");
  const [maxDailyMinutes, setMaxDailyMinutes] = useState(60);

  const studentId = getStudentId();

  const fetchTasks = async () => {
    if (!studentId) {
      setError("Student ID not found. Please login again.");
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      setError("");

      const response = await fetch(
        `${API_BASE_URL}/revision/${studentId}/plan`
      );

      if (!response.ok) {
        const errorText = await response.text();
        console.error("Revision plan API error:", response.status, errorText);
        throw new Error(`Failed to fetch revision plan: ${response.status}`);
      }

      const data = await response.json();

      if (data.max_daily_minutes !== undefined) {
        setMaxDailyMinutes(Number(data.max_daily_minutes));
      }

      const allTasks = Array.isArray(data.all_tasks)
        ? data.all_tasks
        : [];

      setTasks(allTasks.map(normalizeTask));
    } catch (err) {
      console.error("Revision planner fetch error:", err);
      setError(
        "Unable to load your study plan. Please make sure the backend is running."
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTasks();
  }, [studentId]);

  const selectedTasks = useMemo(
    () =>
      tasks.filter(
        (task) => task.scheduledDate?.slice(0, 10) === selectedDate
      ),
    [tasks, selectedDate]
  );

  const upcomingTasks = useMemo(
    () =>
      tasks
        .filter(
          (task) =>
            task.scheduledDate?.slice(0, 10) > selectedDate &&
            !task.completed
        )
        .sort((a, b) =>
          String(a.scheduledDate).localeCompare(String(b.scheduledDate))
        )
        .slice(0, 6),
    [tasks, selectedDate]
  );

  const completedCount = selectedTasks.filter(
    (task) => task.completed
  ).length;

  const pendingCount = selectedTasks.length - completedCount;

  const totalDuration = selectedTasks.reduce(
    (total, task) => total + Number(task.duration || 0),
    0
  );

  const completionPercentage =
    selectedTasks.length > 0
      ? Math.round((completedCount / selectedTasks.length) * 100)
      : 0;

  const completeTask = async (scheduleId) => {
    if (!scheduleId) {
      setError("Revision schedule ID is missing.");
      return;
    }

    if (!studentId) {
      setError("Student ID not found. Please login again.");
      return;
    }

    try {
      setCompletingTask(scheduleId);
      setError("");

      const response = await fetch(
        `${API_BASE_URL}/revision/${studentId}/review`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            schedule_id: scheduleId,
            quality_score: 5,
          }),
        }
      );

      if (!response.ok) {
        const errorText = await response.text();
        console.error("Review API error:", response.status, errorText);
        throw new Error(`Failed to complete task: ${response.status}`);
      }

      await fetchTasks();
    } catch (err) {
      console.error("Complete revision error:", err);
      setError("Unable to complete this revision task. Please try again.");
    } finally {
      setCompletingTask(null);
    }
  };

  const styles = `
    .sp-page {
      min-height: 100vh;
      background: ${COLORS.background};
      color: ${COLORS.text};
      padding: 35px 15px;
    }

    .sp-page h1,
    .sp-page h2,
    .sp-page h4,
    .sp-page h5 {
      color: ${COLORS.text};
    }

    .sp-subtitle {
      color: ${COLORS.muted};
      line-height: 1.6;
    }

    .sp-date-input {
      background: ${COLORS.card} !important;
      color: ${COLORS.text} !important;
      border: 1px solid ${COLORS.border} !important;
      border-radius: 10px !important;
      padding: 10px 13px !important;
      color-scheme: dark;
    }

    .sp-date-input:focus {
      border-color: ${COLORS.primary} !important;
      box-shadow: 0 0 0 3px rgba(20,184,166,.15) !important;
    }

    .sp-stat-card {
      height: 100%;
      padding: 22px;
      background: linear-gradient(145deg, ${COLORS.card}, ${COLORS.secondary});
      border: 1px solid ${COLORS.border};
      border-radius: 17px;
      transition: all .25s ease;
    }

    .sp-stat-card:hover {
      transform: translateY(-5px);
      border-color: ${COLORS.primary};
      box-shadow: 0 10px 25px rgba(20,184,166,.12);
    }

    .sp-stat-label {
      color: ${COLORS.muted};
      font-size: 14px;
      margin-bottom: 10px;
    }

    .sp-stat-value {
      font-size: 30px;
      font-weight: 750;
    }

    .sp-stat-icon {
      font-size: 23px;
      margin-bottom: 10px;
    }

    .sp-panel {
      background: ${COLORS.card};
      border: 1px solid ${COLORS.border};
      border-radius: 18px;
      overflow: hidden;
    }

    .sp-panel-header {
      padding: 21px 24px;
      background: linear-gradient(110deg, ${COLORS.secondary}, ${COLORS.card});
      border-bottom: 1px solid ${COLORS.border};
    }

    .sp-panel-header small {
      color: ${COLORS.tealLight};
    }

    .sp-task {
      background: ${COLORS.cardLight};
      border: 1px solid ${COLORS.border};
      border-radius: 15px;
      padding: 20px;
      transition: all .25s ease;
    }

    .sp-task:hover {
      border-color: ${COLORS.primary};
      transform: translateY(-3px);
      box-shadow: 0 8px 22px rgba(20,184,166,.10);
    }

    .sp-task.completed {
      border-color: rgba(20,184,166,.65);
      background: rgba(20,184,166,.07);
    }

    .sp-topic {
      font-weight: 700;
      color: ${COLORS.text};
      margin-bottom: 9px;
    }

    .sp-meta {
      color: ${COLORS.muted};
      font-size: 13px;
    }

    .sp-tag {
      display: inline-flex;
      align-items: center;
      padding: 6px 11px;
      border-radius: 30px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: .2px;
      color: white;
    }

    .sp-progress {
      height: 11px;
      background: #0F2933;
      border-radius: 20px;
      overflow: hidden;
    }

    .sp-progress-bar {
      height: 100%;
      border-radius: 20px;
      background: linear-gradient(90deg, ${COLORS.primary}, ${COLORS.tealLight});
      transition: width .4s ease;
    }

    .sp-btn {
      border: none;
      border-radius: 30px;
      padding: 10px 22px;
      font-weight: 700;
      color: #062B29;
      background: linear-gradient(110deg, ${COLORS.primary}, ${COLORS.tealLight});
      transition: all .25s ease;
    }

    .sp-btn:hover {
      background: linear-gradient(110deg, ${COLORS.orange}, #FB923C);
      color: white;
      transform: translateY(-2px);
      box-shadow: 0 6px 18px rgba(249,115,22,.22);
    }

    .sp-btn:disabled {
      opacity: .6;
      cursor: not-allowed;
      transform: none;
    }

    .sp-refresh-btn {
      background: ${COLORS.secondary};
      color: ${COLORS.tealLight};
      border: 1px solid ${COLORS.primary};
    }

    .sp-refresh-btn:hover {
      background: ${COLORS.orange};
      color: white;
      border-color: ${COLORS.orange};
    }

    .sp-completed {
      display: inline-block;
      padding: 9px 16px;
      border-radius: 30px;
      background: rgba(20,184,166,.16);
      color: ${COLORS.tealLight};
      border: 1px solid rgba(20,184,166,.4);
      font-size: 12px;
      font-weight: 700;
    }

    .sp-empty {
      padding: 35px 15px;
      text-align: center;
      color: ${COLORS.muted};
    }

    .sp-error {
      padding: 14px 18px;
      background: rgba(249,115,22,.10);
      color: #FDBA74;
      border: 1px solid rgba(249,115,22,.4);
      border-radius: 12px;
    }

    .sp-loader {
      color: ${COLORS.primary};
    }

    @media (max-width: 768px) {
      .sp-page {
        padding: 22px 12px;
      }

      .sp-stat-value {
        font-size: 25px;
      }

      .sp-panel-header {
        padding: 18px;
      }

      .sp-task {
        padding: 16px;
      }
    }

    @media (prefers-reduced-motion: reduce) {
      .sp-stat-card,
      .sp-task,
      .sp-btn,
      .sp-progress-bar {
        transition: none;
      }
    }
  `;

  return (
    <div className="sp-page">
      <style>{styles}</style>

      <div className="container">

        {/* PAGE HEADER */}
        <div className="d-flex flex-column flex-md-row justify-content-between align-items-md-center mb-4">
          <div>
            <h1 className="fw-bold mb-2">
              📚 Study Planner
            </h1>

            <p className="sp-subtitle mb-0">
              Your personalized revision plan, generated from your
              learning progress and struggles.
            </p>
          </div>

          <div className="mt-3 mt-md-0">
            <label className="form-label sp-subtitle mb-1">
              Select Date
            </label>

            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="form-control sp-date-input"
            />
          </div>
        </div>

        {/* ERROR */}
        {error && (
          <div className="sp-error mb-4">
            ⚠️ {error}
          </div>
        )}

        {/* STATISTICS */}
        <div className="row g-3 mb-4">
          <div className="col-6 col-lg-3">
            <div className="sp-stat-card">
              <div className="sp-stat-icon">📋</div>
              <div className="sp-stat-label">Total Tasks</div>
              <div className="sp-stat-value">{selectedTasks.length}</div>
            </div>
          </div>

          <div className="col-6 col-lg-3">
            <div className="sp-stat-card">
              <div className="sp-stat-icon">✅</div>
              <div className="sp-stat-label">Completed</div>
              <div className="sp-stat-value" style={{ color: COLORS.primary }}>
                {completedCount}
              </div>
            </div>
          </div>

          <div className="col-6 col-lg-3">
            <div className="sp-stat-card">
              <div className="sp-stat-icon">⏳</div>
              <div className="sp-stat-label">Pending</div>
              <div className="sp-stat-value" style={{ color: COLORS.orange }}>
                {pendingCount}
              </div>
            </div>
          </div>

          <div className="col-6 col-lg-3">
            <div className="sp-stat-card">
              <div className="sp-stat-icon">⏱️</div>
              <div className="sp-stat-label">Study Time</div>
              <div className="sp-stat-value">
                {totalDuration}
                <span style={{ fontSize: 15 }}> min</span>
              </div>
              <small className="sp-subtitle">
                Daily limit: {maxDailyMinutes} min
              </small>
            </div>
          </div>
        </div>

        {/* DAILY PROGRESS */}
        {!loading && selectedTasks.length > 0 && (
          <div className="sp-panel p-4 mb-4">
            <div className="d-flex justify-content-between align-items-center mb-3">
              <div>
                <h5 className="fw-bold mb-1">📈 Daily Progress</h5>
                <small className="sp-subtitle">
                  Your revision completion
                </small>
              </div>

              <h4 className="fw-bold mb-0" style={{ color: COLORS.tealLight }}>
                {completionPercentage}%
              </h4>
            </div>

            <div className="sp-progress">
              <div
                className="sp-progress-bar"
                style={{ width: `${completionPercentage}%` }}
              />
            </div>
          </div>
        )}

        {/* SELECTED DATE SCHEDULE */}
        <div className="sp-panel mb-4">
          <div className="sp-panel-header">
            <h4 className="fw-bold mb-1">
              📅 Schedule for {formatDate(selectedDate)}
            </h4>
            <small>
              Dynamically generated from your revision plan
            </small>
          </div>

          <div className="p-3 p-md-4">
            {loading ? (
              <div className="sp-empty">
                <div
                  className="spinner-border sp-loader"
                  role="status"
                />
                <p className="mt-3 mb-0">
                  Loading your study plan...
                </p>
              </div>
            ) : selectedTasks.length === 0 ? (
              <div className="sp-empty">
                <div style={{ fontSize: 45 }}>📖</div>
                <h5 className="mt-3">No tasks scheduled</h5>
                <p className="mb-0">
                  There are no revision tasks for this date.
                </p>
              </div>
            ) : (
              <div className="d-flex flex-column gap-3">
                {selectedTasks.map((task) => (
                  <div
                    key={task.id}
                    className={`sp-task ${task.completed ? "completed" : ""}`}
                  >
                    <div className="row align-items-center">
                      <div className="col-md-8">
                        <div className="d-flex gap-3 align-items-start">
                          <div style={{ fontSize: 29 }}>🔄</div>

                          <div className="flex-grow-1">
                            <h5
                              className="sp-topic"
                              style={{
                                textDecoration: task.completed
                                  ? "line-through"
                                  : "none",
                                opacity: task.completed ? 0.7 : 1,
                              }}
                            >
                              {task.topic}
                            </h5>

                            <div className="sp-meta mb-3">
                              📘 {task.subject}
                            </div>

                            <div className="d-flex flex-wrap gap-2">
                              <span
                                className="sp-tag"
                                style={{ background: COLORS.primary, color: "#062B29" }}
                              >
                                🔄 {task.taskType}
                              </span>

                              <span
                                className="sp-tag"
                                style={{ background: getPriorityColor(task.priority) }}
                              >
                                {task.priority} Priority
                              </span>

                              <span
                                className="sp-tag"
                                style={{ background: COLORS.secondary, color: COLORS.tealLight }}
                              >
                                ⏱ {task.duration} min
                              </span>
                            </div>

                            <div className="sp-meta mt-3">
                              Revisions: {task.repetition}
                              {" • "}
                              Interval: {task.intervalDays} day
                              {task.intervalDays !== 1 ? "s" : ""}
                              {" • "}
                              Ease: {task.easeFactor}
                            </div>

                            {task.struggleScore > 0 && (
                              <div
                                className="small mt-2"
                                style={{ color: "#FDBA74" }}
                              >
                                📊 Struggle Score: {task.struggleScore.toFixed(2)}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="col-md-4 text-md-end mt-3 mt-md-0">
                        {task.completed ? (
                          <span className="sp-completed">
                            ✓ Completed
                          </span>
                        ) : (
                          <button
                            className="sp-btn"
                            onClick={() => completeTask(task.id)}
                            disabled={completingTask === task.id}
                          >
                            {completingTask === task.id
                              ? "Updating..."
                              : "✓ Complete"}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* UPCOMING REVISION */}
        <div className="sp-panel">
          <div className="sp-panel-header">
            <h4 className="fw-bold mb-1">
              🔄 Upcoming Revision
            </h4>
            <small>
              Next revision tasks calculated by SM-2
            </small>
          </div>

          <div className="p-3 p-md-4">
            {upcomingTasks.length === 0 ? (
              <div className="sp-empty">
                <div style={{ fontSize: 40 }}>📚</div>
                <p className="mt-2 mb-0">
                  No upcoming revision tasks.
                </p>
              </div>
            ) : (
              <div className="row g-3">
                {upcomingTasks.map((task) => (
                  <div className="col-md-6" key={task.id}>
                    <div className="sp-task h-100">
                      <div className="d-flex justify-content-between gap-3">
                        <div>
                          <h5 className="sp-topic">
                            {task.topic}
                          </h5>

                          <p className="sp-meta mb-2">
                            📘 {task.subject}
                          </p>

                          <p className="sp-meta mb-3">
                            📅 {formatDate(task.scheduledDate)}
                          </p>

                          <div className="d-flex flex-wrap gap-2">
                            <span
                              className="sp-tag"
                              style={{ background: COLORS.primary, color: "#062B29" }}
                            >
                              🔄 {task.taskType}
                            </span>

                            <span
                              className="sp-tag"
                              style={{ background: getPriorityColor(task.priority) }}
                            >
                              {task.priority}
                            </span>

                            <span
                              className="sp-tag"
                              style={{ background: COLORS.secondary, color: COLORS.tealLight }}
                            >
                              ⏱ {task.duration} min
                            </span>
                          </div>

                          <div className="sp-meta mt-3">
                            🔁 Repetition: {task.repetition}
                            {" • "}
                            Every {task.intervalDays} day
                            {task.intervalDays !== 1 ? "s" : ""}
                          </div>
                        </div>

                        <div style={{ fontSize: 27 }}>📚</div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* REFRESH */}
        <div className="text-center mt-4">
          <button
            className="sp-btn sp-refresh-btn"
            onClick={fetchTasks}
            disabled={loading}
          >
            {loading ? "Loading..." : "🔄 Refresh Planner"}
          </button>
        </div>
      </div>
    </div>
  );
}
