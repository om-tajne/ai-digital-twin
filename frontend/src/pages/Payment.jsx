import { useContext, useState } from "react";
import { NODE_API_URL } from "../config";
import { AuthContext } from "../context/AuthContext";
import { authFetch } from "../utils/authFetch";

const API_BASE_URL = `${NODE_API_URL}/api`;

const loadRazorpayScript = () =>
  new Promise((resolve) => {
    if (window.Razorpay) {
      resolve(true);
      return;
    }

    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";

    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);

    document.body.appendChild(script);
  });

function Payment() {
  const { user, updateUser } = useContext(AuthContext);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [messageType, setMessageType] = useState("info");

  const showMessage = (text, type = "info") => {
    setMessage(text);
    setMessageType(type);
  };

  const isPro = Boolean(user?.is_pro);

  const handlePayment = async () => {
    if (isPro) {
      showMessage("Your Pro membership is already active.", "success");
      return;
    }

    let keepLoadingForModal = false;

    try {
      setLoading(true);
      setMessage("");

      const activeUser =
        user ||
        (() => {
          try {
            return JSON.parse(localStorage.getItem("user") || "null");
          } catch {
            return null;
          }
        })();

      if (!activeUser) {
        showMessage("Please login first.", "warning");
        return;
      }

      const studentId =
        activeUser.student_id ||
        activeUser.studentId ||
        activeUser.id ||
        activeUser.user?.student_id;

      if (!studentId) {
        console.error("User data:", activeUser);
        showMessage(
          "Student ID not found. Please login again.",
          "warning"
        );
        return;
      }

      const razorpayLoaded = await loadRazorpayScript();

      if (!razorpayLoaded) {
        showMessage("Razorpay Checkout failed to load.", "danger");
        return;
      }

      const response = await authFetch(
        `${API_BASE_URL}/payment/create-order`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            student_id: studentId,
          }),
        }
      );

      const orderData = await response.json();

      if (!response.ok || !orderData.success) {
        throw new Error(
          orderData.message || "Failed to create payment order"
        );
      }

      if (orderData.mockMode) {
        const verifyResponse = await authFetch(
          `${API_BASE_URL}/payment/verify`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              razorpay_order_id: orderData.orderId,
              razorpay_payment_id: `pay_test_${Date.now()}`,
              razorpay_signature: "mock_signature_dev",
            }),
          }
        );

        const verifyData = await verifyResponse.json();
        if (verifyResponse.ok && verifyData.success) {
          if (typeof updateUser === "function") {
            updateUser({ is_pro: true });
          }
          showMessage(
            "Payment successful and Pro Plan activated! 🎉 (Test Mode)",
            "success"
          );
        } else {
          showMessage(
            verifyData.message || "Payment verification failed.",
            "danger"
          );
        }
        return;
      }

      const options = {
        key: orderData.keyId,
        amount: orderData.amount,
        currency: orderData.currency,
        name: "AI Digital Twin",
        description: "Pro Plan",
        order_id: orderData.orderId,

        handler: async function (paymentResponse) {
          try {
            const verifyResponse = await authFetch(
              `${API_BASE_URL}/payment/verify`,
              {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                },
                body: JSON.stringify(paymentResponse),
              }
            );

            const verifyData = await verifyResponse.json();

            if (verifyResponse.ok && verifyData.success) {
              if (typeof updateUser === "function") {
                updateUser({ is_pro: true });
              }
              showMessage(
                "Payment successful and verified! Pro Plan activated! 🎉",
                "success"
              );
            } else {
              showMessage(
                verifyData.message || "Payment verification failed.",
                "danger"
              );
            }
          } catch (error) {
            console.error("Verification error:", error);
            showMessage("Payment verification failed.", "danger");
          } finally {
            setLoading(false);
          }
        },

        modal: {
          ondismiss: function () {
            setLoading(false);
            showMessage("Payment window closed.", "warning");
          },
        },

        theme: {
          color: "#14B8A6",
        },
      };

      const razorpay = new window.Razorpay(options);

      razorpay.on("payment.failed", function (response) {
        console.error("Payment failed:", response.error);
        setLoading(false);
        showMessage(
          response.error?.description || "Payment failed.",
          "danger"
        );
      });

      keepLoadingForModal = true;
      razorpay.open();
    } catch (error) {
      console.error("Payment error:", error);
      showMessage(error.message || "Something went wrong.", "danger");
    } finally {
      if (!keepLoadingForModal) {
        setLoading(false);
      }
    }
  };

  return (
    <>
      <style>{`
        .payment-page {
          min-height: 85vh;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 50px 16px;
          background:
            radial-gradient(circle at top left, rgba(20,184,166,0.12), transparent 35%),
            radial-gradient(circle at bottom right, rgba(249,115,22,0.10), transparent 35%),
            #0F172A;
        }

        .payment-card {
          width: 100%;
          max-width: 520px;
          overflow: hidden;
          background: linear-gradient(145deg, #1E293B, #102A35);
          border: 1px solid rgba(94,234,212,0.22);
          border-radius: 22px;
          box-shadow: 0 20px 55px rgba(0,0,0,0.35);
          color: #F8FAFC;
          transition: transform 0.3s ease, box-shadow 0.3s ease;
        }

        .payment-card:hover {
          transform: translateY(-5px);
          box-shadow: 0 24px 60px rgba(20,184,166,0.12);
        }

        .payment-card-body {
          padding: 48px 38px;
          text-align: center;
        }

        .payment-icon {
          width: 76px;
          height: 76px;
          display: flex;
          align-items: center;
          justify-content: center;
          margin: 0 auto 22px;
          border-radius: 22px;
          background: rgba(20,184,166,0.13);
          border: 1px solid rgba(94,234,212,0.25);
          font-size: 36px;
        }

        .payment-title {
          color: #F8FAFC;
          font-size: 28px;
          font-weight: 750;
          margin-bottom: 12px;
        }

        .payment-description {
          color: #94A3B8;
          font-size: 15px;
          line-height: 1.7;
          margin-bottom: 28px;
        }

        .payment-price {
          color: #5EEAD4;
          font-size: 52px;
          font-weight: 800;
          margin: 20px 0 8px;
        }

        .payment-period {
          color: #94A3B8;
          font-size: 13px;
          margin-bottom: 28px;
        }

        .payment-divider {
          height: 1px;
          background: rgba(148,163,184,0.18);
          margin: 28px 0;
        }

        .payment-feature {
          display: flex;
          align-items: center;
          gap: 12px;
          text-align: left;
          color: #CBD5E1;
          font-size: 14px;
          margin: 15px 0;
        }

        .payment-feature span {
          color: #5EEAD4;
          font-size: 17px;
        }

        .payment-button {
          width: 100%;
          padding: 14px 24px;
          border: none;
          border-radius: 12px;
          background: linear-gradient(135deg, #14B8A6, #0D9488);
          color: #FFFFFF;
          font-size: 16px;
          font-weight: 700;
          transition: all 0.25s ease;
        }

        .payment-button:hover:not(:disabled) {
          background: linear-gradient(135deg, #F97316, #EA580C);
          transform: translateY(-2px);
          box-shadow: 0 8px 22px rgba(249,115,22,0.25);
        }

        .payment-button:disabled {
          opacity: 0.65;
          cursor: not-allowed;
        }

        .payment-secure {
          color: #94A3B8;
          font-size: 12px;
          margin-top: 18px;
        }

        .payment-message {
          margin-top: 22px;
          padding: 13px 15px;
          border-radius: 10px;
          font-size: 14px;
          text-align: left;
        }

        .payment-message.info {
          color: #5EEAD4;
          background: rgba(20,184,166,0.12);
          border: 1px solid rgba(20,184,166,0.25);
        }

        .payment-message.success {
          color: #5EEAD4;
          background: rgba(20,184,166,0.12);
          border: 1px solid rgba(20,184,166,0.3);
        }

        .payment-message.warning {
          color: #FDBA74;
          background: rgba(249,115,22,0.12);
          border: 1px solid rgba(249,115,22,0.3);
        }

        .payment-message.danger {
          color: #FCA5A5;
          background: rgba(239,68,68,0.12);
          border: 1px solid rgba(239,68,68,0.3);
        }

        @media (max-width: 576px) {
          .payment-card-body {
            padding: 35px 22px;
          }

          .payment-title {
            font-size: 24px;
          }

          .payment-price {
            font-size: 44px;
          }
        }

        @media (prefers-reduced-motion: reduce) {
          .payment-card,
          .payment-button {
            transition: none;
          }
        }
      `}</style>

      <div className="payment-page">
        <div className="payment-card">
          <div className="payment-card-body">
            <div className="payment-icon">🚀</div>

            <div className="d-flex justify-content-center align-items-center gap-2 mb-2 flex-wrap">
              <h2 className="payment-title mb-0">AI Digital Twin Pro</h2>
              {isPro && <span className="badge bg-success px-3 py-1">Active</span>}
            </div>

            <p className="payment-description">
              {isPro
                ? "Your Pro membership is active — unlimited quizzes, AI Viva examiner, and personalized revision enabled."
                : "Unlock premium features and take your personalized learning experience to the next level."}
            </p>

            <div className="payment-price">{isPro ? "Unlocked" : "₹499"}</div>
            <div className="payment-period">Pro Plan</div>

            <div className="payment-divider" />

            <div className="payment-feature">
              <span>✓</span>
              Personalized learning experience
            </div>

            <div className="payment-feature">
              <span>✓</span>
              AI-powered learning insights
            </div>

            <div className="payment-feature">
              <span>✓</span>
              Smart study recommendations
            </div>

            <div className="payment-feature">
              <span>✓</span>
              Track your learning progress
            </div>

            <div className="payment-divider" />

            <button
              className="payment-button"
              onClick={handlePayment}
              disabled={loading || isPro}
            >
              {isPro ? "Pro Plan Active" : loading ? "Processing..." : "Pay ₹499"}
            </button>

            <p className="payment-secure">
              🔒 Secure payment powered by Razorpay
            </p>

            {message && (
              <div className={`payment-message ${messageType}`}>
                {message}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

export default Payment;