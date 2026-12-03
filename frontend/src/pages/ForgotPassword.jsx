import React, { useState } from "react";
import { Link } from "react-router-dom";

const API_URL = "http://localhost:8000";

const ForgotPassword = () => {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const handleSubmit = async (e) => {
    e.preventDefault();

    setMessage("");
    setError("");
    setLoading(true);

    try {
      const response = await fetch(
        `${API_URL}/api/v1/forgot-password`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ email }),
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.detail || "Something went wrong.");
      }

      setMessage(data.message);
    } catch (err) {
      setError(err.message || "Unable to connect to server.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <style>{`
        .forgot-page {
          min-height: 75vh;
          padding: 35px 15px;
          background: linear-gradient(135deg, #0F172A, #102A35);
        }

        .forgot-card {
          width: 100%;
          max-width: 440px;
          padding: 35px;
          color: #F8FAFC;
          background: #1E293B;
          border: 1px solid rgba(94, 234, 212, 0.2);
          border-radius: 16px;
          box-shadow: 0 15px 40px rgba(0,0,0,0.3);
        }

        .forgot-card h2 {
          color: #5EEAD4;
          font-weight: 700;
        }

        .forgot-card p {
          color: #94A3B8;
        }

        .forgot-card label {
          color: #E2E8F0;
          margin-bottom: 8px;
        }

        .forgot-card input {
          min-height: 44px;
          color: #F8FAFC;
          background: #0F172A;
          border: 1px solid #475569;
          border-radius: 8px;
        }

        .forgot-card input:focus {
          color: #F8FAFC;
          background: #0F172A;
          border-color: #14B8A6;
          box-shadow: 0 0 0 3px rgba(20,184,166,0.18);
        }

        .forgot-btn {
          color: #0F172A;
          background: #14B8A6;
          border: none;
          border-radius: 8px;
          font-weight: 700;
          padding: 11px;
        }

        .forgot-btn:hover {
          color: white;
          background: #F97316;
        }

        .forgot-link {
          color: #5EEAD4;
          text-decoration: none;
        }

        .forgot-link:hover {
          color: #F97316;
        }
      `}</style>

      <div className="forgot-page d-flex justify-content-center align-items-center">
        <div className="forgot-card">
          <h2 className="text-center mb-2">
            Forgot Password?
          </h2>

          <p className="text-center mb-4">
            Enter your registered email address. We'll send you a
            password reset link.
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

          <form onSubmit={handleSubmit}>
            <div className="mb-4">
              <label className="form-label">
                Email Address
              </label>

              <input
                type="email"
                className="form-control"
                placeholder="Enter your registered email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                required
              />
            </div>

            <button
              type="submit"
              className="forgot-btn w-100"
              disabled={loading}
            >
              {loading ? "Sending..." : "Send Reset Link"}
            </button>
          </form>

          <div className="text-center mt-4">
            <Link to="/login" className="forgot-link">
              Back to Login
            </Link>
          </div>
        </div>
      </div>
    </>
  );
};

export default ForgotPassword;