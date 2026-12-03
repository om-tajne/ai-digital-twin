
import { useContext } from "react";
import { NavLink, Link } from "react-router-dom";
import { AuthContext } from "../context/AuthContext";
import "./Header.css";

const Header = () => {
  const { user, logout } = useContext(AuthContext);

  const navLinks = [
    { to: "/", icon: "bi-house-door", label: "Home" },
    { to: "/library", icon: "bi-book", label: "Library" },
    { to: "/test", icon: "bi-pencil-square", label: "Test Practice" },
    { to: "/dashboard", icon: "bi-bar-chart-line", label: "Top Struggles" },
    { to: "/study-planner", icon: "bi-calendar-check", label: "Study Planner" },
    { to: "/payment", icon: "bi-credit-card", label: "Pro Plan" },
    { to: "/student-profile", icon: "bi-person-circle", label: "Student Profile" },
    { to: "/parents-dashboard", icon: "bi-people", label: "Parents Dashboard" },
  ];

  return (
    <header className="app-header">
      <div className="container-fluid px-4 px-lg-5">
        <div className="header-content">

          {/* Logo */}
          <Link to="/" className="header-logo">
            <span className="logo-icon">
              <i className="bi bi-cpu"></i>
            </span>
            <h3>AI Digital Twin</h3>
          </Link>

          {/* Navigation */}
          <nav className="header-navigation">
            {navLinks.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === "/"}
                className={({ isActive }) =>
                  `nav-link nav-item-custom ${isActive ? "active" : ""}`
                }
              >
                <i className={`bi ${item.icon}`}></i>
                <span>{item.label}</span>
              </NavLink>
            ))}
          </nav>

          {/* Search */}
          <form
            className="header-search"
            onSubmit={(e) => e.preventDefault()}
          >
            <i className="bi bi-search"></i>
            <input
              type="search"
              className="form-control"
              placeholder="Search..."
              aria-label="Search"
            />
          </form>

          {/* Authentication */}
          {!user ? (
            <div className="header-auth">
              <Link to="/login" className="btn login-btn">
                Login
              </Link>

              <Link to="/signup" className="btn signup-btn">
                Sign Up
              </Link>
            </div>
          ) : (
            <div className="header-user">

              {/* Avatar */}
              <div className="user-avatar">
                {user.full_name
                  ? user.full_name.charAt(0).toUpperCase()
                  : "U"}
              </div>

              {/* Name */}
              <span className="user-name">
                {user.full_name || "User"}
              </span>

              {/* Logout */}
              <button
                type="button"
                className="btn logout-btn"
                onClick={logout}
              >
                <i className="bi bi-box-arrow-right me-1"></i>
                Logout
              </button>

            </div>
          )}

        </div>
      </div>
    </header>
  );
};

export default Header;
