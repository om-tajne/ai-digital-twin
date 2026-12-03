
import { useState } from "react";

const API_BASE_URL =
  import.meta.env.VITE_API_URL || "http://localhost:5000/api";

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
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [messageType, setMessageType] = useState("info");

  const showMessage = (text, type = "info") => {
    setMessage(text);
    setMessageType(type);
  };

  const handlePayment = async () => {
    try {
      setLoading(true);
      setMessage("");

      // Get logged-in student
      const storedUser = localStorage.getItem("user");

      if (!storedUser) {
        showMessage("Please login first.", "warning");
        return;
      }

      const user = JSON.parse(storedUser);

      const studentId =
        user.student_id ||
        user.studentId ||
        user.id ||
        user.user?.student_id;

      if (!studentId) {
        console.error("User data:", user);
        showMessage("Student ID not found. Please login again.", "warning");
        return;
      }

      // Load Razorpay Checkout
      const razorpayLoaded = await loadRazorpayScript();

      if (!razorpayLoaded) {
        showMessage("Razorpay Checkout failed to load.", "danger");
        return;
      }

      // Create order from Node backend
      const response = await fetch(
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

      // Razorpay Checkout options
      const options = {
        key: orderData.keyId,
        amount: orderData.amount,
        currency: orderData.currency,
        name: "AI Digital Twin",
        description: "Pro Plan",
        order_id: orderData.orderId,

        handler: async function (paymentResponse) {
          try {
            const verifyResponse = await fetch(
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
              showMessage(
                "Payment successful and verified! 🎉",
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
          }
        },

        modal: {
          ondismiss: function () {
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

        showMessage(
          response.error?.description || "Payment failed.",
          "danger"
        );
      });

      razorpay.open();
    } catch (error) {
      console.error("Payment error:", error);
      showMessage(error.message || "Something went wrong.", "danger");
    } finally {
      setLoading(false);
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

            <h2 className="payment-title">
              AI Digital Twin Pro
            </h2>

            <p className="payment-description">
              Unlock premium features and take your personalized
              learning experience to the next level.
            </p>

            <div className="payment-price">₹499</div>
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
              disabled={loading}
            >
              {loading ? "Processing..." : "Pay ₹499"}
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
