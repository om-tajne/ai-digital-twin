
import React, {
  useContext,
  useEffect,
  useState,
} from "react";

import { AuthContext } from "../context/AuthContext";

const API_URL = "http://localhost:8000";

export default function TopStruggles() {
  const { user } = useContext(AuthContext);

  const [struggles, setStruggles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const studentId = user?.student_id || user?.id;

  useEffect(() => {
    let cancelled = false;

    const fetchTopStruggles = async () => {
      if (!studentId) {
        setLoading(false);
        return;
      }

      setLoading(true);
      setError("");

      try {
        const response = await fetch(
          `${API_URL}/api/v1/struggles/${studentId}`
        );

        if (!response.ok) {
          throw new Error(
            `Struggle API failed: ${response.status}`
          );
        }

        const data = await response.json();

        const records = Array.isArray(data)
          ? data
          : Array.isArray(data?.top_struggles)
          ? data.top_struggles
          : Array.isArray(data?.struggles)
          ? data.struggles
          : Array.isArray(data?.data)
          ? data.data
          : Array.isArray(data?.results)
          ? data.results
          : [];

        if (!cancelled) {
          setStruggles(records.slice(0, 5));
        }
      } catch (err) {
        if (!cancelled) {
          setError("Unable to load top struggles.");
          setStruggles([]);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    fetchTopStruggles();

    return () => {
      cancelled = true;
    };
  }, [studentId]);

  return (
    <>
      <div className="top-struggles">
        <h3>Top Struggles</h3>

        {loading ? (
          <p className="struggle-status">Loading...</p>
        ) : error ? (
          <p className="struggle-status struggle-error">
            {error}
          </p>
        ) : struggles.length === 0 ? (
          <p className="struggle-status">
            No struggle data available.
          </p>
        ) : (
          <div className="struggle-list">
            {struggles.map((item, index) => {
              const mastery =
                Number(item.mastery_percentage) || 0;

              const score =
                Number(item.struggle_score) || 0;

              return (
                <div
                  className="struggle-item"
                  key={item.topic || index}
                >
                  <div className="struggle-rank">
                    {index + 1}
                  </div>

                  <div className="struggle-info">
                    <div className="struggle-topic">
                      {item.topic || "Unknown Topic"}
                    </div>

                    <div className="struggle-subject">
                      {item.subject || "General"}
                    </div>
                  </div>

                  <div className="struggle-values">
                    <div className="struggle-score">
                      {score.toFixed(2)}
                    </div>

                    <div className="struggle-mastery">
                      {mastery.toFixed(1)}%
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <style>{`
        /* Main Container */
        .top-struggles {
          background: linear-gradient(145deg, #0F172A, #102A35);
          border: 1px solid rgba(94, 234, 212, 0.2);
          border-radius: 16px;
          padding: 20px;
          color: #F8FAFC;
          box-shadow: 0 4px 15px rgba(0, 0, 0, 0.25);
          transition: all 0.3s ease;
        }

        /* Heading */
        .top-struggles h3 {
          margin: 0 0 18px;
          font-size: 18px;
          font-weight: 700;
          color: #F8FAFC;
        }

        /* Loading and Empty Text */
        .struggle-status {
          color: #94A3B8;
          font-size: 14px;
          margin: 0;
        }

        .struggle-error {
          color: #F97316;
        }

        /* Struggle List */
        .struggle-list {
          display: flex;
          flex-direction: column;
          gap: 10px;
        }

        /* Individual Struggle Card */
        .struggle-item {
          display: flex;
          align-items: center;
          gap: 12px;
          padding: 12px;
          border-radius: 12px;
          background: linear-gradient(145deg, #1E293B, #102A35);
          border: 1px solid rgba(94, 234, 212, 0.15);
          transition: all 0.3s ease;
        }

        /* Orange Hover */
        .struggle-item:hover {
          background: linear-gradient(145deg, #F97316, #EA580C);
          border-color: #FB923C;
          transform: translateY(-3px);
          box-shadow: 0 6px 18px rgba(249, 115, 22, 0.2);
        }

        /* Rank */
        .struggle-rank {
          width: 30px;
          height: 30px;
          display: flex;
          align-items: center;
          justify-content: center;
          border-radius: 50%;
          background: rgba(20, 184, 166, 0.15);
          border: 1px solid #14B8A6;
          color: #5EEAD4;
          font-weight: 700;
          font-size: 12px;
          flex-shrink: 0;
          transition: all 0.3s ease;
        }

        /* Topic Information */
        .struggle-info {
          flex: 1;
          min-width: 0;
        }

        .struggle-topic {
          font-size: 14px;
          font-weight: 600;
          color: #F8FAFC;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        .struggle-subject {
          margin-top: 3px;
          color: #94A3B8;
          font-size: 11px;
          transition: color 0.3s ease;
        }

        /* Score and Mastery */
        .struggle-values {
          text-align: right;
          flex-shrink: 0;
        }

        .struggle-score {
          color: #F97316;
          font-family: monospace;
          font-size: 14px;
          font-weight: 700;
          transition: color 0.3s ease;
        }

        .struggle-mastery {
          color: #5EEAD4;
          font-family: monospace;
          font-size: 11px;
          margin-top: 2px;
          transition: color 0.3s ease;
        }

        /* Hover Text Colors */
        .struggle-item:hover .struggle-topic,
        .struggle-item:hover .struggle-subject,
        .struggle-item:hover .struggle-score,
        .struggle-item:hover .struggle-mastery {
          color: #FFFFFF;
        }

        .struggle-item:hover .struggle-rank {
          background: rgba(255, 255, 255, 0.2);
          border-color: #FFFFFF;
          color: #FFFFFF;
        }

        /* Responsive */
        @media (max-width: 576px) {
          .top-struggles {
            padding: 16px;
          }

          .top-struggles h3 {
            font-size: 16px;
          }

          .struggle-item {
            padding: 10px;
            gap: 9px;
          }

          .struggle-topic {
            font-size: 13px;
          }
        }

        /* Reduced Motion */
        @media (prefers-reduced-motion: reduce) {
          .top-struggles,
          .struggle-item,
          .struggle-rank,
          .struggle-subject,
          .struggle-score,
          .struggle-mastery {
            transition: none;
          }
        }
      `}</style>
    </>
  );
}
