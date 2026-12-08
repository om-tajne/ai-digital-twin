function Payment() {
  return (
    <div
      className="container py-5"
      style={{ minHeight: "80vh" }}
    >
      <div className="row justify-content-center">
        <div className="col-md-6">
          <div
            className="card shadow-lg border-0"
            style={{
              backgroundColor: "#0F172A",
              color: "white",
              borderRadius: "16px",
              border: "1px solid #1E293B",
            }}
          >
            <div className="card-body text-center p-5">
              <div className="d-flex justify-content-center align-items-center gap-2 mb-3">
                <h2 className="mb-0">🚀 AI Digital Twin Pro</h2>
                <span className="badge bg-secondary px-3 py-2">
                  Coming Soon
                </span>
              </div>

              <p className="text-light mb-4">
                The Pro Plan is currently a placeholder. Payments and paid tiers
                are not active yet — all available study tools can be used as
                normal.
              </p>

              <button
                type="button"
                className="btn btn-outline-light btn-lg px-5"
                disabled
              >
                Coming Soon
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default Payment;