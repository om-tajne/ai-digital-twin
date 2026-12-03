import { useState, useContext } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AuthContext } from "../context/AuthContext";

const LoginForm = () => {
  const { login } = useContext(AuthContext);
  const navigate = useNavigate();

  const [user, setUser] = useState({
    email: "",
    password: "",
  });

  const [loading, setLoading] = useState(false);
  const [demoHint, setDemoHint] = useState("");

  const fillDemoAccount = (email, label) => {
    setUser({ email, password: "Demo@1234" });
    setDemoHint(`Filled ${label} (${email}) — click Login`);
  };

  const handleChange = (e) => {
    const { name, value } = e.target;

    setUser((prev) => ({
      ...prev,
      [name]: value,
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!user.email || !user.password) {
      alert("Please enter email and password.");
      return;
    }

    setLoading(true);

    try {
      const result = await login(user.email, user.password);

      if (result?.success) {
        navigate("/");
      } else {
        alert(
          "Login failed: " +
            (result?.error || "Invalid Email or Password!")
        );
      }
    } catch (error) {
      console.error("Login error:", error);
      alert("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <style>
        {`
          .login-page {
            min-height: 85vh;
            padding: 30px 15px;
            background: linear-gradient(135deg, #0F172A, #102A35);
          }

          .login-card {
            width: 100%;
            max-width: 420px;
            padding: 35px !important;
            background: #1E293B;
            border: 1px solid rgba(94, 234, 212, 0.2);
            border-radius: 16px;
            color: #F8FAFC;
            box-shadow: 0 15px 40px rgba(0, 0, 0, 0.3);
          }

          .login-title {
            color: #5EEAD4;
            font-size: 28px;
          }

          .login-subtitle {
            color: #94A3B8;
          }

          .login-card .form-label {
            color: #E2E8F0;
            font-weight: 500;
            margin-bottom: 8px;
          }

          .login-card .form-control {
            min-height: 42px;
            color: #F8FAFC;
            background: #0F172A;
            border: 1px solid #475569;
            border-radius: 8px;
            padding: 10px 12px;
          }

          .login-card .form-control::placeholder {
            color: #94A3B8;
          }

          .login-card .form-control:focus {
            color: #F8FAFC;
            background: #0F172A;
            border-color: #14B8A6;
            box-shadow: 0 0 0 3px rgba(20, 184, 166, 0.18);
          }

          .login-submit {
            color: #0F172A !important;
            background: #14B8A6 !important;
            border: 1px solid #14B8A6 !important;
            border-radius: 8px;
            font-weight: 700;
            transition: all 0.25s ease;
          }

          .login-submit:hover:not(:disabled) {
            color: #FFFFFF !important;
            background: #F97316 !important;
            border-color: #F97316 !important;
            transform: translateY(-2px);
          }

          .login-submit:disabled {
            opacity: 0.65;
            cursor: not-allowed;
          }

          .login-link {
            color: #5EEAD4 !important;
            font-weight: 500;
          }

          .login-link:hover {
            color: #F97316 !important;
            text-decoration: underline !important;
          }

          .login-footer-text {
            color: #CBD5E1;
          }

          .demo-box {
            border-color: rgba(148, 163, 184, 0.2) !important;
          }

          .demo-hint {
            color: #5EEAD4;
          }

          @media (max-width: 480px) {
            .login-card {
              padding: 25px 20px !important;
            }

            .login-title {
              font-size: 24px;
            }
          }

          @media (prefers-reduced-motion: reduce) {
            .login-submit {
              transition: none;
            }
          }
        `}
      </style>

      <div className="login-page d-flex justify-content-center align-items-center">
        <div className="login-card">
          <h3 className="text-center fw-bold mb-2 login-title">
            Welcome Back
          </h3>

          <p className="text-center mb-4 login-subtitle">
            Login to continue
          </p>

          <form onSubmit={handleSubmit}>
            {/* Email */}
            <div className="mb-3">
              <label className="form-label">Email</label>

              <input
                type="email"
                className="form-control"
                name="email"
                value={user.email}
                onChange={handleChange}
                placeholder="Enter your email"
                autoComplete="email"
                required
              />
            </div>

            {/* Password */}
            <div className="mb-4">
              <label className="form-label">Password</label>

              <input
                type="password"
                className="form-control"
                name="password"
                value={user.password}
                onChange={handleChange}
                placeholder="Enter your password"
                autoComplete="current-password"
                required
              />
            </div>

            {/* Login Button */}
            <button
              type="submit"
              className="btn login-submit w-100 py-2"
              disabled={loading}
            >
              {loading ? "Authenticating..." : "Login"}
            </button>

            {/* Quick Demo Credentials */}
            <div className="mt-3 pt-3 border-top demo-box">
              <div className="text-center login-subtitle small mb-2">
                Quick Demo Credentials
              </div>
              <div className="d-flex gap-2">
                <button
                  type="button"
                  className="btn btn-outline-info btn-sm flex-fill"
                  onClick={() =>
                    fillDemoAccount(
                      "demo@aidigitaltwin.com",
                      "Demo Student (Pro)"
                    )
                  }
                >
                  Demo Student (Pro)
                </button>
                <button
                  type="button"
                  className="btn btn-outline-secondary btn-sm flex-fill"
                  onClick={() =>
                    fillDemoAccount(
                      "demo.free@aidigitaltwin.com",
                      "Demo Student (Free)"
                    )
                  }
                >
                  Demo Student (Free)
                </button>
              </div>
              {demoHint && (
                <div className="text-center demo-hint small mt-2">
                  {demoHint}
                </div>
              )}
            </div>

            {/* Links */}
            <div className="text-center mt-4">
              <p className="mb-3">
                <Link
                  to="/forgotpassword"
                  className="text-decoration-none login-link"
                >
                  Forgot Password?
                </Link>
              </p>

              <p className="mb-0 login-footer-text">
                Don&apos;t have an account?{" "}
                <Link
                  to="/signup"
                  className="text-decoration-none fw-semibold login-link"
                >
                  Sign Up
                </Link>
              </p>
            </div>
          </form>
        </div>
      </div>
    </>
  );
};

export default LoginForm;