import { useContext } from "react";
import { Link } from "react-router-dom";
import { AuthContext } from "../context/AuthContext";
import TopStruggles from "../components/TopStruggles";
import MasteryProgressDashboard from "../MasteryProgressDashboard";

export default function Dashboard() {
  const { user } = useContext(AuthContext);

  if (!user) {
    return (
      <div className="container py-5 text-light text-center">
        <h4>Please log in to view your dashboard.</h4>
        <Link to="/login" className="btn btn-primary mt-3">
          Go to Login
        </Link>
      </div>
    );
  }

  return (
    <div className="container py-4">
      {/* AI Struggle Predictor Widget */}
      <TopStruggles studentId={user.student_id} />

      {/* Dynamic Mastery Cards / Garden */}
      <div className="mt-4">
        <MasteryProgressDashboard />
      </div>
    </div>
  );
}
