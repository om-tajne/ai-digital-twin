import { useContext } from "react";
import { Link } from "react-router-dom";
import { AuthContext } from "../context/AuthContext";
import TopStruggles from "../components/TopStruggles";
import MasteryProgressDashboard from "../MasteryProgressDashboard";

export default function Dashboard() {
  const { user } = useContext(AuthContext);

  if (!user) {
    return (
      <div className="dashboard-page">
        <div className="dashboard-message">
          <h4>Please log in to view your dashboard.</h4>
          <Link to="/login" className="btn btn-primary mt-3">
            Go to Login
          </Link>
        </div>

        <style>{`
          .dashboard-page {
            min-height: 100vh;
            background: #0F172A;
            padding: 30px 15px;
          }

          .dashboard-message {
            color: #F8FAFC;
            text-align: center;
            padding: 30px;
          }
        `}</style>
      </div>
    );
  }

  const isPro = Boolean(user.is_pro);

  return (
    <div className="dashboard-page">
      <div className="container py-4">

        {/* Payment / Pro Plan Card */}
        <div className="pro-card mb-4">
          <div className="row align-items-center">
            <div className="col-md-8">
              <div className="pro-label">
                PREMIUM LEARNING
              </div>

              <div className="d-flex align-items-center gap-2 mb-2 flex-wrap">
                <h3 className="fw-bold mb-0 pro-title">
                  🚀 AI Digital Twin Pro
                </h3>

                {isPro && (
                  <span className="badge bg-success px-3 py-1">
                    Active
                  </span>
                )}
              </div>

              <p className="pro-description mb-3">
                {isPro
                  ? "Your Pro membership is active — unlimited quizzes, AI Viva examiner, and personalized revision enabled."
                  : "Unlock premium features and get a better personalized learning experience."}
              </p>

              <span className="pro-price">
                {isPro ? "Pro Plan • Unlocked" : "Pro Plan • ₹499"}
              </span>
            </div>

            <div className="col-md-4 text-md-end mt-4 mt-md-0">
              <Link
                to="/payment"
                className="upgrade-btn"
              >
                {isPro ? "Pro Plan Active" : "Upgrade to Pro"}
                <span className="ms-2">→</span>
              </Link>
            </div>
          </div>
        </div>

        {/* Top Struggles */}
        <TopStruggles studentId={user.student_id} />

        {/* Dynamic Mastery Cards / Garden */}
        <div className="mt-4">
          <MasteryProgressDashboard />
        </div>

      </div>

      <style>{`
        .dashboard-page {
          min-height: 100vh;
          background: #0F172A;
          color: #F8FAFC;
          padding-bottom: 40px;
        }

        .pro-card {
          position: relative;
          overflow: hidden;
          padding: 30px;
          border-radius: 18px;
          background: linear-gradient(120deg, #1E293B, #102A35);
          border: 1px solid rgba(94, 234, 212, 0.25);
          box-shadow: 0 8px 25px rgba(0, 0, 0, 0.25);
          transition: all 0.3s ease;
        }

        .pro-card:hover {
          border-color: #5EEAD4;
          box-shadow: 0 10px 30px rgba(20, 184, 166, 0.15);
          transform: translateY(-3px);
        }

        .pro-label {
          display: inline-block;
          color: #5EEAD4;
          font-size: 11px;
          font-weight: 700;
          letter-spacing: 2px;
          margin-bottom: 12px;
        }

        .pro-title {
          color: #F8FAFC;
        }

        .pro-description {
          color: #CBD5E1;
          max-width: 520px;
          line-height: 1.6;
        }

        .pro-price {
          color: #94A3B8;
          font-size: 14px;
        }

        .upgrade-btn {
          display: inline-block;
          padding: 12px 24px;
          background: #14B8A6;
          color: #0F172A;
          text-decoration: none;
          font-weight: 700;
          border-radius: 9px;
          transition: all 0.3s ease;
        }

        .upgrade-btn:hover {
          background: #F97316;
          color: #FFFFFF;
          transform: translateY(-2px);
          box-shadow: 0 6px 18px rgba(249, 115, 22, 0.25);
        }

        @media (max-width: 768px) {
          .pro-card {
            padding: 22px;
          }

          .pro-title {
            font-size: 23px;
          }

          .upgrade-btn {
            width: 100%;
            text-align: center;
          }
        }

        @media (prefers-reduced-motion: reduce) {
          .pro-card,
          .upgrade-btn {
            transition: none;
          }
        }
      `}</style>
    </div>
  );
}