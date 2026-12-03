import React, { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

const API_URL = "http://localhost:8000";

const ResetPassword = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const token = searchParams.get("token");

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const handleSubmit = async (e) => {
    e.preventDefault();

    setMessage("");
    setError("");

    if (!token) {
      setError("Password reset token is missing.");
      return;
    }

    if (password.length < 8) {
      setError("Password must contain at least 8 characters.");
      return;
    }

    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setLoading(true);

    try {
      const response = await fetch(
        `${API_URL}/api/v1/reset-password`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            token,
            new_password: password,
          }),
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.detail || "Password reset failed.");
      }

      setMessage(data.message);

      setTimeout(() => {
        navigate("/login");
      }, 2000);
    } catch (err) {
      setError(err.message || "Unable to connect to server.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <style>{`
        .reset-page {
          min-height: 75vh;
          padding: 35px 15px;
          background: linear-gradient(135deg, #0F172A, #102A35);
        }

        .reset-card {
          width: 100%;
          max-width: 440px;
          padding: 35px;
          color: #F8FAFC;
          background: #1E293B;
          border: 1px solid rgba(94,234,212,0.2);
          border-radius: 16px;
          box-shadow: 0 15px 40px rgba(0,0,0,0.3);
        }

        .reset-card h2 {
          color: #5EEAD4;
          font-weight: 700;
        }

        .reset-card p,
        .reset-card label {
          color: #CBD5E1;
        }

        .reset-card input {
          min-height: 44px;
          color: #F8FAFC;
          background: #0F172A;
          border: 1px solid #475569;
          border-radius: 8px;
        }

        .reset-card input:focus {
          color: #F8FAFC;
          background: #0F172A;
          border-color: #14B8A6;
          box-shadow: 0 0 0 3px rgba(20,184,166,0.18);
        }

        .reset-btn {
          padding: 11px;
          color: #0F172A;
          background: #14B8A6;
          border: none;
          border-radius: 8px;
          font-weight: 700;
        }

        .reset-btn:hover {
          color: white;
          background: #F97316;
        }

        .reset-link {
          color: #5EEAD4;
          text-decoration: none;
        }
      `}</style>

      <div className="reset-page d-flex justify-content-center align-items-center">
        <div className="reset-card">
          <h2 className="text-center mb-2">
            Reset Password
          </h2>

          <p className="text-center mb-4">
            Create a new password for your account.
          </p>

          {message && (
            <div className="alert alert-success">
              {message}
            </div>
          )}

          {error && (
            <div className="alert alert-danger">
              {error}
            </div>
          )}

          {!token ? (
            <div className="text-center">
              <p>Reset link is missing or invalid.</p>
              <Link to="/forgotpassword" className="reset-link">
                Request a new reset link
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit}>
              <div className="mb-3">
                <label className="form-label">
                  New Password
                </label>

                <input
                  type="password"
                  className="form-control"
                  placeholder="Enter new password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                  required
                />
              </div>

              <div className="mb-4">
                <label className="form-label">
                  Confirm Password
                </label>

                <input
                  type="password"
                  className="form-control"
                  placeholder="Confirm new password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  autoComplete="new-password"
                  required
                />
              </div>

              <button
                type="submit"
                className="reset-btn w-100"
                disabled={loading || Boolean(message)}
              >
                {loading ? "Updating..." : "Reset Password"}
              </button>
            </form>
          )}

          <div className="text-center mt-4">
            <Link to="/login" className="reset-link">
              Back to Login
            </Link>
          </div>
        </div>
      </div>
    </>
  );
};

export default ResetPassword;