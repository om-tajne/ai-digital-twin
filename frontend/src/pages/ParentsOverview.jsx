
import React, {
  useState,
  useEffect,
  useContext,
  useMemo,
} from "react";

import {
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  AreaChart,
  Area,
  PieChart,
  Pie,
  Cell,
} from "recharts";

import {
  ShieldCheck,
  Award,
  BookOpen,
  TrendingUp,
  AlertTriangle,
  BrainCircuit,
  Eye,
  Layers,
  Filter,
  Activity,
  ChevronDown,
  ChevronUp,
  X,
  RefreshCw,
} from "lucide-react";

import { AuthContext } from "../context/AuthContext";

// ======================================================
// API CONFIGURATION
// ======================================================

const API_URL =
  (typeof import.meta !== "undefined" &&
    import.meta.env?.VITE_API_URL) ||
  (typeof process !== "undefined" &&
    process.env?.REACT_APP_API_URL) ||
  "http://localhost:8000";

// ======================================================
// EMPTY DASHBOARD
// ======================================================

const EMPTY_DASHBOARD = {
  read_only: true,
  student: null,

  overall_stats: {
    overall_mastery: 0,
    grade_label: "—",
    tests_completed: 0,
    viva_sessions: 0,
    total_topics: 0,
    mastered_topics: 0,
    proficient_topics: 0,
    developing_topics: 0,
    struggling_topics: 0,
  },

  subject_progress: [],
  topic_heatmap: [],
  struggles: [],
  recent_tests: [],
  history_timeline: [],
  ai_insights: null,
};

const STATUS_FILTERS = [
  "ALL",
  "Mastered",
  "Proficient",
  "Developing",
  "Needs Attention",
];

// ======================================================
// HELPERS
// ======================================================

const clamp = (value, min = 0, max = 100) => {
  return Math.min(
    max,
    Math.max(min, Number(value) || 0)
  );
};

const toPercent = (value) => {
  const number = Number(value) || 0;

  return clamp(
    number > 0 && number <= 1
      ? number * 100
      : number
  );
};

const statusFromScore = (score) => {
  if (score >= 85) return "Mastered";
  if (score >= 70) return "Proficient";
  if (score >= 50) return "Developing";

  return "Needs Attention";
};

const colorFromScore = (score) => {
  if (score >= 85) return "#14B8A6";
  if (score >= 70) return "#3B82F6";
  if (score >= 50) return "#F97316";

  return "#EF4444";
};

const getStatusBadgeClass = (status) => {
  switch (status) {
    case "Mastered":
      return "st-mastered";

    case "Proficient":
      return "st-proficient";

    case "Developing":
      return "st-developing";

    default:
      return "st-attention";
  }
};

const onKeyActivate = (handler) => (event) => {
  if (
    event.key === "Enter" ||
    event.key === " "
  ) {
    event.preventDefault();
    handler();
  }
};

const extractMasteryRows = (data) => {
  if (Array.isArray(data)) return data;

  const possibleRows =
    data?.mastery ||
    data?.data?.mastery ||
    data?.records ||
    data?.data;

  return Array.isArray(possibleRows)
    ? possibleRows
    : [];
};

const extractStruggleRows = (data) => {
  if (Array.isArray(data)) return data;

  const possibleRows =
    data?.struggles ||
    data?.data?.struggles ||
    data?.data;

  return Array.isArray(possibleRows)
    ? possibleRows
    : [];
};

// ======================================================
// MAIN COMPONENT
// ======================================================

