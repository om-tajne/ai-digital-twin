
import { useState, useContext } from "react";
import { Link, useNavigate } from "react-router-dom";
import DatePicker from "react-datepicker";
import { AuthContext } from "../context/AuthContext";

const SignupForm = () => {
  const { signup } = useContext(AuthContext);
  const navigate = useNavigate();

  const [student, setStudent] = useState({
    full_name: "",
    email: "",
    password: "",
    confirmPassword: "",
    board: "",
    grade: "",
    guardianEmail: "",
  });

  const [dateOfBirth, setDateOfBirth] = useState(null);
  const [examDate, setExamDate] = useState(null);
  const [isMinor, setIsMinor] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setStudent({ ...student, [name]: value });
  };

  const calculateAge = (dob) => {
    const today = new Date();
    let age = today.getFullYear() - dob.getFullYear();
    const m = today.getMonth() - dob.getMonth();

    if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) {
      age--;
    }

    return age;
  };

  const handleDobChange = (date) => {
    setDateOfBirth(date);

    if (date) {
      const age = calculateAge(date);
      setIsMinor(age < 18);
    } else {
      setIsMinor(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (
      !student.full_name ||
      !student.email ||
      !student.password ||
      !student.confirmPassword ||
      !dateOfBirth ||
      !student.board ||
      !student.grade
    ) {
      alert("Please fill all required fields!");
      return;
    }

    const age = calculateAge(dateOfBirth);

    if (age < 13) {
      alert(
        "Sorry, this platform currently supports students aged 13 and above."
      );
      return;
    }

    if (student.password !== student.confirmPassword) {
      alert("Passwords do not match!");
      return;
    }

    if (age < 18 && !student.guardianEmail) {
      alert("Guardian email is required for students under 18.");
      return;
    }

    const { confirmPassword, ...studentData } = student;

    studentData.dateOfBirth = dateOfBirth.toISOString().split("T")[0];
    studentData.examDate = examDate
      ? examDate.toISOString().split("T")[0]
      : null;
    studentData.age = age;
    studentData.consentStatus =
      age < 18 ? "pending_guardian_verification" : "not_required";

    setLoading(true);

    try {
      const result = await signup(studentData);

      if (result.success) {
        navigate("/");
      } else {
        console.log("Signup result:", result);
        console.log("Signup error:", result.error);

        const errorMessage =
          result.error?.message ||
          result.error?.detail ||
          result.error?.error ||
          (typeof result.error === "string" ? result.error : null) ||
          "Could not complete signup";

        alert("Signup failed: " + errorMessage);
      }
    } catch (error) {
      alert("Signup failed: " + error.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <style>{`
        .signup-page {
          min-height: 100vh;
          background: linear-gradient(135deg, #0F172A, #102A35);
          padding: 45px 15px;
        }

        .signup-card {
          width: 100%;
          max-width: 480px;
          background: linear-gradient(145deg, #1E293B, #102A35);
          border: 1px solid rgba(94, 234, 212, 0.2);
          border-radius: 18px;
          padding: 32px;
          box-shadow: 0 12px 35px rgba(0, 0, 0, 0.35);
        }

        .signup-title {
          color: #F8FAFC;
          font-weight: 700;
          letter-spacing: 0.3px;
        }

        .signup-subtitle {
          color: #94A3B8;
          font-size: 14px;
        }

        .signup-card .form-label {
          color: #E2E8F0;
          font-size: 14px;
          font-weight: 500;
          margin-bottom: 7px;
        }

        .signup-card .form-control,
        .signup-card .form-select {
          background-color: #0F172A;
          border: 1px solid #334155;
          color: #F8FAFC;
          border-radius: 8px;
          min-height: 40px;
          font-size: 13px;
          transition: all 0.3s ease;
        }

        .signup-card .form-control::placeholder {
          color: #64748B;
        }

        .signup-card .form-control:focus,
        .signup-card .form-select:focus {
          background-color: #0F172A;
          color: #F8FAFC;
          border-color: #14B8A6;
          box-shadow: 0 0 0 3px rgba(20, 184, 166, 0.15);
        }

        .signup-card .form-select option {
          background-color: #1E293B;
          color: #F8FAFC;
        }

        .signup-card .text-muted {
          color: #94A3B8 !important;
        }

        .signup-card .form-control:focus::placeholder {
          color: #94A3B8;
        }

        .signup-date-picker {
          width: 100%;
        }

        .signup-date-picker input {
          width: 100%;
        }

        .signup-btn {
          background: linear-gradient(135deg, #14B8A6, #0D9488);
          color: #FFFFFF;
          border: none;
          border-radius: 9px;
          font-weight: 600;
          letter-spacing: 0.3px;
          transition: all 0.3s ease;
        }

        .signup-btn:hover:not(:disabled) {
          background: linear-gradient(135deg, #F97316, #EA580C);
          color: #FFFFFF;
          transform: translateY(-2px);
          box-shadow: 0 6px 18px rgba(249, 115, 22, 0.25);
        }

        .signup-btn:disabled {
          opacity: 0.7;
          cursor: not-allowed;
        }

        .signup-login-text {
          color: #CBD5E1;
          font-size: 14px;
        }

        .signup-login-link {
          color: #5EEAD4;
          font-weight: 600;
          transition: color 0.3s ease;
        }

        .signup-login-link:hover {
          color: #F97316;
        }

        .guardian-note {
          color: #94A3B8;
          font-size: 12px;
          line-height: 1.5;
        }

        .signup-card .react-datepicker-wrapper {
          display: block;
          width: 100%;
        }

        .signup-card .react-datepicker-popper {
          z-index: 20;
        }

        .signup-card .react-datepicker {
          background-color: #1E293B;
          border: 1px solid #334155;
          color: #F8FAFC;
        }

        .signup-card .react-datepicker__header {
          background-color: #0F172A;
          border-bottom: 1px solid #334155;
        }

        .signup-card .react-datepicker__current-month,
        .signup-card .react-datepicker__day-name,
        .signup-card .react-datepicker__day {
          color: #F8FAFC;
        }

        .signup-card .react-datepicker__day:hover {
          background-color: #14B8A6;
          color: #FFFFFF;
        }

        .signup-card .react-datepicker__day--selected,
        .signup-card .react-datepicker__day--keyboard-selected {
          background-color: #14B8A6;
          color: #FFFFFF;
        }

        .signup-card .react-datepicker__year-dropdown,
        .signup-card .react-datepicker__month-dropdown {
          background-color: #1E293B;
          color: #F8FAFC;
        }

        @media (max-width: 576px) {
          .signup-page {
            padding: 25px 12px;
          }

          .signup-card {
            padding: 23px 18px;
          }

          .signup-title {
            font-size: 22px;
          }
        }

        @media (prefers-reduced-motion: reduce) {
          .signup-card *,
          .signup-card *::before,
          .signup-card *::after {
            transition: none !important;
          }
        }
      `}</style>

      <div className="signup-page d-flex justify-content-center align-items-center">
        <div className="signup-card">

          <h3 className="text-center signup-title mb-2">
            Create Your Student Profile
          </h3>

          <p className="text-center signup-subtitle mb-4">
            Your AI Digital Twin starts here
          </p>

          <form onSubmit={handleSubmit}>

            <div className="mb-3">
              <label className="form-label">Full Name</label>
              <input
                type="text"
                className="form-control form-control-sm"
                name="full_name"
                value={student.full_name}
                onChange={handleChange}
                placeholder="Enter your full name"
              />
            </div>

            <div className="mb-3">
              <label className="form-label d-block">Date of Birth</label>
              <DatePicker
                selected={dateOfBirth}
                onChange={handleDobChange}
                maxDate={new Date()}
                showYearDropdown
                yearDropdownItemNumber={60}
                scrollableYearDropdown
                dateFormat="dd/MM/yyyy"
                placeholderText="Select your date of birth"
                className="form-control form-control-sm"
                wrapperClassName="signup-date-picker"
              />
            </div>

            <div className="mb-3">
              <label className="form-label">Board / Curriculum</label>
              <select
                className="form-select form-select-sm"
                name="board"
                value={student.board}
                onChange={handleChange}
              >
                <option value="">-- Select Board --</option>
                <option value="CBSE">CBSE</option>
                <option value="ICSE">ICSE</option>
                <option value="State Board">State Board</option>
                <option value="University / Undergraduate">
                  University / Undergraduate
                </option>
                <option value="Competitive Exam">
                  Competitive Exam (UPSC, SSC, JEE, NEET, etc.)
                </option>
              </select>
            </div>

            <div className="mb-3">
              <label className="form-label">Grade / Class / Year</label>
              <input
                type="text"
                className="form-control form-control-sm"
                name="grade"
                value={student.grade}
                onChange={handleChange}
                placeholder="e.g. Grade 10, B.Tech 3rd Year, UPSC Aspirant"
              />
            </div>

            <div className="mb-3">
              <label className="form-label d-block">
                Upcoming Exam Date{" "}
                <span className="text-muted">(optional)</span>
              </label>
              <DatePicker
                selected={examDate}
                onChange={(date) => setExamDate(date)}
                minDate={new Date()}
                dateFormat="dd/MM/yyyy"
                placeholderText="Select exam date"
                className="form-control form-control-sm"
                wrapperClassName="signup-date-picker"
              />
            </div>

            <div className="mb-3">
              <label className="form-label">Email</label>
              <input
                type="email"
                className="form-control form-control-sm"
                name="email"
                value={student.email}
                onChange={handleChange}
                placeholder="Enter your email"
              />
            </div>

            <div className="mb-3">
              <label className="form-label">Password</label>
              <input
                type="password"
                className="form-control form-control-sm"
                name="password"
                value={student.password}
                onChange={handleChange}
                placeholder="Enter password"
              />
            </div>

            <div className="mb-3">
              <label className="form-label">Confirm Password</label>
              <input
                type="password"
                className="form-control form-control-sm"
                name="confirmPassword"
                value={student.confirmPassword}
                onChange={handleChange}
                placeholder="Confirm password"
              />
            </div>

            {isMinor && (
              <div className="mb-3">
                <label className="form-label">
                  Guardian Email{" "}
                  <span className="text-muted">
                    (required for under-18)
                  </span>
                </label>

                <input
                  type="email"
                  className="form-control form-control-sm"
                  name="guardianEmail"
                  value={student.guardianEmail}
                  onChange={handleChange}
                  placeholder="Parent/Guardian email for consent"
                />

                <small className="guardian-note">
                  As per our policy, students under 18 need verified guardian
                  consent before their profile is created.
                </small>
              </div>
            )}

            <button
              type="submit"
              className="btn signup-btn w-100 py-2"
              disabled={loading}
            >
              {loading ? "Creating Profile..." : "Create Profile"}
            </button>

            <p className="text-center mt-3 mb-0 signup-login-text">
              Already have an account?{" "}
              <Link
                to="/login"
                className="text-decoration-none signup-login-link"
              >
                Login
              </Link>
            </p>

          </form>
        </div>
      </div>
    </>
  );
};

export default SignupForm;
