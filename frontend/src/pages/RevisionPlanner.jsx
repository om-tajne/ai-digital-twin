
import React, { useState, useEffect, useContext, useCallback } from "react";
import { AuthContext } from "../context/AuthContext";
import { Link } from "react-router-dom";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:8000";

const REVIEW_SCORES = [
  { score: 0, label: "Total Blackout", desc: "Couldn't remember anything", color: "danger" },
  { score: 1, label: "Incorrect", desc: "Remembered wrong details", color: "danger" },
  { score: 2, label: "Hard Effort", desc: "Recalled with major difficulty", color: "orange" },
  { score: 3, label: "Good Recall", desc: "Recalled after hesitation", color: "blue" },
  { score: 4, label: "Easy Recall", desc: "Recalled easily and clearly", color: "teal" },
  { score: 5, label: "Perfect", desc: "Instant, effortless recall", color: "teal" },
];

export default function RevisionPlanner() {
  const { user } = useContext(AuthContext);

  const studentId =
    user?.student_id ||
    user?.studentId ||
    user?.id ||
    user?.user?.student_id ||
    "";

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [planData, setPlanData] = useState(null);
  const [activeTab, setActiveTab] = useState("today");

  const [selectedTask, setSelectedTask] = useState(null);
  const [reviewing, setReviewing] = useState(false);
  const [reviewSuccess, setReviewSuccess] = useState("");

  const [maxMinutes, setMaxMinutes] = useState(60);
  const [savingSettings, setSavingSettings] = useState(false);

  // FETCH REVISION PLAN
  const fetchRevisionPlan = useCallback(async () => {
    if (!studentId) {
      setError("Student ID not found. Please login again.");
      setPlanData(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError("");

    try {
      let res = await fetch(
        `${API_URL}/api/v1/revision/${studentId}/plan`
      );

      if (!res.ok) {
        res = await fetch(
          `/api/students/${studentId}/revision/plan`
        );
      }

      if (!res.ok) {
        throw new Error(
          `Failed to load revision plan (Status ${res.status})`
        );
      }

      const data = await res.json();
      const plan = data.data || data;

      setPlanData(plan);
      setMaxMinutes(plan.max_daily_minutes || 60);
    } catch (err) {
      console.error("Error fetching revision plan:", err);
      setError(
        err.message || "Unable to load your revision plan."
      );
      setPlanData(null);
    } finally {
      setLoading(false);
    }
  }, [studentId]);

  useEffect(() => {
    fetchRevisionPlan();
  }, [fetchRevisionPlan]);

  // UPDATE DAILY STUDY LIMIT
  const handleUpdateSettings = async (newMaxMins) => {
    const previousValue = maxMinutes;

    setMaxMinutes(newMaxMins);
    setSavingSettings(true);
    setError("");

    try {
      const body = JSON.stringify({
        max_daily_minutes: newMaxMins,
      });

      let res = await fetch(
        `${API_URL}/api/v1/revision/${studentId}/settings`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
        }
      );

      if (!res.ok) {
        res = await fetch(
          `/api/students/${studentId}/revision/settings`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body,
          }
        );
      }

      if (!res.ok) {
        throw new Error("Failed to update daily study limit.");
      }

      const data = await res.json();

      if (data.plan) {
        setPlanData(data.plan);
      }
    } catch (err) {
      console.error("Failed to update settings:", err);
      setMaxMinutes(previousValue);
      setError(err.message || "Could not save study settings.");
    } finally {
      setSavingSettings(false);
    }
  };

  // SUBMIT SM-2 REVIEW
  const handleSubmitReview = async (qualityScore) => {
    if (!selectedTask || reviewing) return;

    setReviewing(true);
    setReviewSuccess("");
    setError("");

    try {
      const body = JSON.stringify({
        schedule_id: selectedTask.schedule_id,
        quality_score: qualityScore,
      });

      let res = await fetch(
        `${API_URL}/api/v1/revision/${studentId}/review`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
        }
      );

      if (!res.ok) {
        res = await fetch(
          `/api/students/${studentId}/revision/review`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body,
          }
        );
      }

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(
          errorData.detail || "Could not record your review."
        );
      }

      const resData = await res.json();
      const details = resData.data || resData;

      setReviewSuccess(
        `Review recorded! Next review in ${details.interval_days || 1} day(s).`
      );

      await fetchRevisionPlan();

      setTimeout(() => {
        setSelectedTask(null);
        setReviewSuccess("");
      }, 1200);
    } catch (err) {
      console.error("Error completing review:", err);
      setError(err.message || "Review submission failed.");
    } finally {
      setReviewing(false);
    }
  };

  // PRIORITY BADGE
  const getPriorityBadge = (priority) => {
    const normalized = (priority || "LOW").toUpperCase();

    if (normalized === "HIGH") {
      return (
        <span className="rp-badge rp-priority-high">
          <i className="bi bi-exclamation-triangle-fill me-1" />
          High Priority
        </span>
      );
    }

    if (normalized === "MEDIUM") {
      return (
        <span className="rp-badge rp-priority-medium">
          <i className="bi bi-clock-history me-1" />
          Medium Priority
        </span>
      );
    }

    return (
      <span className="rp-badge rp-priority-low">
        <i className="bi bi-check-circle-fill me-1" />
        Normal Priority
      </span>
    );
  };

  const todayTasks = planData?.today_tasks || [];
  const completedTasks = planData?.completed_today || [];
  const upcomingTasks = planData?.upcoming_tasks || [];

  const todayMinutes = planData?.today_minutes || 0;

  const capacityPercent = Math.min(
    100,
    Math.round((todayMinutes / (maxMinutes || 60)) * 100)
  );

  const getCapacityClass = () => {
    if (capacityPercent > 90) return "rp-progress-danger";
    if (capacityPercent > 65) return "rp-progress-orange";
    return "rp-progress-teal";
  };

  return (
    <>
      <style>{`
        .rp-root {
          min-height: 85vh;
          padding: 42px 0 60px;
          background: #0F172A;
          color: #F8FAFC;
        }

        .rp-root * {
          box-sizing: border-box;
        }

        .rp-header {
          background: linear-gradient(135deg, #1E293B, #102A35);
          border: 1px solid rgba(94,234,212,0.2);
          border-radius: 20px;
          padding: 30px;
          box-shadow: 0 12px 35px rgba(0,0,0,0.25);
        }

        .rp-heading {
          color: #F8FAFC;
          font-size: clamp(25px, 3vw, 34px);
          font-weight: 800;
        }

        .rp-description {
          color: #94A3B8;
          font-size: 14px;
          line-height: 1.8;
          max-width: 650px;
        }

        .rp-tag {
          display: inline-flex;
          align-items: center;
          gap: 7px;
          background: rgba(20,184,166,0.12);
          border: 1px solid rgba(20,184,166,0.25);
          color: #5EEAD4;
          border-radius: 30px;
          padding: 8px 14px;
          font-size: 12px;
          font-weight: 700;
        }

        .rp-sync-text {
          color: #5EEAD4;
          font-size: 12px;
          font-weight: 600;
        }

        .rp-workload {
          background: rgba(15,23,42,0.7);
          border: 1px solid rgba(148,163,184,0.18);
          border-radius: 15px;
          padding: 20px;
        }

        .rp-muted {
          color: #94A3B8 !important;
        }

        .rp-teal {
          color: #5EEAD4 !important;
        }

        .rp-orange {
          color: #FB923C !important;
        }

        .rp-blue {
          color: #38BDF8 !important;
        }

        .rp-progress-track {
          height: 10px;
          background: #334155;
          border-radius: 20px;
          overflow: hidden;
        }

        .rp-progress-fill {
          height: 100%;
          border-radius: 20px;
          transition: width 0.4s ease;
        }

        .rp-progress-teal {
          background: linear-gradient(90deg, #0D9488, #5EEAD4);
        }

        .rp-progress-orange {
          background: linear-gradient(90deg, #EA580C, #FB923C);
        }

        .rp-progress-danger {
          background: linear-gradient(90deg, #DC2626, #F87171);
        }

        .rp-select {
          background: #0F172A !important;
          color: #F8FAFC !important;
          border: 1px solid #475569 !important;
          border-radius: 9px !important;
          font-size: 13px;
          max-width: 160px;
        }

        .rp-select:focus {
          border-color: #14B8A6 !important;
          box-shadow: 0 0 0 3px rgba(20,184,166,0.12) !important;
        }

        .rp-select option {
          background: #1E293B;
          color: #F8FAFC;
        }

        .rp-tabs {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: space-between;
          gap: 15px;
          border-bottom: 1px solid #334155;
          padding-bottom: 18px;
          margin: 28px 0;
        }

        .rp-tab-list {
          display: flex;
          flex-wrap: wrap;
          gap: 9px;
        }

        .rp-tab {
          border: 1px solid #334155;
          background: #1E293B;
          color: #CBD5E1;
          padding: 10px 16px;
          border-radius: 10px;
          font-size: 13px;
          font-weight: 600;
          transition: all 0.2s ease;
        }

        .rp-tab:hover {
          border-color: #14B8A6;
          color: #5EEAD4;
        }

        .rp-tab.active {
          color: #FFFFFF;
          border-color: #0D9488;
          background: linear-gradient(135deg, #0F766E, #0D9488);
          box-shadow: 0 4px 14px rgba(20,184,166,0.16);
        }

        .rp-sync-button {
          border: 1px solid #14B8A6;
          color: #5EEAD4;
          background: transparent;
          border-radius: 30px;
          padding: 9px 17px;
          font-size: 13px;
          font-weight: 600;
          transition: all 0.2s ease;
        }

        .rp-sync-button:hover:not(:disabled) {
          background: #14B8A6;
          color: #0F172A;
        }

        .rp-sync-button:disabled {
          opacity: 0.55;
          cursor: not-allowed;
        }

        .rp-task-card {
          height: 100%;
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          padding: 22px;
          background: linear-gradient(160deg, #1E293B, #102A35);
          border: 1px solid rgba(148,163,184,0.16);
          border-radius: 16px;
          box-shadow: 0 7px 20px rgba(0,0,0,0.18);
          transition: transform 0.25s ease, border-color 0.25s ease;
        }

        .rp-task-card:hover {
          transform: translateY(-5px);
          border-color: rgba(94,234,212,0.5);
        }

        .rp-task-high {
          border-left: 4px solid #F97316;
        }

        .rp-task-medium {
          border-left: 4px solid #FBBF24;
        }

        .rp-task-low {
          border-left: 4px solid #14B8A6;
        }

        .rp-subject-badge {
          display: inline-block;
          max-width: 100%;
          overflow-wrap: anywhere;
          background: #0F172A;
          color: #CBD5E1;
          border: 1px solid #334155;
          border-radius: 30px;
          padding: 6px 11px;
          font-size: 11px;
        }

        .rp-badge {
          display: inline-flex;
          align-items: center;
          white-space: nowrap;
          border-radius: 30px;
          padding: 6px 10px;
          font-size: 10px;
          font-weight: 700;
        }

        .rp-priority-high {
          color: #FDBA74;
          background: rgba(249,115,22,0.14);
          border: 1px solid rgba(249,115,22,0.3);
        }

        .rp-priority-medium {
          color: #FDE68A;
          background: rgba(245,158,11,0.12);
          border: 1px solid rgba(245,158,11,0.25);
        }

        .rp-priority-low {
          color: #5EEAD4;
          background: rgba(20,184,166,0.12);
          border: 1px solid rgba(20,184,166,0.25);
        }

        .rp-topic {
          color: #F8FAFC;
          font-size: 19px;
          font-weight: 700;
          line-height: 1.45;
          overflow-wrap: anywhere;
        }

        .rp-stats {
          background: #0F172A;
          border: 1px solid #334155;
          border-radius: 12px;
          padding: 14px 8px;
        }

        .rp-stat-label {
          color: #94A3B8;
          font-size: 11px;
          display: block;
          margin-bottom: 5px;
        }

        .rp-stat-value {
          font-size: 15px;
          font-weight: 750;
        }

        .rp-action-button {
          width: 100%;
          background: linear-gradient(135deg, #14B8A6, #0D9488);
          border: none;
          border-radius: 10px;
          color: #FFFFFF;
          padding: 12px;
          font-weight: 700;
          font-size: 13px;
          transition: all 0.2s ease;
        }

        .rp-action-button:hover:not(:disabled) {
          background: linear-gradient(135deg, #F97316, #EA580C);
          transform: translateY(-2px);
          box-shadow: 0 6px 18px rgba(249,115,22,0.2);
        }

        .rp-action-button:disabled {
          opacity: 0.55;
          cursor: not-allowed;
        }

        .rp-empty {
          background: linear-gradient(145deg, #1E293B, #102A35);
          border: 1px solid #334155;
          border-radius: 17px;
          padding: 48px 25px;
          text-align: center;
        }

        .rp-empty-icon {
          font-size: 48px;
          color: #FB923C;
          margin-bottom: 15px;
        }

        .rp-empty h3 {
          color: #F8FAFC;
          font-weight: 750;
        }

        .rp-empty p {
          color: #94A3B8;
          max-width: 500px;
          margin: 10px auto 18px;
          font-size: 14px;
          line-height: 1.7;
        }

        .rp-secondary-button {
          display: inline-block;
          color: #5EEAD4;
          border: 1px solid #14B8A6;
          background: transparent;
          border-radius: 30px;
          padding: 10px 20px;
          text-decoration: none;
          font-size: 13px;
          font-weight: 650;
        }

        .rp-secondary-button:hover {
          color: #0F172A;
          background: #5EEAD4;
        }

        .rp-completed-card {
          height: 100%;
          background: #1E293B;
          border: 1px solid rgba(20,184,166,0.22);
          border-radius: 14px;
          padding: 18px;
        }

        .rp-completed-card h5 {
          color: #F8FAFC;
          font-size: 16px;
          font-weight: 700;
          overflow-wrap: anywhere;
        }

        .rp-table-wrap {
          background: #1E293B;
          border: 1px solid #334155;
          border-radius: 15px;
          padding: 15px;
        }

        .rp-table {
          --bs-table-bg: transparent;
          --bs-table-color: #CBD5E1;
          --bs-table-hover-bg: rgba(20,184,166,0.07);
          --bs-table-hover-color: #F8FAFC;
          min-width: 760px;
        }

        .rp-table thead th {
          color: #94A3B8;
          font-size: 11px;
          text-transform: uppercase;
          letter-spacing: 0.4px;
          border-bottom-color: #475569;
          padding: 15px 12px;
        }

        .rp-table tbody td {
          border-bottom-color: #334155;
          padding: 15px 12px;
          font-size: 13px;
        }

        .rp-table tbody tr:last-child td {
          border-bottom: 0;
        }

        .rp-table-topic {
          color: #F8FAFC;
          font-weight: 650;
        }

        .rp-date-badge {
          color: #5EEAD4;
          background: rgba(20,184,166,0.1);
          border: 1px solid rgba(20,184,166,0.25);
          border-radius: 7px;
          padding: 6px 9px;
          white-space: nowrap;
          font-size: 11px;
        }

        .rp-alert {
          padding: 13px 16px;
          border-radius: 10px;
          font-size: 13px;
          margin-bottom: 20px;
        }

        .rp-alert-error {
          color: #FCA5A5;
          background: rgba(239,68,68,0.12);
          border: 1px solid rgba(239,68,68,0.3);
        }

        .rp-loading {
          text-align: center;
          padding: 65px 15px;
          color: #94A3B8;
        }

        .rp-spinner {
          width: 45px;
          height: 45px;
          border: 4px solid #334155;
          border-top-color: #14B8A6;
          border-radius: 50%;
          animation: rp-spin 0.8s linear infinite;
          margin: 0 auto 18px;
        }

        @keyframes rp-spin {
          to { transform: rotate(360deg); }
        }

        .rp-modal-backdrop {
          position: fixed;
          inset: 0;
          z-index: 1050;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 18px;
          background: rgba(2,6,23,0.85);
          overflow-y: auto;
        }

        .rp-modal {
          width: 100%;
          max-width: 720px;
          margin: auto;
          background: linear-gradient(145deg, #1E293B, #102A35);
          border: 1px solid rgba(94,234,212,0.25);
          border-radius: 18px;
          box-shadow: 0 25px 70px rgba(0,0,0,0.5);
          overflow: hidden;
        }

        .rp-modal-header {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          gap: 15px;
          padding: 22px 25px;
          border-bottom: 1px solid #334155;
        }

        .rp-modal-title {
          color: #F8FAFC;
          font-size: 21px;
          font-weight: 750;
          overflow-wrap: anywhere;
        }

        .rp-modal-close {
          background: transparent;
          border: 0;
          color: #CBD5E1;
          font-size: 26px;
          line-height: 1;
          cursor: pointer;
        }

        .rp-modal-body {
          padding: 25px;
        }

        .rp-instructions {
          background: rgba(20,184,166,0.08);
          border: 1px solid rgba(20,184,166,0.2);
          border-radius: 12px;
          padding: 17px;
          margin-bottom: 24px;
        }

        .rp-instructions h6 {
          color: #5EEAD4;
          font-weight: 700;
        }

        .rp-instructions p {
          color: #CBD5E1;
          font-size: 13px;
          line-height: 1.7;
          margin-bottom: 0;
        }

        .rp-score-button {
          height: 100%;
          width: 100%;
          text-align: left;
          padding: 14px;
          border: 1px solid #475569;
          background: #0F172A;
          color: #F8FAFC;
          border-radius: 11px;
          transition: all 0.2s ease;
        }

        .rp-score-button:hover:not(:disabled) {
          border-color: #14B8A6;
          background: #102A35;
          transform: translateY(-2px);
        }

        .rp-score-button:disabled {
          opacity: 0.55;
          cursor: not-allowed;
        }

        .rp-score-button strong {
          display: block;
          font-size: 13px;
        }

        .rp-score-button small {
          display: block;
          color: #94A3B8;
          font-size: 11px;
          margin-top: 7px;
          line-height: 1.5;
        }

        .rp-score-number {
          display: inline-flex;
          width: 25px;
          height: 25px;
          align-items: center;
          justify-content: center;
          border-radius: 50%;
          margin-right: 7px;
          font-weight: 800;
          background: rgba(20,184,166,0.15);
          color: #5EEAD4;
        }

        .rp-review-success {
          text-align: center;
          padding: 28px 15px;
          color: #5EEAD4;
        }

        .rp-review-success i {
          font-size: 42px;
        }

        .rp-review-success h5 {
          color: #F8FAFC;
          font-weight: 750;
          margin-top: 12px;
        }

        .rp-review-success p {
          color: #94A3B8;
          font-size: 12px;
        }

        .rp-modal-footer {
          padding: 16px 25px;
          border-top: 1px solid #334155;
          display: flex;
          justify-content: flex-end;
        }

        .rp-close-button {
          background: #334155;
          border: 1px solid #475569;
          color: #F8FAFC;
          border-radius: 30px;
          padding: 9px 22px;
          font-size: 13px;
        }

        .rp-close-button:hover {
          background: #475569;
        }

        @media (max-width: 768px) {
          .rp-root {
            padding: 25px 0 40px;
          }

          .rp-header {
            padding: 22px;
          }

          .rp-tabs {
            align-items: stretch;
          }

          .rp-tab-list {
            width: 100%;
          }

          .rp-tab {
            flex: 1 1 100%;
            text-align: left;
          }

          .rp-sync-button {
            align-self: flex-start;
          }

          .rp-modal-body {
            padding: 18px;
          }
        }

        @media (max-width: 480px) {
          .rp-workload {
            padding: 15px;
          }

          .rp-heading {
            font-size: 25px;
          }

          .rp-tag {
            margin-bottom: 10px;
          }

          .rp-tab {
            font-size: 12px;
            padding: 10px;
          }
        }

        @media (prefers-reduced-motion: reduce) {
          .rp-root *,
          .rp-root *::before,
          .rp-root *::after {
            animation-duration: 0.01ms !important;
            transition-duration: 0.01ms !important;
          }
        }
      `}</style>

      <div className="rp-root">
        <div className="container">

          {/* HEADER */}
          <div className="rp-header mb-4">
            <div className="row align-items-center g-4">

              <div className="col-lg-7">
                <div className="d-flex flex-wrap align-items-center gap-3 mb-3">
                  <span className="rp-tag">
                    <i className="bi bi-cpu-fill" />
                    AI Powered Spaced Repetition
                  </span>

                  <span className="rp-sync-text">
                    <i className="bi bi-lightning-charge-fill me-1" />
                    Synced with Struggle Predictor
                  </span>
                </div>

                <h1 className="rp-heading mb-2">
                  Smart Revision Planner
                </h1>

                <p className="rp-description mb-0">
                  Turn your struggling topics into daily,
                  SM-2 balanced revision tasks. Improve
                  your memory with smarter revision and
                  a balanced study schedule.
                </p>
              </div>

              <div className="col-lg-5">
                <div className="rp-workload">

                  <div className="d-flex justify-content-between align-items-center gap-2 mb-3">
                    <span className="rp-muted small fw-semibold">
                      Daily Target Workload
                    </span>

                    <span className="rp-teal fw-bold small">
                      {todayMinutes} / {maxMinutes} mins
                    </span>
                  </div>

                  <div className="rp-progress-track">
                    <div
                      className={`rp-progress-fill ${getCapacityClass()}`}
                      style={{ width: `${capacityPercent}%` }}
                    />
                  </div>

                  <div className="d-flex justify-content-between align-items-center gap-2 mt-3">
                    <label className="rp-muted small">
                      Daily Study Limit
                    </label>

                    <select
                      className="form-select form-select-sm rp-select"
                      value={maxMinutes}
                      disabled={savingSettings || !studentId}
                      onChange={(e) =>
                        handleUpdateSettings(Number(e.target.value))
                      }
                    >
                      <option value={30}>30 mins / day</option>
                      <option value={45}>45 mins / day</option>
                      <option value={60}>60 mins / day</option>
                      <option value={90}>90 mins / day</option>
                      <option value={120}>120 mins / day</option>
                    </select>
                  </div>

                  {savingSettings && (
                    <small className="rp-teal d-block mt-2">
                      Saving settings...
                    </small>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* ERROR MESSAGE */}
          {error && (
            <div className="rp-alert rp-alert-error" role="alert">
              <i className="bi bi-exclamation-circle me-2" />
              {error}
            </div>
          )}

          {/* TABS */}
          <div className="rp-tabs">
            <div className="rp-tab-list">

              <button
                className={`rp-tab ${activeTab === "today" ? "active" : ""}`}
                onClick={() => setActiveTab("today")}
              >
                <i className="bi bi-calendar-event me-2" />
                Today's Tasks ({todayTasks.length})
              </button>

              <button
                className={`rp-tab ${activeTab === "completed" ? "active" : ""}`}
                onClick={() => setActiveTab("completed")}
              >
                <i className="bi bi-check-all me-2" />
                Completed Today ({completedTasks.length})
              </button>

              <button
                className={`rp-tab ${activeTab === "upcoming" ? "active" : ""}`}
                onClick={() => setActiveTab("upcoming")}
              >
                <i className="bi bi-clock-history me-2" />
                Upcoming Reviews ({upcomingTasks.length})
              </button>

            </div>

            <button
              className="rp-sync-button"
              onClick={fetchRevisionPlan}
              disabled={loading}
            >
              <i className={`bi bi-arrow-repeat me-2 ${loading ? "rp-spin-icon" : ""}`} />
              {loading ? "Syncing..." : "Sync & Rebalance"}
            </button>
          </div>

          {/* LOADING */}
          {loading ? (
            <div className="rp-loading">
              <div className="rp-spinner" />
              <h6 className="text-light fw-bold">
                Preparing Your Revision Plan
              </h6>
              <p className="small mb-0">
                Loading your scheduled SM-2 revision tasks...
              </p>
            </div>
          ) : !error && planData ? (
            <div>

              {/* TODAY'S TASKS */}
              {activeTab === "today" && (
                <div>
                  {todayTasks.length === 0 ? (
                    <div className="rp-empty">
                      <div className="rp-empty-icon">
                        <i className="bi bi-trophy-fill" />
                      </div>

                      <h3>All Done For Today!</h3>

                      <p>
                        You have completed all scheduled
                        revision tasks for today. Great job!
                        Keep your learning momentum going.
                      </p>

                      <Link to="/test" className="rp-secondary-button">
                        <i className="bi bi-journal-check me-2" />
                        Take a Practice Test
                      </Link>
                    </div>
                  ) : (
                    <div className="row g-4">
                      {todayTasks.map((task) => (
                        <div
                          key={task.schedule_id}
                          className="col-md-6 col-lg-4"
                        >
                          <div
                            className={`rp-task-card ${
                              task.priority === "HIGH"
                                ? "rp-task-high"
                                : task.priority === "MEDIUM"
                                ? "rp-task-medium"
                                : "rp-task-low"
                            }`}
                          >
                            <div>
                              <div className="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-3">
                                <span className="rp-subject-badge">
                                  {task.subject || "General"}
                                </span>

                                {getPriorityBadge(task.priority)}
                              </div>

                              <h4 className="rp-topic mb-4">
                                {task.topic}
                              </h4>

                              <div className="rp-stats mb-3">
                                <div className="row text-center g-0">

                                  <div className="col-4 border-end border-secondary">
                                    <span className="rp-stat-label">
                                      Struggle
                                    </span>
                                    <span className="rp-stat-value rp-orange">
                                      {Number(task.struggle_score || 0).toFixed(2)}
                                    </span>
                                  </div>

                                  <div className="col-4 border-end border-secondary">
                                    <span className="rp-stat-label">
                                      Est. Time
                                    </span>
                                    <span className="rp-stat-value rp-blue">
                                      <i className="bi bi-clock me-1" />
                                      {task.estimated_minutes || 0}m
                                    </span>
                                  </div>

                                  <div className="col-4">
                                    <span className="rp-stat-label">
                                      SM-2 Ease
                                    </span>
                                    <span className="rp-stat-value rp-teal">
                                      {task.ease_factor || 2.5}
                                    </span>
                                  </div>

                                </div>
                              </div>
                            </div>

                            <button
                              className="rp-action-button"
                              onClick={() => {
                                setSelectedTask(task);
                                setReviewSuccess("");
                              }}
                            >
                              <i className="bi bi-play-circle-fill me-2" />
                              Start SM-2 Review
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* COMPLETED TASKS */}
              {activeTab === "completed" && (
                <div>
                  {completedTasks.length === 0 ? (
                    <div className="rp-empty">
                      <div className="rp-empty-icon">
                        <i className="bi bi-journal-bookmark" />
                      </div>

                      <h3>No Completed Tasks Yet</h3>

                      <p>
                        Select a task from Today's Tasks and
                        complete your first revision session.
                      </p>

                      <button
                        className="rp-action-button mx-auto"
                        style={{ maxWidth: "220px" }}
                        onClick={() => setActiveTab("today")}
                      >
                        View Today's Tasks
                      </button>
                    </div>
                  ) : (
                    <div className="row g-3">
                      {completedTasks.map((task) => (
                        <div
                          key={task.schedule_id}
                          className="col-md-6 col-lg-4"
                        >
                          <div className="rp-completed-card">
                            <div className="d-flex justify-content-between align-items-center gap-2 mb-3">
                              <span className="rp-badge rp-priority-low">
                                <i className="bi bi-check-lg me-1" />
                                Completed
                              </span>

                              <span className="rp-muted small">
                                {task.interval_days} day interval
                              </span>
                            </div>

                            <h5>{task.topic}</h5>

                            <p className="rp-muted small mb-0">
                              {task.subject} &bull; Repetition #
                              {task.repetition}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* UPCOMING TASKS */}
              {activeTab === "upcoming" && (
                <div>
                  {upcomingTasks.length === 0 ? (
                    <div className="rp-empty">
                      <div className="rp-empty-icon">
                        <i className="bi bi-calendar-check" />
                      </div>

                      <h3>No Upcoming Reviews</h3>

                      <p>
                        There are no spaced revision tasks
                        scheduled for upcoming dates.
                      </p>
                    </div>
                  ) : (
                    <div className="rp-table-wrap table-responsive">
                      <table className="table table-hover align-middle mb-0 rp-table">
                        <thead>
                          <tr>
                            <th>Topic & Subject</th>
                            <th>Scheduled Date</th>
                            <th>Priority</th>
                            <th>SM-2 Interval</th>
                            <th>Repetitions</th>
                            <th>Ease Factor</th>
                          </tr>
                        </thead>

                        <tbody>
                          {upcomingTasks.map((task) => (
                            <tr key={task.schedule_id}>
                              <td>
                                <div className="rp-table-topic">
                                  {task.topic}
                                </div>
                                <span className="rp-muted small">
                                  {task.subject}
                                </span>
                              </td>

                              <td>
                                <span className="rp-date-badge">
                                  <i className="bi bi-calendar3 me-1" />
                                  {task.scheduled_date}
                                </span>
                              </td>

                              <td>
                                {getPriorityBadge(task.priority)}
                              </td>

                              <td>
                                <span className="rp-blue fw-bold">
                                  {task.interval_days} day(s)
                                </span>
                              </td>

                              <td>
                                <span className="rp-subject-badge">
                                  #{task.repetition}
                                </span>
                              </td>

                              <td>
                                <span className="rp-teal fw-bold">
                                  {task.ease_factor}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

            </div>
          ) : null}

          {/* REVIEW MODAL */}
          {selectedTask && (
            <div
              className="rp-modal-backdrop"
              onMouseDown={(e) => {
                if (
                  e.target === e.currentTarget &&
                  !reviewing
                ) {
                  setSelectedTask(null);
                }
              }}
            >
              <div
                className="rp-modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby="rp-modal-title"
              >
                <div className="rp-modal-header">
                  <div>
                    <span className="rp-tag mb-2">
                      {selectedTask.subject}
                    </span>

                    <h4
                      id="rp-modal-title"
                      className="rp-modal-title mb-0 mt-2"
                    >
                      {selectedTask.topic}
                    </h4>
                  </div>

                  <button
                    type="button"
                    className="rp-modal-close"
                    onClick={() => {
                      if (!reviewing) {
                        setSelectedTask(null);
                        setReviewSuccess("");
                      }
                    }}
                    disabled={reviewing}
                    aria-label="Close"
                  >
                    &times;
                  </button>
                </div>

                <div className="rp-modal-body">
                  {reviewSuccess ? (
                    <div className="rp-review-success">
                      <i className="bi bi-check-circle-fill" />
                      <h5>{reviewSuccess}</h5>
                      <p>
                        SM-2 algorithm updated your next
                        revision interval.
                      </p>
                    </div>
                  ) : (
                    <>
                      <div className="rp-instructions">
                        <h6>
                          <i className="bi bi-lightbulb-fill me-2" />
                          Review Instructions
                        </h6>

                        <p>
                          Think back or perform a quick mental
                          recall of the key formulas, concepts,
                          and mechanisms for{" "}
                          <strong className="text-white">
                            {selectedTask.topic}
                          </strong>
                          . Then rate how easily you recalled
                          the topic below.
                        </p>
                      </div>

                      <h6 className="text-light fw-bold text-center mb-3">
                        Rate Your Recall Performance
                      </h6>

                      <div className="row g-2">
                        {REVIEW_SCORES.map((item) => (
                          <div
                            key={item.score}
                            className="col-md-4 col-6"
                          >
                            <button
                              className="rp-score-button"
                              disabled={reviewing}
                              onClick={() =>
                                handleSubmitReview(item.score)
                              }
                            >
                              <strong>
                                <span className="rp-score-number">
                                  {item.score}
                                </span>
                                {item.label}
                              </strong>

                              <small>{item.desc}</small>
                            </button>
                          </div>
                        ))}
                      </div>

                      {reviewing && (
                        <p className="rp-teal text-center small mt-3 mb-0">
                          <span className="spinner-border spinner-border-sm me-2" />
                          Recording your review...
                        </p>
                      )}
                    </>
                  )}
                </div>

                <div className="rp-modal-footer">
                  <button
                    type="button"
                    className="rp-close-button"
                    disabled={reviewing}
                    onClick={() => {
                      setSelectedTask(null);
                      setReviewSuccess("");
                    }}
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          )}

        </div>
      </div>
    </>
  );
}