export default function ParentsOverview() {
  const { user } = useContext(AuthContext) || {};

  const studentProfile =
    user?.student || user || {};

  const studentId = String(
    studentProfile?.student_id ||
    studentProfile?.id ||
    studentProfile?._id ||
    ""
  );

  const [dashData, setDashData] =
    useState(EMPTY_DASHBOARD);

  const [dashLoading, setDashLoading] =
    useState(true);

  const [error, setError] = useState("");

  const [filterSubject, setFilterSubject] =
    useState("ALL");

  const [filterStatus, setFilterStatus] =
    useState("ALL");

  const [expandedSubjects, setExpandedSubjects] =
    useState({});

  const [activeTopicModal, setActiveTopicModal] =
    useState(null);

  // ====================================================
  // FETCH STUDENT PROGRESS
  // ====================================================

  useEffect(() => {
    if (!studentId) {
      setDashData(EMPTY_DASHBOARD);
      setDashLoading(false);

      setError(
        "Student ID is missing from the logged-in user. Please check AuthContext."
      );

      return undefined;
    }

    const controller = new AbortController();

    const loadStudentProgress = async () => {
      setDashLoading(true);
      setError("");

      try {
        const encodedId = encodeURIComponent(studentId);

        const [masteryResponse, strugglesResponse] =
          await Promise.all([
            fetch(
              `${API_URL}/api/v1/mastery/${encodedId}`,
              { signal: controller.signal }
            ),

            fetch(
              `${API_URL}/api/v1/struggles/${encodedId}`,
              { signal: controller.signal }
            ),
          ]);

        const [masteryRaw, strugglesRaw] =
          await Promise.all([
            masteryResponse.json().catch(() => ({})),
            strugglesResponse.json().catch(() => ({})),
          ]);

        if (!masteryResponse.ok) {
          throw new Error(
            masteryRaw?.detail ||
            `Mastery request failed (${masteryResponse.status}).`
          );
        }

        if (!strugglesResponse.ok) {
          throw new Error(
            strugglesRaw?.detail ||
            `Struggles request failed (${strugglesResponse.status}).`
          );
        }

        const masteryRows =
          extractMasteryRows(masteryRaw);

        const struggleRows =
          extractStruggleRows(strugglesRaw);

        // Normalize mastery records
        const topics = masteryRows.map((item) => {
          const score = toPercent(
            item.percentage ??
            item.mastery_percentage ??
            item.mastery_score ??
            item.mastery ??
            item.score ??
            item.p_mastery
          );

          return {
            ...item,

            topic:
              item.topic ||
              item.topic_name ||
              item.knowledge_component ||
              "Topic",

            subject:
              item.subject ||
              item.subject_name ||
              "General",

            score,
            percentage: score,
            status: statusFromScore(score),
          };
        });

        // Calculate overall mastery
        const average = topics.length
          ? topics.reduce(
              (sum, item) => sum + item.score,
              0
            ) / topics.length
          : 0;

        // Group topics by subject
        const subjectMap = new Map();

        topics.forEach((item) => {
          const group =
            subjectMap.get(item.subject) || {
              name: item.subject,
              total: 0,
              topics: [],
            };

          group.total += item.score;

          group.topics.push({
            ...item,

            percentage: item.score,

            correct_answers:
              item.correct_answers ??
              item.correct_count ??
              0,

            total_questions:
              item.total_questions ??
              item.question_count ??
              0,
          });

          subjectMap.set(item.subject, group);
        });

        const subjects = Array.from(
          subjectMap.values()
        ).map((group) => ({
          name: group.name,

          average_score: Math.round(
            group.total / group.topics.length
          ),

          mastered_topics:
            group.topics.filter(
              (topic) => topic.score >= 85
            ).length,

          total_topics: group.topics.length,

          topics: group.topics,
        }));

        // Normalize struggle records
        const normalizedStruggles =
          struggleRows.map((item) => ({
            ...item,

            topic:
              item.topic ||
              item.topic_name ||
              "Topic",

            subject:
              item.subject ||
              item.subject_name ||
              "General",

            mastery_score:
              item.mastery_score ??
              item.mastery ??
              item.score ??
              item.percentage ??
              0,
          }));

        // Student information
        const normalizedStudent = {
          ...studentProfile,

          student_id: studentId,

          full_name:
            studentProfile?.full_name ||
            studentProfile?.name ||
            studentProfile?.username ||
            "Student",

          grade:
            studentProfile?.grade ||
            studentProfile?.class ||
            "—",

          board:
            studentProfile?.board ||
            "—",
        };

        // Update dashboard
        setDashData({
          ...EMPTY_DASHBOARD,

          student: normalizedStudent,

          overall_stats: {
            ...EMPTY_DASHBOARD.overall_stats,

            overall_mastery: Math.round(average),

            grade_label: normalizedStudent.grade,

            total_topics: topics.length,

            mastered_topics:
              topics.filter(
                (item) => item.score >= 85
              ).length,

            proficient_topics:
              topics.filter(
                (item) =>
                  item.score >= 70 &&
                  item.score < 85
              ).length,

            developing_topics:
              topics.filter(
                (item) =>
                  item.score >= 50 &&
                  item.score < 70
              ).length,

            struggling_topics:
              topics.filter(
                (item) => item.score < 50
              ).length,
          },

          subject_progress: subjects,
          topic_heatmap: topics,
          struggles: normalizedStruggles,
        });

        if (!topics.length) {
          setError(
            "Student account loaded, but no mastery records are available yet. Complete a quiz or test to populate progress."
          );
        }
      } catch (err) {
        if (err.name === "AbortError") return;

        console.error(
          "Could not load student progress:",
          err
        );

        setDashData({
          ...EMPTY_DASHBOARD,

          student: {
            ...studentProfile,

            student_id: studentId,

            full_name:
              studentProfile?.full_name ||
              studentProfile?.name ||
              "Student",

            grade:
              studentProfile?.grade ||
              studentProfile?.class ||
              "—",

            board:
              studentProfile?.board ||
              "—",
          },
        });

        setError(
          err.message ||
          "Unable to load student progress."
        );
      } finally {
        if (!controller.signal.aborted) {
          setDashLoading(false);
        }
      }
    };

    loadStudentProgress();

    return () => controller.abort();
  }, [studentId]);

  // ====================================================
  // MODAL ESCAPE HANDLER
  // ====================================================

  useEffect(() => {
    if (!activeTopicModal) return undefined;

    const handleEscape = (event) => {
      if (event.key === "Escape") {
        setActiveTopicModal(null);
      }
    };

    window.addEventListener(
      "keydown",
      handleEscape
    );

    return () => {
      window.removeEventListener(
        "keydown",
        handleEscape
      );
    };
  }, [activeTopicModal]);

  // ====================================================
  // DASHBOARD DATA
  // ====================================================

  const {
    student,
    overall_stats,
    subject_progress,
    topic_heatmap,
    struggles,
    history_timeline,
    ai_insights,
  } = dashData;

  const mastery = clamp(
    overall_stats?.overall_mastery
  );

  // ====================================================
  // SUBJECT FILTER OPTIONS
  // ====================================================

  const subjectOptions = useMemo(() => {
    const subjects = new Set(
      topic_heatmap
        .map((item) => item.subject)
        .filter(Boolean)
    );

    return ["ALL", ...Array.from(subjects)];
  }, [topic_heatmap]);

  useEffect(() => {
    if (!subjectOptions.includes(filterSubject)) {
      setFilterSubject("ALL");
    }
  }, [subjectOptions, filterSubject]);

  // ====================================================
  // FILTERED HEATMAP
  // ====================================================

  const filteredHeatmap = useMemo(() => {
    return topic_heatmap.filter((tile) => {
      const score = toPercent(tile.score);

      const matchesSubject =
        filterSubject === "ALL" ||
        String(tile.subject || "").toLowerCase() ===
          filterSubject.toLowerCase();

      const matchesStatus =
        filterStatus === "ALL" ||
        statusFromScore(score) === filterStatus;

      return matchesSubject && matchesStatus;
    });
  }, [topic_heatmap, filterSubject, filterStatus]);

  // ====================================================
  // SUBJECT ACCORDION
  // ====================================================

  const toggleSubjectExpand = (subjectName) => {
    setExpandedSubjects((previous) => ({
      ...previous,
      [subjectName]: !previous[subjectName],
    }));
  };

  // ====================================================
  // LOADING STATE
  // ====================================================

  if (dashLoading) {
    return (
      <div className="po-root po-loading">
        <style>{STYLES}</style>

        <div className="text-center">
          <div
            className="spinner-border po-spinner mb-3"
            role="status"
          />

          <h4>Loading Guardian Portal...</h4>

          <p>
            Connecting student mastery data
          </p>
        </div>
      </div>
    );
  }

  // ====================================================
  // EMPTY STUDENT STATE
  // ====================================================

  if (!student) {
    return (
      <div className="po-root po-loading">
        <style>{STYLES}</style>

        <div className="po-card po-empty-card text-center">
          <ShieldCheck
            size={42}
            className="po-primary-icon mb-3"
          />

          <h3>Guardian Dashboard</h3>

          <p className="po-muted">
            {error ||
              "No student information is available."}
          </p>

          <p className="po-muted small mb-0">
            Please log in using the student account
            and verify the student ID in AuthContext.
          </p>
        </div>
      </div>
    );
  }

  // ====================================================
  // MAIN UI
  // ====================================================

  return (
    <div className="po-root">
      <style>{STYLES}</style>

      <div className="po-container">

        {/* =========================================
            HEADER
        ========================================= */}

        <div className="guardian-portal-bar">
          <div className="d-flex align-items-center gap-3 flex-wrap">
            <span className="portal-badge">
              <ShieldCheck size={17} />
              Guardian Portal
            </span>

            <span className="read-only-tag">
              <Eye size={14} />
              Read-Only Monitoring
            </span>
          </div>

          <div className="student-info-header">
            <div className="student-avatar">
              <BookOpen size={19} />
            </div>

            <div>
              <div className="student-header-name">
                {student.full_name}
              </div>

              <div className="student-header-sub">
                Grade {student.grade} · {student.board}
              </div>
            </div>
          </div>
        </div>

        {/* =========================================
            ERROR / INFO MESSAGE
        ========================================= */}

        {error && (
          <div
            className="po-alert"
            role="alert"
          >
            <AlertTriangle size={17} />
            <span>{error}</span>
          </div>
        )}

        {/* =========================================
            AI PARENT SUMMARY
        ========================================= */}

        <div className="ai-insight-box">
          <div className="ai-insight-header">
            <div className="d-flex align-items-center gap-2">
              <div className="ai-icon-box">
                <BrainCircuit size={21} />
              </div>

              <div>
                <h3>
                  AI Parent Executive Summary
                </h3>

                <span>
                  Student learning insights
                </span>
              </div>
            </div>

            {ai_insights?.updated_at && (
              <span className="ai-updated">
                Updated{" "}
                {new Date(
                  ai_insights.updated_at
                ).toLocaleDateString()}
              </span>
            )}
          </div>

          <p className="ai-summary-text">
            {ai_insights?.summary ||
              "AI insights will appear here when enough student learning activity is available."}
          </p>

          <div className="ai-insight-bottom">
            <div>
              <span>Strongest Area</span>

              <strong className="text-teal">
                {ai_insights?.strongest_subject ||
                  "Not available yet"}
              </strong>
            </div>

            <div>
              <span>Priority Focus</span>

              <strong className="text-orange">
                {ai_insights?.weakest_topic ||
                  "Not available yet"}
              </strong>
            </div>
          </div>
        </div>

        {/* =========================================
            MASTERY + SNAPSHOT
        ========================================= */}

        <div className="po-grid-top">

          {/* Overall Mastery */}

          <div className="po-card mastery-card">
            <div className="po-card-header">
              <h3 className="po-card-title">
                <Award size={21} />
                Overall Mastery
              </h3>

              <span className="live-tag">
                <span className="live-dot" />
                LIVE
              </span>
            </div>

            <div className="gauge-container">
              <ResponsiveContainer
                width={220}
                height={205}
              >
                <PieChart>
                  <Pie
                    data={[
                      {
                        name: "Mastery",
                        value: mastery,
                      },
                      {
                        name: "Remaining",
                        value: 100 - mastery,
                      },
                    ]}
                    cx="50%"
                    cy="50%"
                    innerRadius={70}
                    outerRadius={90}
                    startAngle={225}
                    endAngle={-45}
                    dataKey="value"
                    stroke="none"
                    isAnimationActive={false}
                  >
                    <Cell fill="#14B8A6" />
                    <Cell fill="#334155" />
                  </Pie>
                </PieChart>
              </ResponsiveContainer>

              <div className="gauge-center">
                <div className="gauge-number">
                  {mastery.toFixed(1)}%
                </div>

                <div className="gauge-caption">
                  Overall Score
                </div>
              </div>
            </div>

            <div className="gauge-grade">
              Grade {overall_stats.grade_label}
            </div>

            <p className="po-muted text-center mt-3 mb-0 small">
              Based on {overall_stats.total_topics} evaluated topics
            </p>
          </div>

          {/* Academic Snapshot */}

          <div className="po-card">
            <div className="po-card-header">
              <h3 className="po-card-title">
                <Activity size={21} />
                Academic Snapshot
              </h3>

              <span className="po-muted small">
                Digital Twin Analytics
              </span>
            </div>

            <div className="metric-grid">

              <div className="metric-tile metric-teal">
                <div className="metric-icon">
                  <Award size={19} />
                </div>

                <div className="metric-val">
                  {overall_stats.mastered_topics}
                </div>

                <div className="metric-lbl">
                  Mastered Topics
                </div>

                <div className="metric-sub">
                  85% and above
                </div>
              </div>

              <div className="metric-tile metric-blue">
                <div className="metric-icon">
                  <TrendingUp size={19} />
                </div>

                <div className="metric-val">
                  {overall_stats.proficient_topics}
                </div>

                <div className="metric-lbl">
                  Proficient
                </div>

                <div className="metric-sub">
                  70–84%
                </div>
              </div>

              <div className="metric-tile metric-orange">
                <div className="metric-icon">
                  <Activity size={19} />
                </div>

                <div className="metric-val">
                  {overall_stats.developing_topics}
                </div>

                <div className="metric-lbl">
                  Developing
                </div>

                <div className="metric-sub">
                  50–69%
                </div>
              </div>

              <div className="metric-tile metric-red">
                <div className="metric-icon">
                  <AlertTriangle size={19} />
                </div>

                <div className="metric-val">
                  {overall_stats.struggling_topics}
                </div>

                <div className="metric-lbl">
                  Needs Attention
                </div>

                <div className="metric-sub">
                  Below 50%
                </div>
              </div>

            </div>

            {/* Additional Metrics */}

            <div className="additional-metrics">

              <div className="additional-metric">
                <span>Tests Taken</span>

                <strong>
                  {overall_stats.tests_completed}
                </strong>
              </div>

              <div className="additional-metric">
                <span>Viva Sessions</span>

                <strong className="text-teal">
                  {overall_stats.viva_sessions}
                </strong>
              </div>

              <div className="additional-metric">
                <span>Total Topics</span>

                <strong>
                  {overall_stats.total_topics}
                </strong>
              </div>

              <div className="additional-metric">
                <span>Access Mode</span>

                <strong className="text-teal">
                  Read Only
                </strong>
              </div>

            </div>
          </div>
        </div>

        {/* =========================================
            TOPIC HEATMAP
        ========================================= */}

        <div className="po-card heatmap-section">

          <div className="po-card-header heatmap-heading">
            <div>
              <h3 className="po-card-title">
                <Layers size={21} />
                Topic Mastery Heatmap
              </h3>

              <p className="po-muted small mb-0 mt-2">
                Explore topic-wise student performance
              </p>
            </div>

            <span className="topic-count">
              {filteredHeatmap.length} Topics
            </span>
          </div>

          {/* Subject Filters */}

          <div className="filter-section">
            <div className="filter-label">
              <Filter size={14} />
              Subject
            </div>

            <div className="filter-list">
              {subjectOptions.map((subject) => (
                <button
                  key={subject}
                  type="button"
                  className={`filter-pill-btn ${
                    filterSubject === subject
                      ? "active"
                      : ""
                  }`}
                  onClick={() =>
                    setFilterSubject(subject)
                  }
                >
                  {subject}
                </button>
              ))}
            </div>
          </div>

          {/* Status Filters */}

          <div className="filter-section">
            <div className="filter-label">
              <Filter size={14} />
              Performance
            </div>

            <div className="filter-list">
              {STATUS_FILTERS.map((status) => (
                <button
                  key={status}
                  type="button"
                  className={`filter-pill-btn ${
                    filterStatus === status
                      ? "active"
                      : ""
                  }`}
                  onClick={() =>
                    setFilterStatus(status)
                  }
                >
                  {status}
                </button>
              ))}
            </div>
          </div>

          {/* Heatmap Cards */}

          {filteredHeatmap.length === 0 ? (
            <div className="po-empty-state">
              <Layers size={30} />

              <p>
                No topics match the selected filters.
              </p>
            </div>
          ) : (
            <div className="heatmap-grid">
              {filteredHeatmap.map((tile, index) => {
                const score = toPercent(tile.score);

                const color =
                  colorFromScore(score);

                return (
                  <div
                    key={`${tile.subject}-${tile.topic}-${index}`}
                    className="heatmap-tile"
                    role="button"
                    tabIndex={0}
                    onClick={() =>
                      setActiveTopicModal(tile)
                    }
                    onKeyDown={onKeyActivate(() =>
                      setActiveTopicModal(tile)
                    )}
                  >
                    <div className="heatmap-tile-header">
                      <span className="heatmap-subj">
                        {tile.subject}
                      </span>

                      <span
                        className="heatmap-score"
                        style={{ color }}
                      >
                        {score.toFixed(0)}%
                      </span>
                    </div>

                    <div className="heatmap-topic">
                      {tile.topic}
                    </div>

                    <div className="heatmap-bar-bg">
                      <div
                        className="heatmap-bar-fill"
                        style={{
                          width: `${score}%`,
                          backgroundColor: color,
                        }}
                      />
                    </div>

                    <div className="heatmap-status">
                      {statusFromScore(score)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Legend */}

          <div className="heatmap-legend">
            <span>
              <i className="legend-dot teal-dot" />
              Mastered
            </span>

            <span>
              <i className="legend-dot blue-dot" />
              Proficient
            </span>

            <span>
              <i className="legend-dot orange-dot" />
              Developing
            </span>

            <span>
              <i className="legend-dot red-dot" />
              Needs Attention
            </span>
          </div>
        </div>

        {/* =========================================
            SUBJECT BREAKDOWN + TRAJECTORY
        ========================================= */}

        <div className="row g-4 mb-4">

          {/* Subject Breakdown */}

          <div className="col-12 col-lg-7">
            <div className="po-card h-100">

              <div className="po-card-header">
                <h3 className="po-card-title">
                  <BookOpen size={21} />
                  Subject & Topic Breakdown
                </h3>

                <span className="po-muted small">
                  Click to expand
                </span>
              </div>

              {subject_progress.length === 0 && (
                <div className="po-empty-state">
                  <BookOpen size={30} />

                  <p>
                    No subject progress recorded yet.
                  </p>
                </div>
              )}

              {subject_progress.map((subject) => {
                const isOpen =
                  !!expandedSubjects[subject.name];

                const subjectScore =
                  toPercent(subject.average_score);

                return (
                  <div
                    key={subject.name}
                    className="subject-accordion-item"
                  >
                    <div
                      className="subject-accordion-header"
                      role="button"
                      tabIndex={0}
                      aria-expanded={isOpen}
                      onClick={() =>
                        toggleSubjectExpand(subject.name)
                      }
                      onKeyDown={onKeyActivate(() =>
                        toggleSubjectExpand(subject.name)
                      )}
                    >
                      <div className="subject-info">
                        <div className="subject-icon">
                          <BookOpen size={18} />
                        </div>

                        <div>
                          <div className="subject-name-txt">
                            {subject.name}
                          </div>

                          <span className="subject-topic-count">
                            {subject.mastered_topics}/
                            {subject.total_topics} Mastered
                          </span>
                        </div>
                      </div>

                      <div className="subject-right">
                        <span
                          className="subject-score"
                          style={{
                            color: colorFromScore(subjectScore),
                          }}
                        >
                          {subjectScore}%
                        </span>

                        {isOpen ? (
                          <ChevronUp size={19} />
                        ) : (
                          <ChevronDown size={19} />
                        )}
                      </div>
                    </div>

                    {isOpen && (
                      <div className="subject-table-wrapper">
                        <table className="topic-row-table">
                          <thead>
                            <tr>
                              <th>Topic</th>
                              <th>Mastery</th>
                              <th>Questions</th>
                              <th>Status</th>
                            </tr>
                          </thead>

                          <tbody>
                            {subject.topics?.map(
                              (topic) => {
                                const percentage =
                                  toPercent(topic.percentage);

                                return (
                                  <tr key={topic.topic}>
                                    <td className="topic-table-name">
                                      {topic.topic}
                                    </td>

                                    <td>
                                      <div className="table-score">
                                        <span>
                                          {percentage.toFixed(0)}%
                                        </span>

                                        <div className="heatmap-bar-bg table-progress">
                                          <div
                                            className="heatmap-bar-fill"
                                            style={{
                                              width: `${percentage}%`,
                                              backgroundColor:
                                                colorFromScore(
                                                  percentage
                                                ),
                                            }}
                                          />
                                        </div>
                                      </div>
                                    </td>

                                    <td>
                                      {topic.correct_answers} /{" "}
                                      {topic.total_questions}
                                    </td>

                                    <td>
                                      <span
                                        className={`pill-badge ${getStatusBadgeClass(
                                          topic.status
                                        )}`}
                                      >
                                        {topic.status}
                                      </span>
                                    </td>
                                  </tr>
                                );
                              }
                            )}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Trajectory + Struggles */}

          <div className="col-12 col-lg-5">
            <div className="po-card h-100">

              {/* Mastery Trajectory */}

              <div className="po-card-header">
                <h3 className="po-card-title">
                  <TrendingUp size={21} />
                  Mastery Trajectory
                </h3>
              </div>

              {history_timeline.length === 0 ? (
                <div className="po-empty-state">
                  <TrendingUp size={28} />

                  <p>
                    Trajectory will appear after sufficient learning activity.
                  </p>
                </div>
              ) : (
                <div className="trajectory-chart">
                  <ResponsiveContainer
                    width="100%"
                    height="100%"
                  >
                    <AreaChart data={history_timeline}>
                      <defs>
                        <linearGradient
                          id="masteryGradient"
                          x1="0"
                          y1="0"
                          x2="0"
                          y2="1"
                        >
                          <stop
                            offset="5%"
                            stopColor="#14B8A6"
                            stopOpacity={0.4}
                          />

                          <stop
                            offset="95%"
                            stopColor="#14B8A6"
                            stopOpacity={0}
                          />
                        </linearGradient>
                      </defs>

                      <XAxis
                        dataKey="week"
                        stroke="#94A3B8"
                        fontSize={11}
                      />

                      <YAxis
                        domain={[0, 100]}
                        stroke="#94A3B8"
                        fontSize={11}
                      />

                      <Tooltip
                        contentStyle={{
                          backgroundColor: "#1E293B",
                          border: "1px solid #14B8A6",
                          borderRadius: "10px",
                          color: "#F8FAFC",
                        }}
                      />

                      <Area
                        type="monotone"
                        dataKey="mastery"
                        stroke="#14B8A6"
                        strokeWidth={3}
                        fill="url(#masteryGradient)"
                        fillOpacity={1}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}

              {/* Struggle Areas */}

              <div className="struggle-section">
                <h3 className="po-card-title struggle-heading">
                  <AlertTriangle size={21} />
                  Key Areas for Improvement
                </h3>

                {struggles.length === 0 && (
                  <div className="po-empty-state">
                    <ShieldCheck size={28} />

                    <p>
                      No weak areas detected.
                    </p>
                  </div>
                )}

                {struggles.map((item, index) => (
                  <div
                    key={`${item.subject}-${item.topic}-${index}`}
                    className="struggle-row"
                  >
                    <div className="struggle-icon">
                      <AlertTriangle size={17} />
                    </div>

                    <div className="struggle-info">
                      <div className="struggle-topic">
                        {item.topic}
                      </div>

                      <div className="struggle-subject">
                        {item.subject}
                      </div>
                    </div>

                    <span className="struggle-score">
                      {Math.round(
                        toPercent(item.mastery_score)
                      )}%
                    </span>
                  </div>
                ))}
              </div>

            </div>
          </div>
        </div>

        {/* =========================================
            FOOTER INFO
        ========================================= */}

        <div className="po-footer">
          <ShieldCheck size={16} />

          <span>
            Guardian access is read-only. Student learning
            records are displayed from the connected account.
          </span>
        </div>

      </div>

      {/* =========================================
          TOPIC DETAIL MODAL
      ========================================= */}

      {activeTopicModal && (
        <div
          className="po-modal-backdrop"
          onClick={() => setActiveTopicModal(null)}
          role="presentation"
        >
          <div
            className="po-modal"
            role="dialog"
            aria-modal="true"
            aria-label={`${activeTopicModal.topic} details`}
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              className="po-modal-close"
              aria-label="Close"
              onClick={() => setActiveTopicModal(null)}
            >
              <X size={19} />
            </button>

            {(() => {
              const topic = activeTopicModal;

              const score = toPercent(topic.score);

              const status =
                topic.status ||
                statusFromScore(score);

              const color =
                colorFromScore(score);

              return (
                <>
                  <div className="modal-topic-subject">
                    {topic.subject}
                  </div>

                  <h3 className="modal-topic-title">
                    {topic.topic}
                  </h3>

                  <div className="modal-score-row">
                    <span
                      className="modal-score"
                      style={{ color }}
                    >
                      {score.toFixed(0)}%
                    </span>

                    <span
                      className={`pill-badge ${getStatusBadgeClass(
                        status
                      )}`}
                    >
                      {status}
                    </span>
                  </div>

                  <div className="heatmap-bar-bg modal-progress">
                    <div
                      className="heatmap-bar-fill"
                      style={{
                        width: `${score}%`,
                        backgroundColor: color,
                      }}
                    />
                  </div>

                  <div className="modal-detail-grid">
                    <div>
                      <span>Subject</span>
                      <strong>{topic.subject}</strong>
                    </div>

                    <div>
                      <span>Mastery</span>
                      <strong>{score.toFixed(0)}%</strong>
                    </div>
                  </div>

                  {(topic.correct_answers != null ||
                    topic.total_questions != null) && (
                    <div className="modal-question-info">
                      <BookOpen size={17} />

                      <span>
                        Correct Answers:{" "}
                        <strong>
                          {topic.correct_answers ?? "—"} /{" "}
                          {topic.total_questions ?? "—"}
                        </strong>
                      </span>
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
}

// ======================================================
// NAVY + TEAL + ORANGE + BLUE THEME
// ======================================================

const STYLES = `
@import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=JetBrains+Mono:wght@500;600;700&display=swap');

.po-root {
  --navy: #0F172A;
  --navy-light: #1E293B;
  --deep-teal: #102A35;
  --teal: #14B8A6;
  --light-teal: #5EEAD4;
  --orange: #F97316;
  --blue: #3B82F6;
  --white: #F8FAFC;
  --muted: #94A3B8;
  --border: rgba(94, 234, 212, 0.16);

  font-family: 'Plus Jakarta Sans', sans-serif;
  background:
    radial-gradient(circle at 10% 10%, rgba(20,184,166,.09), transparent 35%),
    radial-gradient(circle at 90% 90%, rgba(249,115,22,.06), transparent 35%),
    #0F172A;
  color: var(--white);
  min-height: 100vh;
  padding: 26px 20px 50px;
  box-sizing: border-box;
}

.po-root * {
  box-sizing: border-box;
}

.po-container {
  max-width: 1240px;
  margin: 0 auto;
}

.po-root .text-teal {
  color: #5EEAD4 !important;
}

.po-root .text-orange {
  color: #FDBA74 !important;
}

.po-root .po-muted {
  color: #94A3B8 !important;
}

.po-root .font-mono {
  font-family: 'JetBrains Mono', monospace;
}

/* LOADING */

.po-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  text-align: center;
}

.po-loading h4 {
  color: #F8FAFC;
  font-weight: 700;
}

.po-loading p {
  color: #94A3B8;
  font-size: 14px;
}

.po-spinner {
  width: 45px;
  height: 45px;
  color: #14B8A6;
  border-width: 3px;
}

.po-empty-card {
  width: 100%;
  max-width: 560px;
}

.po-primary-icon {
  color: #5EEAD4;
}

/* HEADER */

.guardian-portal-bar {
  background: linear-gradient(135deg, #1E293B, #102A35);
  border: 1px solid rgba(20,184,166,.3);
  border-radius: 17px;
  padding: 17px 22px;
  margin-bottom: 22px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  box-shadow: 0 6px 22px rgba(0,0,0,.2);
}

.portal-badge {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  background: rgba(20,184,166,.15);
  color: #5EEAD4;
  border: 1px solid rgba(20,184,166,.35);
  font-size: 12px;
  font-weight: 800;
  letter-spacing: .05em;
  text-transform: uppercase;
  padding: 8px 14px;
  border-radius: 30px;
}

.read-only-tag {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  background: rgba(148,163,184,.1);
  color: #CBD5E1;
  border: 1px solid rgba(148,163,184,.2);
  font-size: 12px;
  font-weight: 600;
  padding: 8px 12px;
  border-radius: 9px;
}

.student-info-header {
  display: flex;
  align-items: center;
  gap: 11px;
}

.student-avatar {
  width: 39px;
  height: 39px;
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #5EEAD4;
  background: rgba(20,184,166,.14);
  border: 1px solid rgba(20,184,166,.3);
}

.student-header-name {
  color: #F8FAFC;
  font-size: 14px;
  font-weight: 700;
}

.student-header-sub {
  color: #94A3B8;
  font-size: 11px;
  margin-top: 2px;
}

/* ALERT */

.po-alert {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 13px 16px;
  margin-bottom: 20px;
  border-radius: 11px;
  background: rgba(249,115,22,.1);
  border: 1px solid rgba(249,115,22,.3);
  color: #FDBA74;
  font-size: 13px;
}

/* CARDS */

.po-card {
  background: linear-gradient(145deg, #1E293B, #102A35);
  border: 1px solid var(--border);
  border-radius: 17px;
  padding: 23px;
  box-shadow: 0 5px 22px rgba(0,0,0,.22);
  position: relative;
  overflow: hidden;
  height: 100%;
  transition: border-color .25s ease, box-shadow .25s ease;
}

.po-card:hover {
  border-color: rgba(20,184,166,.38);
  box-shadow: 0 9px 28px rgba(20,184,166,.07);
}

.po-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 21px;
  flex-wrap: wrap;
}

.po-card-title {
  font-size: 17px;
  font-weight: 800;
  color: #F8FAFC;
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0;
}

.po-card-title svg {
  color: #5EEAD4;
  flex-shrink: 0;
}

.po-grid-top {
  display: grid;
  grid-template-columns: 340px minmax(0,1fr);
  gap: 20px;
  margin-bottom: 22px;
}

@media(max-width: 992px) {
  .po-grid-top {
    grid-template-columns: 1fr;
  }
}

/* AI SUMMARY */

.ai-insight-box {
  background: linear-gradient(120deg, #1E293B, #102A35);
  border: 1px solid rgba(20,184,166,.32);
  border-radius: 17px;
  padding: 21px 24px;
  margin-bottom: 22px;
  position: relative;
  overflow: hidden;
}

.ai-insight-box::before {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  width: 4px;
  height: 100%;
  background: linear-gradient(#14B8A6, #F97316);
}

.ai-insight-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.ai-icon-box {
  width: 39px;
  height: 39px;
  border-radius: 11px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #5EEAD4;
  background: rgba(20,184,166,.13);
}

.ai-insight-header h3 {
  color: #F8FAFC;
  font-size: 15px;
  font-weight: 800;
  margin: 0;
}

.ai-insight-header span {
  color: #94A3B8;
  font-size: 11px;
}

.ai-updated {
  background: rgba(20,184,166,.13);
  color: #5EEAD4 !important;
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid rgba(20,184,166,.22);
}

.ai-summary-text {
  color: #CBD5E1;
  font-size: 13.5px;
  line-height: 1.8;
  margin: 18px 0;
}

.ai-insight-bottom {
  display: flex;
  flex-wrap: wrap;
  gap: 25px;
  padding-top: 15px;
  border-top: 1px solid rgba(148,163,184,.15);
}

.ai-insight-bottom div {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.ai-insight-bottom span {
  color: #94A3B8;
  font-size: 11px;
}

.ai-insight-bottom strong {
  font-size: 13px;
}

/* LIVE TAG */

.live-tag {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  color: #5EEAD4;
  font-size: 10px;
  font-weight: 800;
  letter-spacing: .08em;
}

.live-dot {
  width: 7px;
  height: 7px;
  background: #14B8A6;
  border-radius: 50%;
  box-shadow: 0 0 9px rgba(20,184,166,.8);
}

/* MASTERY GAUGE */

.gauge-container {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 5px 0;
}

.gauge-center {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%,-50%);
  text-align: center;
  pointer-events: none;
}

.gauge-number {
  font-family: 'JetBrains Mono', monospace;
  font-size: 36px;
  font-weight: 800;
  color: #5EEAD4;
  line-height: 1.1;
}

.gauge-caption {
  color: #94A3B8;
  font-size: 11px;
  margin-top: 5px;
}

.gauge-grade {
  display: table;
  margin: -2px auto 0;
  padding: 7px 15px;
  background: rgba(20,184,166,.15);
  border: 1px solid rgba(20,184,166,.35);
  border-radius: 20px;
  color: #5EEAD4;
  font-size: 12px;
  font-weight: 800;
}

/* METRICS */

.metric-grid {
  display: grid;
  grid-template-columns: repeat(4,minmax(0,1fr));
  gap: 12px;
}

.metric-tile {
  padding: 15px;
  background: #0F172A;
  border: 1px solid #334155;
  border-radius: 13px;
  transition: all .25s ease;
  min-width: 0;
}

.metric-tile:hover {
  transform: translateY(-4px);
  border-color: #14B8A6;
}

.metric-icon {
  margin-bottom: 10px;
}

.metric-teal .metric-icon,
.metric-teal .metric-val {
  color: #5EEAD4;
}

.metric-blue .metric-icon,
.metric-blue .metric-val {
  color: #60A5FA;
}

.metric-orange .metric-icon,
.metric-orange .metric-val {
  color: #FB923C;
}

.metric-red .metric-icon,
.metric-red .metric-val {
  color: #F87171;
}

.metric-val {
  font-family: 'JetBrains Mono', monospace;
  font-size: 25px;
  font-weight: 800;
}

.metric-lbl {
  color: #E2E8F0;
  font-size: 11px;
  font-weight: 700;
  margin-top: 3px;
}

.metric-sub {
  color: #64748B;
  font-size: 10px;
  margin-top: 5px;
}

.additional-metrics {
  display: grid;
  grid-template-columns: repeat(4,minmax(0,1fr));
  gap: 10px;
  margin-top: 17px;
}

.additional-metric {
  background: rgba(15,23,42,.8);
  border: 1px solid rgba(148,163,184,.13);
  border-radius: 11px;
  padding: 12px;
  min-width: 0;
}

.additional-metric span {
  display: block;
  color: #94A3B8;
  font-size: 10px;
  font-weight: 600;
}

.additional-metric strong {
  display: block;
  color: #F8FAFC;
  font-family: 'JetBrains Mono', monospace;
  font-size: 17px;
  margin-top: 5px;
}

/* HEATMAP */

.heatmap-section {
  margin-bottom: 22px;
}

.heatmap-heading {
  align-items: flex-start;
}

.topic-count {
  color: #5EEAD4;
  background: rgba(20,184,166,.12);
  border: 1px solid rgba(20,184,166,.25);
  border-radius: 20px;
  padding: 6px 12px;
  font-size: 11px;
  font-weight: 700;
}

.filter-section {
  margin: 16px 0;
}

.filter-label {
  display: flex;
  align-items: center;
  gap: 7px;
  color: #94A3B8;
  font-size: 11px;
  font-weight: 700;
  margin-bottom: 9px;
}

.filter-label svg {
  color: #5EEAD4;
}

.filter-list {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
}

.filter-pill-btn {
  background: #0F172A;
  border: 1px solid #334155;
  color: #CBD5E1;
  font-family: inherit;
  font-size: 11px;
  font-weight: 700;
  padding: 7px 13px;
  border-radius: 22px;
  cursor: pointer;
  transition: all .2s ease;
}

.filter-pill-btn:hover {
  background: #F97316;
  color: #FFFFFF;
  border-color: #F97316;
  transform: translateY(-1px);
}

.filter-pill-btn.active {
  background: #14B8A6;
  color: #042F2E;
  border-color: #14B8A6;
}

.heatmap-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill,minmax(165px,1fr));
  gap: 12px;
  margin-top: 19px;
}

.heatmap-tile {
  background: #0F172A;
  border: 1px solid rgba(94,234,212,.17);
  border-radius: 13px;
  padding: 14px;
  cursor: pointer;
  transition: all .25s ease;
}

.heatmap-tile:hover,
.heatmap-tile:focus-visible {
  transform: translateY(-4px);
  background: linear-gradient(145deg,#F97316,#EA580C);
  border-color: #FB923C;
  box-shadow: 0 9px 23px rgba(249,115,22,.2);
  outline: none;
}

.heatmap-tile-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 7px;
  margin-bottom: 12px;
}

.heatmap-subj {
  color: #5EEAD4;
  font-size: 10px;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: .06em;
}

.heatmap-score {
  font-family: 'JetBrains Mono', monospace;
  font-size: 15px;
  font-weight: 800;
}

.heatmap-topic {
  color: #F8FAFC;
  font-size: 12px;
  font-weight: 700;
  line-height: 1.5;
  min-height: 36px;
  margin-bottom: 12px;
  overflow-wrap: anywhere;
}

.heatmap-tile:hover .heatmap-subj,
.heatmap-tile:hover .heatmap-score,
.heatmap-tile:hover .heatmap-topic {
  color: #FFFFFF !important;
}

.heatmap-bar-bg {
  width: 100%;
  height: 6px;
  background: #334155;
  border-radius: 10px;
  overflow: hidden;
}

.heatmap-bar-fill {
  height: 100%;
  border-radius: 10px;
  transition: width .4s ease;
}

.heatmap-status {
  color: #94A3B8;
  font-size: 10px;
  margin-top: 9px;
  font-weight: 600;
}

.heatmap-tile:hover .heatmap-status {
  color: #FFFFFF;
}

.heatmap-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 17px;
  margin-top: 20px;
  padding-top: 14px;
  border-top: 1px solid rgba(148,163,184,.13);
}

.heatmap-legend span {
  display: flex;
  align-items: center;
  gap: 7px;
  color: #94A3B8;
  font-size: 10px;
  font-weight: 600;
}

.legend-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.teal-dot { background: #14B8A6; }
.blue-dot { background: #3B82F6; }
.orange-dot { background: #F97316; }
.red-dot { background: #EF4444; }

/* EMPTY STATE */

.po-empty-state {
  padding: 28px 12px;
  text-align: center;
  color: #64748B;
}

.po-empty-state svg {
  color: #5EEAD4;
  margin-bottom: 10px;
}

.po-empty-state p {
  font-size: 12px;
  margin: 0;
}

/* SUBJECT ACCORDION */

.subject-accordion-item {
  background: #0F172A;
  border: 1px solid rgba(94,234,212,.15);
  border-radius: 13px;
  margin-bottom: 11px;
  overflow: hidden;
  transition: border-color .2s ease;
}

.subject-accordion-item:hover {
  border-color: rgba(20,184,166,.5);
}

.subject-accordion-header {
  padding: 15px 17px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  cursor: pointer;
  user-select: none;
}

.subject-accordion-header:hover {
  background: rgba(20,184,166,.06);
}

.subject-accordion-header:focus-visible {
  outline: 2px solid #14B8A6;
  outline-offset: -2px;
}

.subject-info {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
}

.subject-icon {
  width: 36px;
  height: 36px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  border-radius: 10px;
  background: rgba(20,184,166,.12);
  color: #5EEAD4;
}

.subject-name-txt {
  color: #F8FAFC;
  font-size: 13px;
  font-weight: 800;
  overflow-wrap: anywhere;
}

.subject-topic-count {
  display: block;
  color: #94A3B8;
  font-size: 10px;
  margin-top: 3px;
}

.subject-right {
  display: flex;
  align-items: center;
  gap: 12px;
  color: #94A3B8;
  flex-shrink: 0;
}

.subject-score {
  font-family: 'JetBrains Mono', monospace;
  font-size: 15px;
  font-weight: 800;
}

/* TABLE */

.subject-table-wrapper {
  overflow-x: auto;
  border-top: 1px solid #334155;
}

.topic-row-table {
  width: 100%;
  min-width: 520px;
  border-collapse: collapse;
}

.topic-row-table th {
  padding: 12px;
  background: #102A35;
  color: #5EEAD4;
  text-align: left;
  font-size: 10px;
  font-weight: 800;
  text-transform: uppercase;
  white-space: nowrap;
}

.topic-row-table td {
  padding: 12px;
  border-bottom: 1px solid #1E293B;
  color: #CBD5E1;
  font-size: 11px;
}

.topic-row-table tbody tr:hover {
  background: rgba(20,184,166,.06);
}

.topic-row-table tr:last-child td {
  border-bottom: none;
}

.topic-table-name {
  color: #F8FAFC !important;
  font-weight: 600;
}

.table-score {
  display: flex;
  align-items: center;
  gap: 9px;
  font-family: 'JetBrains Mono', monospace;
  font-weight: 700;
}

.table-progress {
  width: 55px;
  flex-shrink: 0;
}

/* STATUS BADGES */

.pill-badge {
  display: inline-block;
  padding: 4px 9px;
  border-radius: 20px;
  font-size: 9px;
  font-weight: 800;
  text-transform: uppercase;
  white-space: nowrap;
}

.st-mastered {
  background: rgba(20,184,166,.15);
  color: #5EEAD4;
  border: 1px solid rgba(20,184,166,.3);
}

.st-proficient {
  background: rgba(59,130,246,.15);
  color: #93C5FD;
  border: 1px solid rgba(59,130,246,.3);
}

.st-developing {
  background: rgba(249,115,22,.15);
  color: #FDBA74;
  border: 1px solid rgba(249,115,22,.3);
}

.st-attention {
  background: rgba(239,68,68,.15);
  color: #FCA5A5;
  border: 1px solid rgba(239,68,68,.3);
}

/* TRAJECTORY */

.trajectory-chart {
  height: 190px;
  width: 100%;
  margin-bottom: 15px;
}

.struggle-section {
  border-top: 1px solid rgba(148,163,184,.16);
  padding-top: 20px;
  margin-top: 12px;
}

.struggle-heading svg {
  color: #F97316;
}

.struggle-row {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 12px;
  margin-top: 10px;
  border-radius: 12px;
  background: #0F172A;
  border: 1px solid rgba(249,115,22,.22);
  transition: all .2s ease;
}

.struggle-row:hover {
  transform: translateX(3px);
  border-color: #F97316;
  background: #1E293B;
}

.struggle-icon {
  width: 34px;
  height: 34px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 9px;
  background: rgba(249,115,22,.12);
  color: #FB923C;
}

.struggle-info {
  flex: 1;
  min-width: 0;
}

.struggle-topic {
  color: #F8FAFC;
  font-size: 12px;
  font-weight: 700;
  overflow-wrap: anywhere;
}

.struggle-subject {
  color: #94A3B8;
  font-size: 10px;
  margin-top: 3px;
}

.struggle-score {
  color: #FDBA74;
  background: rgba(249,115,22,.13);
  border: 1px solid rgba(249,115,22,.25);
  border-radius: 20px;
  padding: 5px 9px;
  font-family: 'JetBrains Mono', monospace;
  font-size: 11px;
  font-weight: 800;
  white-space: nowrap;
}

/* MODAL */

.po-modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(2,6,23,.82);
  backdrop-filter: blur(6px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 18px;
  z-index: 1050;
}

.po-modal {
  position: relative;
  width: 100%;
  max-width: 440px;
  background: linear-gradient(145deg,#1E293B,#102A35);
  border: 1px solid rgba(20,184,166,.35);
  border-radius: 18px;
  padding: 28px;
  box-shadow: 0 22px 65px rgba(0,0,0,.55);
  animation: poModalIn .2s ease;
}

@keyframes poModalIn {
  from {
    opacity: 0;
    transform: translateY(10px) scale(.98);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

.po-modal-close {
  position: absolute;
  top: 14px;
  right: 14px;
  width: 32px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #0F172A;
  border: 1px solid #334155;
  border-radius: 9px;
  color: #94A3B8;
  cursor: pointer;
  transition: all .2s ease;
}

.po-modal-close:hover {
  background: #F97316;
  color: #FFFFFF;
  border-color: #F97316;
}

.modal-topic-subject {
  color: #5EEAD4;
  font-size: 11px;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: .07em;
  margin-bottom: 7px;
}

.modal-topic-title {
  color: #F8FAFC;
  font-size: 20px;
  font-weight: 800;
  margin-bottom: 20px;
  padding-right: 20px;
}

.modal-score-row {
  display: flex;
  align-items: center;
  gap: 13px;
}

.modal-score {
  font-family: 'JetBrains Mono', monospace;
  font-size: 34px;
  font-weight: 800;
}

.modal-progress {
  height: 8px;
  margin-top: 16px;
}

.modal-detail-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  margin-top: 20px;
}

.modal-detail-grid div {
  background: #0F172A;
  border: 1px solid #334155;
  border-radius: 11px;
  padding: 12px;
}

.modal-detail-grid span {
  display: block;
  color: #94A3B8;
  font-size: 10px;
  margin-bottom: 5px;
}

.modal-detail-grid strong {
  color: #F8FAFC;
  font-size: 13px;
}

.modal-question-info {
  display: flex;
  align-items: center;
  gap: 9px;
  color: #CBD5E1;
  font-size: 12px;
  margin-top: 17px;
}

.modal-question-info svg {
  color: #5EEAD4;
}

/* FOOTER */

.po-footer {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 9px;
  color: #64748B;
  font-size: 11px;
  text-align: center;
  padding: 16px 10px;
  border-top: 1px solid rgba(148,163,184,.13);
}

.po-footer svg {
  color: #14B8A6;
  flex-shrink: 0;
}

/* RESPONSIVE */

@media(max-width: 768px) {
  .po-root {
    padding: 17px 12px 35px;
  }

  .po-card {
    padding: 18px;
  }

  .guardian-portal-bar {
    padding: 15px;
  }

  .metric-grid {
    grid-template-columns: repeat(2,minmax(0,1fr));
  }

  .additional-metrics {
    grid-template-columns: repeat(2,minmax(0,1fr));
  }

  .po-card-title {
    font-size: 15px;
  }

  .heatmap-grid {
    grid-template-columns: repeat(auto-fill,minmax(140px,1fr));
  }

  .ai-insight-box {
    padding: 18px;
  }

  .gauge-number {
    font-size: 31px;
  }
}

@media(max-width: 480px) {
  .po-root {
    padding: 12px 9px 28px;
  }

  .po-card {
    padding: 14px;
    border-radius: 14px;
  }

  .guardian-portal-bar {
    padding: 13px;
  }

  .student-info-header {
    width: 100%;
  }

  .portal-badge,
  .read-only-tag {
    font-size: 10px;
  }

  .metric-grid {
    gap: 9px;
  }

  .metric-tile {
    padding: 12px;
  }

  .metric-val {
    font-size: 22px;
  }

  .metric-lbl {
    font-size: 10px;
  }

  .additional-metrics {
    gap: 8px;
  }

  .heatmap-grid {
    grid-template-columns: repeat(2,minmax(0,1fr));
    gap: 8px;
  }

  .heatmap-tile {
    padding: 11px;
  }

  .heatmap-topic {
    font-size: 11px;
  }

  .filter-pill-btn {
    padding: 6px 10px;
    font-size: 10px;
  }

  .ai-insight-bottom {
    gap: 14px;
  }

  .subject-accordion-header {
    padding: 12px;
  }

  .subject-score {
    font-size: 12px;
  }

  .po-modal {
    padding: 23px 18px;
  }

  .modal-topic-title {
    font-size: 17px;
  }

  .po-footer {
    align-items: flex-start;
    line-height: 1.6;
  }
}

/* ACCESSIBILITY */

@media(prefers-reduced-motion: reduce) {
  .po-root *,
  .po-root *::before,
  .po-root *::after {
    transition-duration: .01ms !important;
    animation-duration: .01ms !important;
    animation-iteration-count: 1 !important;
  }
}
`;
