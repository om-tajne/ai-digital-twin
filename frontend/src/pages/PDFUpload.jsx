import { useCallback, useState, useEffect, useContext } from "react";
import { Link } from "react-router-dom";
import { AuthContext } from "../context/AuthContext";
import { FASTAPI_URL } from "../config";
import { authFetch, pollPdfTaskStatus } from "../utils/authFetch";

const PDFUpload = () => {
  const { user } = useContext(AuthContext);

  const [file, setFile] = useState(null);
  const [subject, setSubject] = useState("");
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [existingDocuments, setExistingDocuments] = useState([]);
  const [duplicateDoc, setDuplicateDoc] = useState(null);

  // ==========================================================
  // FETCH EXISTING DOCUMENTS (TO DETECT DUPLICATES BY FILENAME)
  // ==========================================================

  const fetchExistingDocuments = useCallback(async (studentId) => {
    if (!studentId) return;

    try {
      const response = await authFetch(
        `${FASTAPI_URL}/api/v1/documents/${studentId}`
      );
      if (response.ok) {
        const data = await response.json();
        const docs = Array.isArray(data.documents) ? data.documents : [];
        setExistingDocuments(docs);
      }
    } catch (err) {
      console.warn("Could not fetch existing documents:", err);
    }
  }, []);

  useEffect(() => {
    const storedUser = (() => {
      try {
        return JSON.parse(localStorage.getItem("user") || "{}");
      } catch {
        return {};
      }
    })();

    const studentId =
      user?.student_id ||
      user?.id ||
      storedUser.student_id ||
      storedUser.id;

    if (!studentId) return;
    let cancelled = false;
    (async () => {
      try {
        const response = await authFetch(
          `${FASTAPI_URL}/api/v1/documents/${studentId}`
        );
        if (response.ok && !cancelled) {
          const data = await response.json();
          const docs = Array.isArray(data.documents) ? data.documents : [];
          setExistingDocuments(docs);
        }
      } catch (err) {
        console.warn("Could not fetch existing documents:", err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  // ==========================================================
  // CLEAR SELECTED FILE
  // ==========================================================

  const clearFile = () => {
    setFile(null);
    setDuplicateDoc(null);
    setError("");
    const input = document.getElementById("pdfInput");
    if (input) input.value = "";
  };

  // ==========================================================
  // HANDLE FILE SELECTION & DUPLICATE DETECTION
  // ==========================================================

  const handleFile = (selectedFile) => {
    setMessage("");
    setError("");
    setDuplicateDoc(null);

    if (!selectedFile) {
      setFile(null);
      return;
    }

    if (
      selectedFile.type !== "application/pdf" &&
      !selectedFile.name.toLowerCase().endsWith(".pdf")
    ) {
      setError("Only PDF files are supported.");
      setFile(null);
      return;
    }

    setFile(selectedFile);

    const match = existingDocuments.find(
      (doc) =>
        (doc.filename || "").trim().toLowerCase() ===
        selectedFile.name.trim().toLowerCase()
    );

    if (match) {
      setDuplicateDoc(match);
    }
  };

  // HANDLE DROP
  const handleDrop = (e) => {
    e.preventDefault();
    setDragging(false);

    if (uploading) return;

    const droppedFile = e.dataTransfer.files[0];
    handleFile(droppedFile);
  };

  // HANDLE UPLOAD
  const handleUpload = async () => {
    setError("");
    setMessage("");

    if (!subject.trim()) {
      setError("Please enter the subject name.");
      return;
    }

    if (!file) {
      setError("Please select a PDF first.");
      return;
    }

    if (duplicateDoc) {
      setError(
        `This file "${file.name}" has already been uploaded for subject "${
          duplicateDoc.subject || "General"
        }".`
      );
      return;
    }

    setUploading(true);

    try {
      const storedUser = (() => {
        try {
          return JSON.parse(localStorage.getItem("user") || "{}");
        } catch {
          return {};
        }
      })();

      const studentId =
        user?.student_id ||
        user?.id ||
        storedUser.student_id ||
        storedUser.studentId ||
        storedUser.id ||
        storedUser.user?.student_id;

      if (!studentId) {
        throw new Error("Student ID not found. Please log in again.");
      }

      const formData = new FormData();
      formData.append("file", file);
      formData.append("subject", subject.trim());
      formData.append("student_id", studentId);

      const response = await authFetch(`${FASTAPI_URL}/api/v1/upload-pdf`, {
        method: "POST",
        body: formData,
      });

      const data = await response.json();

      if (!response.ok) {
        if (response.status === 409) {
          setDuplicateDoc({ filename: file.name, subject: subject.trim() });
        }
        throw new Error(data.detail || "PDF upload failed.");
      }

      const uploadedName = data.filename || file.name;

      if (data.status === "queued" && data.task_id) {
        setMessage(
          `PDF "${uploadedName}" queued for AI extraction & embedding...`
        );
        const finalStatus = await pollPdfTaskStatus(
          `${FASTAPI_URL}/api/v1`,
          data.task_id,
          {
            onStatus: (st) => {
              if (st.status === "processing") {
                setMessage(
                  `Processing "${uploadedName}" — indexing knowledge chunks...`
                );
              }
            },
          }
        );
        const chunkCount =
          finalStatus?.chunks_created ?? data.chunks_created ?? 0;
        const chunkMsg = chunkCount
          ? ` (${chunkCount} AI knowledge chunks indexed)`
          : "";
        setMessage(
          `PDF "${uploadedName}" processed and saved successfully!${chunkMsg}`
        );
      } else {
        const chunkMsg = data.chunks_created
          ? ` (${data.chunks_created} AI knowledge chunks indexed)`
          : "";
        setMessage(
          `PDF "${uploadedName}" processed and saved successfully!${chunkMsg}`
        );
      }

      fetchExistingDocuments(studentId);

      clearFile();
      setSubject("");
    } catch (err) {
      setError(err.message || "Something went wrong while uploading.");
    } finally {
      setUploading(false);
    }
  };

  return (
    <>
      <style>{`
        .pdf-upload-page {
          min-height: 85vh;
          padding: 50px 16px;
          display: flex;
          align-items: center;
          justify-content: center;
          background:
            radial-gradient(circle at top left, rgba(20,184,166,0.10), transparent 35%),
            radial-gradient(circle at bottom right, rgba(249,115,22,0.08), transparent 35%),
            #0F172A;
        }

        .pdf-upload-card {
          width: 100%;
          max-width: 650px;
          background: linear-gradient(145deg, #1E293B, #102A35);
          border: 1px solid rgba(94,234,212,0.2);
          border-radius: 20px;
          color: #F8FAFC;
          box-shadow: 0 18px 50px rgba(0,0,0,0.3);
          overflow: hidden;
        }

        .pdf-upload-body {
          padding: 38px;
        }

        .pdf-upload-title {
          color: #F8FAFC;
          font-size: 28px;
          font-weight: 750;
        }

        .pdf-upload-subtitle {
          color: #94A3B8;
          font-size: 14px;
          line-height: 1.7;
        }

        .pdf-upload-label {
          color: #E2E8F0;
          font-weight: 600;
          margin-bottom: 9px;
        }

        .pdf-upload-input {
          width: 100%;
          background: #0F172A;
          border: 1px solid #334155;
          color: #F8FAFC;
          border-radius: 10px;
          padding: 12px 14px;
          outline: none;
          transition: all 0.25s ease;
        }

        .pdf-upload-input::placeholder {
          color: #64748B;
        }

        .pdf-upload-input:focus {
          border-color: #14B8A6;
          box-shadow: 0 0 0 3px rgba(20,184,166,0.13);
        }

        .pdf-upload-input:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }

        .pdf-upload-hint {
          display: block;
          color: #94A3B8;
          font-size: 12px;
          margin-top: 8px;
        }

        .pdf-drop-area {
          border: 2px dashed #475569;
          border-radius: 15px;
          padding: 42px 20px;
          text-align: center;
          background: rgba(15,23,42,0.45);
          cursor: pointer;
          transition: all 0.3s ease;
        }

        .pdf-drop-area:hover {
          border-color: #14B8A6;
          background: rgba(20,184,166,0.07);
        }

        .pdf-drop-area.dragging {
          border-color: #F97316;
          background: rgba(249,115,22,0.10);
          transform: scale(1.01);
        }

        .pdf-drop-area.disabled {
          cursor: not-allowed;
          opacity: 0.6;
        }

        .pdf-upload-icon {
          font-size: 42px;
          margin-bottom: 12px;
        }

        .pdf-drop-title {
          color: #F8FAFC;
          font-size: 17px;
          font-weight: 650;
          margin-bottom: 8px;
        }

        .pdf-drop-text {
          color: #94A3B8;
          font-size: 13px;
          margin: 0;
        }

        .pdf-selected-file {
          background: rgba(20,184,166,0.10);
          border: 1px solid rgba(20,184,166,0.3);
          border-radius: 12px;
          padding: 15px;
          margin-top: 20px;
          color: #CBD5E1;
          overflow-wrap: anywhere;
        }

        .pdf-selected-file strong {
          color: #5EEAD4;
        }

        .pdf-duplicate-box {
          background: rgba(245,158,11,0.12);
          border: 1px solid rgba(245,158,11,0.35);
          border-left: 4px solid #F59E0B;
          border-radius: 12px;
          padding: 15px;
          margin-top: 20px;
          color: #FDE68A;
          overflow-wrap: anywhere;
        }

        .pdf-processing-box {
          background: rgba(56,189,248,0.10);
          border: 1px solid rgba(56,189,248,0.3);
          border-radius: 12px;
          padding: 14px 15px;
          margin-top: 18px;
          color: #BAE6FD;
        }

        .pdf-file-meta {
          color: #94A3B8;
          font-size: 12px;
          margin-top: 6px;
        }

        .pdf-message {
          padding: 13px 15px;
          border-radius: 10px;
          margin-top: 18px;
          font-size: 14px;
          overflow-wrap: anywhere;
        }

        .pdf-error {
          color: #FCA5A5;
          background: rgba(239,68,68,0.12);
          border: 1px solid rgba(239,68,68,0.3);
        }

        .pdf-success {
          color: #5EEAD4;
          background: rgba(20,184,166,0.12);
          border: 1px solid rgba(20,184,166,0.3);
        }

        .pdf-upload-button {
          width: 100%;
          border: none;
          border-radius: 11px;
          padding: 14px 20px;
          margin-top: 22px;
          background: linear-gradient(135deg, #14B8A6, #0D9488);
          color: #FFFFFF;
          font-size: 15px;
          font-weight: 700;
          text-decoration: none;
          transition: all 0.25s ease;
        }

        .pdf-upload-button:hover:not(:disabled) {
          background: linear-gradient(135deg, #F97316, #EA580C);
          color: #FFFFFF;
          transform: translateY(-2px);
          box-shadow: 0 8px 22px rgba(249,115,22,0.22);
        }

        .pdf-upload-button:disabled {
          opacity: 0.55;
          cursor: not-allowed;
        }

        @media (max-width: 576px) {
          .pdf-upload-page {
            padding: 30px 12px;
          }

          .pdf-upload-body {
            padding: 25px 18px;
          }

          .pdf-upload-title {
            font-size: 24px;
          }

          .pdf-drop-area {
            padding: 32px 14px;
          }
        }

        @media (prefers-reduced-motion: reduce) {
          .pdf-drop-area,
          .pdf-upload-input,
          .pdf-upload-button {
            transition: none;
          }
        }
      `}</style>

      <div className="pdf-upload-page">
        <div className="pdf-upload-card">
          <div className="pdf-upload-body">
            <div className="text-center mb-4">
              <div className="pdf-upload-icon">📚</div>

              <h2 className="pdf-upload-title mb-2">Upload Study Notes</h2>

              <p className="pdf-upload-subtitle mb-0">
                Enter the subject name and upload your study material to start
                learning.
              </p>
            </div>

            {/* SUBJECT INPUT */}
            <div className="mb-4">
              <label
                htmlFor="subjectInput"
                className="form-label pdf-upload-label"
              >
                Subject Name
              </label>

              <input
                id="subjectInput"
                type="text"
                className="pdf-upload-input"
                placeholder="e.g. Operating Systems"
                value={subject}
                onChange={(e) => {
                  setSubject(e.target.value);
                  setError("");
                  setMessage("");
                }}
                disabled={uploading}
              />

              <small className="pdf-upload-hint">
                Enter the subject related to these notes.
              </small>
            </div>

            {/* PDF DROP AREA */}
            <div
              className={`pdf-drop-area ${dragging ? "dragging" : ""} ${
                uploading ? "disabled" : ""
              }`}
              onDragOver={(e) => {
                e.preventDefault();
                if (!uploading) setDragging(true);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget)) {
                  setDragging(false);
                }
              }}
              onDrop={handleDrop}
              onClick={() => {
                if (!uploading) {
                  document.getElementById("pdfInput")?.click();
                }
              }}
              role="button"
              tabIndex={uploading ? -1 : 0}
              onKeyDown={(e) => {
                if (!uploading && (e.key === "Enter" || e.key === " ")) {
                  e.preventDefault();
                  document.getElementById("pdfInput")?.click();
                }
              }}
            >
              <input
                id="pdfInput"
                type="file"
                accept=".pdf,application/pdf"
                hidden
                onChange={(e) => handleFile(e.target.files?.[0])}
                disabled={uploading}
              />

              <div className="pdf-upload-icon">{dragging ? "⬇️" : "📄"}</div>

              <h5 className="pdf-drop-title">
                {dragging
                  ? "Drop your PDF here"
                  : "Drag & Drop your PDF here"}
              </h5>

              <p className="pdf-drop-text">or click to browse your files</p>
            </div>

            {/* CASE 1: REGULAR SELECTED FILE (NOT DUPLICATE) */}
            {file && !duplicateDoc && (
              <div className="pdf-selected-file">
                <div className="d-flex justify-content-between align-items-start gap-2">
                  <div>
                    <strong>📎 Selected file:</strong>
                    <div>{file.name}</div>

                    <div className="pdf-file-meta">
                      Size: {(file.size / 1024).toFixed(2)} KB
                    </div>

                    <div className="pdf-file-meta">
                      Subject: {subject || "Not entered"}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn-close btn-close-white btn-sm"
                    aria-label="Remove file"
                    onClick={clearFile}
                    disabled={uploading}
                  />
                </div>
              </div>
            )}

            {/* CASE 2: DUPLICATE FILE DETECTED */}
            {file && duplicateDoc && (
              <div className="pdf-duplicate-box">
                <div className="d-flex align-items-start gap-2">
                  <span className="fs-5" style={{ lineHeight: 1 }}>
                    ⚠️
                  </span>
                  <div className="flex-grow-1">
                    <div className="fw-bold text-warning">
                      PDF Already Uploaded
                    </div>
                    <div className="small mt-1 text-light">
                      <strong>{file.name}</strong> (
                      {(file.size / 1024).toFixed(2)} KB) is already in your
                      Library
                      {duplicateDoc.subject ? (
                        <>
                          {" "}
                          under subject{" "}
                          <strong>&quot;{duplicateDoc.subject}&quot;</strong>
                        </>
                      ) : (
                        ""
                      )}
                      .
                    </div>
                    <div className="mt-2 d-flex flex-wrap gap-2">
                      <Link
                        to="/library"
                        className="btn btn-sm btn-warning fw-semibold text-dark"
                      >
                        Open in Library
                      </Link>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-warning fw-semibold"
                        onClick={clearFile}
                      >
                        Choose Another File
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* PROCESSING STATUS BANNER */}
            {uploading && (
              <div className="pdf-processing-box d-flex align-items-center">
                <div
                  className="spinner-border spinner-border-sm text-info me-3 flex-shrink-0"
                  role="status"
                  aria-hidden="true"
                />
                <div>
                  <div className="fw-semibold">Processing PDF...</div>
                  <small className="text-secondary">
                    Extracting text, chunking content, and indexing AI knowledge
                    embeddings.
                  </small>
                </div>
              </div>
            )}

            {/* ERROR */}
            {error && !duplicateDoc && (
              <div className="pdf-message pdf-error" role="alert">
                {error}
              </div>
            )}

            {/* SUCCESS */}
            {message && (
              <div
                className="pdf-message pdf-success d-flex flex-column gap-2"
                role="status"
              >
                <div className="d-flex align-items-center">
                  <span className="fs-5 me-2">✅</span>
                  <div>{message}</div>
                </div>
                <div className="d-flex flex-wrap gap-2 mt-1">
                  <Link
                    to="/library"
                    className="btn btn-sm btn-success fw-semibold"
                  >
                    View in Library
                  </Link>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-light"
                    onClick={() => {
                      setMessage("");
                      clearFile();
                      setSubject("");
                    }}
                  >
                    Upload Another
                  </button>
                </div>
              </div>
            )}

            {/* ACTION BUTTON */}
            {duplicateDoc ? (
              <Link
                to="/library"
                className="pdf-upload-button d-inline-flex justify-content-center align-items-center gap-2"
              >
                View &quot;{file?.name}&quot; in Library
              </Link>
            ) : (
              <button
                className="pdf-upload-button"
                onClick={handleUpload}
                disabled={!file || !subject.trim() || uploading}
              >
                {uploading ? (
                  <>
                    <span
                      className="spinner-border spinner-border-sm me-2"
                      role="status"
                      aria-hidden="true"
                    />
                    Processing PDF...
                  </>
                ) : (
                  "⬆ Upload PDF"
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </>
  );
};

export default PDFUpload;