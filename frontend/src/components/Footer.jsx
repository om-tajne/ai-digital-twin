
import { Link } from "react-router-dom";

const Footer = () => {
  const links = [
    { to: "/", label: "Home" },
    { to: "/features", label: "Features" },
    { to: "/pricing", label: "Pricing" },
    { to: "/faqs", label: "FAQs" },
    { to: "/about", label: "About" },
  ];

  return (
    <>
      <style>
        {`
          .app-footer {
            margin-top: 2rem;
            padding: 2.5rem 0 1.25rem;
            color: #E2E8F0;
            background: linear-gradient(
              135deg,
              #0F172A 0%,
              #102A35 100%
            );
            border-top: 1px solid rgba(94, 234, 212, 0.18);
          }

          .app-footer .footer-nav {
            display: flex;
            flex-wrap: wrap;
            justify-content: center;
            gap: 0.35rem 0.75rem;
            padding-bottom: 1.25rem;
            margin-bottom: 1rem;
            border-bottom: 1px solid #334155;
          }

          .app-footer .footer-link {
            display: inline-flex;
            padding: 0.5rem 0.75rem;
            border-radius: 8px;
            color: #CBD5E1 !important;
            font-size: 14px;
            font-weight: 500;
            text-decoration: none;
            transition: all 0.2s ease;
          }

          .app-footer .footer-link:hover {
            color: #5EEAD4 !important;
            background: rgba(20, 184, 166, 0.10);
          }

          .app-footer .footer-link:focus-visible {
            outline: 2px solid #F97316;
            outline-offset: 3px;
          }

          @media (max-width: 576px) {
            .app-footer {
              padding-top: 2rem;
            }

            .app-footer .footer-nav {
              gap: 0.25rem;
            }

            .app-footer .footer-link {
              padding: 0.45rem 0.6rem;
              font-size: 13px;
            }
          }

          @media (prefers-reduced-motion: reduce) {
            .app-footer .footer-link {
              transition: none;
            }
          }
        `}
      </style>

      <footer className="app-footer">
        <div className="container">
          <ul className="nav footer-nav">
            {links.map(({ to, label }) => (
              <li className="nav-item" key={to}>
                <Link to={to} className="nav-link footer-link">
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </footer>
    </>
  );
};

export default Footer;
