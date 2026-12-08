import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { AuthContext } from "../context/AuthContext";
import SubjectSelector from "../components/SubjectSelector";
import { FASTAPI_URL } from "../config";
import { authFetch, pollPdfTaskStatus } from "../utils/authFetch";
import {
  fetchStudentSubjects,
  mergeSubjectLists,
  normalizeSubjectLabel,
  resolveCanonicalSubjectName,
  saveStudentSubject,
} from "../utils/subjectStore";

let uploadItemCounter = 0;
function nextUploadItemId() {
  uploadItemCounter += 1;
  return `pdf-item-${uploadItemCounter}-${Date.now()}`;
}

const PDFUpload = () => {
  const { user } = useContext(AuthContext);

  const [selectedItems, setSelectedItems] = useState([]);
  const [subject, setSubject] = useState("");
  const [subjects, setSubjects] = useState([]);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progressText, setProgressText] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [existingDocuments, setExistingDocuments] = useState([]);

  const fileInputRef = useRef(null);

  const getStudentId = useCallback(() => {
    try {
      const stored = JSON.parse(localStorage.getItem("user") || "{}");
      return user?.student_id || user?.id || stored.student_id || stored.id || "";
    } catch {
      return user?.student_id || user?.id || "";
    }
  }, [user]);

  const refreshDocumentsAndSubjects = useCallback(async (studentId) => {
    if (!studentId) return;
    let docs = [];
    try {
      const response = await authFetch(`${FASTAPI_URL}/api/v1/documents/${studentId}`);
      if (response.ok) {
        const data = await response.json();
        docs = Array.isArray(data.documents) ? data.documents : [];
        setExistingDocuments(docs);
      }
    } catch (err) {
      console.warn("Could not fetch existing documents:", err);
    }

    const mergedSubjects = await fetchStudentSubjects(studentId, docs);
    setSubjects(mergedSubjects);
  }, []);

  useEffect(() => {
    const studentId = getStudentId();
    if (!studentId) return;
    let cancelled = false;
    (async () => {
      let docs = [];
      try {
        const response = await authFetch(`${FASTAPI_URL}/api/v1/documents/${studentId}`);
        if (response.ok && !cancelled) {
          const data = await response.json();
          docs = Array.isArray(data.documents) ? data.documents : [];
          setExistingDocuments(docs);
        }
      } catch (err) {
        console.warn("Could not fetch existing documents:", err);
      }
      if (!cancelled) {
        const mergedSubjects = await fetchStudentSubjects(studentId, docs);
        if (!cancelled) {
          setSubjects(mergedSubjects);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [getStudentId]);

  const handleAddSubject = async (rawName) => {
    const studentId = getStudentId();
    const { subject: canonical, subjects: nextSubjects } = await saveStudentSubject(
      studentId,
      rawName,
      subjects
    );
    setSubjects(mergeSubjectLists(subjects, nextSubjects));
    return canonical;
  };

  const findDuplicateInLibrary = useCallback(
    (fileName) => {
      const target = String(fileName || "").trim().toLowerCase();
      return (
        existingDocuments.find(
          (doc) => String(doc.filename || "").trim().toLowerCase() === target
        ) || null
      );
    },
    [existingDocuments]
  );

  const clearAllFiles = () => {
    setSelectedItems([]);
    setError("");
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const removeFileItem = (id) => {
    setSelectedItems((prev) => prev.filter((item) => item.id !== id));
    setError("");
  };

  const handleFiles = (fileList) => {
    setMessage("");
    setError("");

    const incoming = Array.from(fileList || []);
    if (!incoming.length) return;

    const rejected = [];
    const accepted = [];

    for (const selectedFile of incoming) {
      const isPdf =
        selectedFile.type === "application/pdf" ||
        selectedFile.name.toLowerCase().endsWith(".pdf");

      if (!isPdf) {
        rejected.push(selectedFile.name);
        continue;
      }

      const duplicateDoc = findDuplicateInLibrary(selectedFile.name);
      accepted.push({
        id: nextUploadItemId(),
        file: selectedFile,
        status: duplicateDoc ? "duplicate" : "pending",
        detail: duplicateDoc
          ? `Already in Library under "${duplicateDoc.subject || "General"}"`
          : "",
        chunksCreated: 0,
        duplicateDoc,
      });
    }

    if (rejected.length) {
      setError(
        `Only PDF files are supported. Skipped: ${rejected.join(", ")}`
      );
    }

    if (accepted.length) {
      setSelectedItems((prev) => {
        const base = prev.filter((it) => it.status !== "completed");
        const existingKeys = new Set(
          base.map((it) => `${it.file.name.toLowerCase()}::${it.file.size}`)
        );
        const deduped = accepted.filter((it) => {
          const key = `${it.file.name.toLowerCase()}::${it.file.size}`;
          if (existingKeys.has(key)) return false;
          existingKeys.add(key);
          return true;
        });
        return [...base, ...deduped];
      });
    }

    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setDragging(false);
    if (uploading) return;
    handleFiles(e.dataTransfer?.files);
  };

  const uploadableItems = useMemo(
    () =>
      selectedItems.filter(
        (item) =>
          item.status === "pending" || item.status === "error"
      ),
    [selectedItems]
  );

  const duplicateItems = useMemo(
    () => selectedItems.filter((item) => item.status === "duplicate"),
    [selectedItems]
  );

  const updateItemState = (itemId, patch) => {
    setSelectedItems((prev) =>
      prev.map((item) => (item.id === itemId ? { ...item, ...patch } : item))
    );
  };

  const handleUpload = async () => {
    setError("");
    setMessage("");

    const cleanSubjectInput = normalizeSubjectLabel(subject);
    if (!cleanSubjectInput) {
      setError("Please select or enter a subject name.");
      return;
    }

    if (!uploadableItems.length) {
      if (duplicateItems.length) {
        setError(
          "All selected PDFs are already in your Library. Remove duplicates or choose new PDFs."
        );
      } else {
        setError("Please select at least one PDF file.");
      }
      return;
    }

    const studentId = getStudentId();
    if (!studentId) {
      setError("Student ID not found. Please log in again.");
      return;
    }

    setUploading(true);
    setProgressText(`Saving subject "${cleanSubjectInput}"...`);

    const canonicalSubject =
      (await handleAddSubject(cleanSubjectInput)) ||
      resolveCanonicalSubjectName(cleanSubjectInput, subjects);
    setSubject(canonicalSubject);

    let successCount = 0;
    const failedNames = [];
    const totalCount = uploadableItems.length;
    let finishedCount = 0;

    setProgressText(
      totalCount === 1
        ? `Uploading "${uploadableItems[0].file.name}" for ${canonicalSubject}...`
        : `Uploading & indexing ${totalCount} PDFs in parallel for ${canonicalSubject}...`
    );

    await Promise.all(
      uploadableItems.map(async (item) => {
        updateItemState(item.id, {
          status: "uploading",
          detail: "Uploading PDF...",
        });

        try {
          const formData = new FormData();
          formData.append("file", item.file);
          formData.append("subject", canonicalSubject);
          formData.append("student_id", studentId);

          const response = await authFetch(`${FASTAPI_URL}/api/v1/upload-pdf`, {
            method: "POST",
            body: formData,
          });

          const data = await response.json().catch(() => ({}));

          if (!response.ok) {
            if (response.status === 409) {
              updateItemState(item.id, {
                status: "duplicate",
                duplicateDoc: { filename: item.file.name, subject: canonicalSubject },
                detail: data.detail || "Already uploaded in your Library.",
              });
            } else {
              updateItemState(item.id, {
                status: "error",
                detail: data.detail || "PDF upload failed.",
              });
            }
            failedNames.push(item.file.name);
            return;
          }

          if (data.status === "queued" && data.task_id) {
            updateItemState(item.id, {
              status: "processing",
              detail: "Processing PDF...",
            });

            const finalStatus = await pollPdfTaskStatus(
              `${FASTAPI_URL}/api/v1`,
              data.task_id,
              {
                onStatus: (st) => {
                  if (st.status === "processing") {
                    updateItemState(item.id, {
                      status: "processing",
                      detail: "Processing study notes...",
                    });
                  }
                },
              }
            );

            const chunkCount = finalStatus?.chunks_created ?? data.chunks_created ?? 0;
            successCount += 1;
            updateItemState(item.id, {
              status: "completed",
              chunksCreated: chunkCount,
              detail: "Ready · Processed and saved",
            });
          } else {
            const chunkCount = data.chunks_created ?? 0;
            successCount += 1;
            updateItemState(item.id, {
              status: "completed",
              chunksCreated: chunkCount,
              detail: "Ready · Processed and saved",
            });
          }
        } catch (err) {
          updateItemState(item.id, {
            status: "error",
            detail: err.message || "Something went wrong while uploading.",
          });
          failedNames.push(item.file.name);
        } finally {
          finishedCount += 1;
          if (totalCount > 1 && finishedCount < totalCount) {
            setProgressText(
              `Ready ${finishedCount}/${totalCount} PDFs for ${canonicalSubject} (remaining files processing in parallel)...`
            );
          }
        }
      })
    );

    await refreshDocumentsAndSubjects(studentId);
    setProgressText("");
    setUploading(false);

    if (successCount > 0) {
      setMessage(
        `${successCount} PDF${successCount === 1 ? "" : "s"} uploaded under "${canonicalSubject}"!`
      );
    }

    if (failedNames.length > 0) {
      setError(
        `Some files could not be uploaded: ${failedNames.join(", ")}. Review the list above.`
      );
    }
  };

  const completedCount = selectedItems.filter(
    (item) => item.status === "completed"
  ).length;

  return (
    <div className="container py-5">
      <div className="row justify-content-center">
        <div className="col-md-9 col-lg-7">
          <div className="card shadow-sm border-0">
            <div className="card-body p-4">
              <h2 className="text-center mb-2">Upload Study Notes</h2>
              <p className="text-center text-muted mb-4">
                Choose a subject (or add a new one) and upload one or multiple PDFs at once.
              </p>

              {/* SUBJECT DROPDOWN + ADD NEW */}
              <div className="mb-4">
                <label htmlFor="subjectInput" className="form-label fw-semibold">
                  Subject Name
                </label>
                <SubjectSelector
                  inputId="subjectInput"
                  value={subject}
                  onChange={(val) => {
                    setSubject(val);
                    setError("");
                    setMessage("");
                  }}
                  subjects={subjects}
                  onAddSubject={handleAddSubject}
                  disabled={uploading}
                  variant="light"
                  placeholder="Select from dropdown or type a new subject (e.g. Operating Systems)"
                />
                <small className="text-muted">
                  Pick an existing subject from the dropdown or type a new name to save it for next time.
                </small>
              </div>

              {/* MULTI-PDF DROP AREA */}
              <div
                className="border rounded p-5 text-center"
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!uploading) setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={handleDrop}
                style={{
                  cursor: uploading ? "not-allowed" : "pointer",
                  backgroundColor: dragging ? "#F1F5F9" : "#FAFAFA",
                  borderColor: dragging ? "#2563EB" : "#CBD5E1",
                  borderStyle: "dashed",
                  borderWidth: "2px",
                  transition: "all 0.2s ease-in-out",
                }}
                onClick={() => {
                  if (!uploading) {
                    fileInputRef.current?.click();
                  }
                }}
              >
                <input
                  ref={fileInputRef}
                  id="pdfInput"
                  type="file"
                  accept=".pdf,application/pdf"
                  multiple
                  hidden
                  onChange={(e) => handleFiles(e.target.files)}
                  disabled={uploading}
                />
                <div className="mb-2 text-primary" style={{ fontSize: "2rem" }}>
                  <i className="bi bi-file-earmark-pdf" />
                </div>
                <h5 className="fw-semibold text-dark">
                  {dragging
                    ? "Drop your PDFs here"
                    : "Drag & Drop one or more PDFs here"}
                </h5>
                <p className="text-muted small mb-0">
                  or click to browse multiple files for this subject
                </p>
              </div>

              {/* SELECTED PDF LIST */}
              {selectedItems.length > 0 && (
                <div className="mt-3">
                  <div className="d-flex justify-content-between align-items-center mb-2">
                    <span className="small fw-semibold text-dark">
                      Selected PDFs ({selectedItems.length})
                      {subject.trim() ? (
                        <span className="text-muted fw-normal">
                          {" "}
                          · Subject: <strong>{subject.trim()}</strong>
                        </span>
                      ) : null}
                    </span>
                    {!uploading && (
                      <div className="d-flex gap-2">
                        <button
                          type="button"
                          className="btn btn-link btn-sm p-0 text-decoration-none"
                          onClick={() => fileInputRef.current?.click()}
                        >
                          + Add more PDFs
                        </button>
                        <button
                          type="button"
                          className="btn btn-link btn-sm p-0 text-danger text-decoration-none"
                          onClick={clearAllFiles}
                        >
                          Clear all
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="d-flex flex-column gap-2">
                    {selectedItems.map((item) => {
                      const isDup = item.status === "duplicate";
                      const isDone = item.status === "completed";
                      const isErr = item.status === "error";
                      const isBusy =
                        item.status === "uploading" ||
                        item.status === "processing";

                      const cardBg = isDup
                        ? "#FFFBEB"
                        : isDone
                        ? "#F0FDF4"
                        : isErr
                        ? "#FEF2F2"
                        : "#E0F2FE";
                      const cardBorder = isDup
                        ? "#FCD34D"
                        : isDone
                        ? "#BBF7D0"
                        : isErr
                        ? "#FECACA"
                        : "#BAE6FD";
                      const textColor = isDup
                        ? "#92400E"
                        : isDone
                        ? "#166534"
                        : isErr
                        ? "#991B1B"
                        : "#0369A1";

                      return (
                        <div
                          key={item.id}
                          className="p-3 rounded d-flex justify-content-between align-items-start gap-2"
                          style={{
                            backgroundColor: cardBg,
                            border: `1px solid ${cardBorder}`,
                            color: textColor,
                          }}
                        >
                          <div className="flex-grow-1" style={{ minWidth: 0 }}>
                            <div className="d-flex align-items-center gap-2 flex-wrap">
                              <strong className="text-truncate" title={item.file.name}>
                                {item.file.name}
                              </strong>
                              <span className="small opacity-75">
                                ({(item.file.size / 1024).toFixed(1)} KB)
                              </span>
                              {isDup && (
                                <span className="badge bg-warning text-dark">
                                  Already Uploaded
                                </span>
                              )}
                              {isDone && (
                                <span className="badge bg-success">Saved</span>
                              )}
                              {isBusy && (
                                <span className="badge bg-primary">
                                  {item.status === "uploading"
                                    ? "Uploading..."
                                    : "Processing..."}
                                </span>
                              )}
                              {isErr && (
                                <span className="badge bg-danger">Failed</span>
                              )}
                            </div>

                            {item.detail && (
                              <div className="small mt-1">{item.detail}</div>
                            )}

                            {isDup && (
                              <div className="mt-2 d-flex gap-2">
                                <Link
                                  to="/library"
                                  className="btn btn-sm fw-semibold"
                                  style={{
                                    backgroundColor: "#D97706",
                                    color: "#FFFFFF",
                                    border: "none",
                                  }}
                                >
                                  Open in Library
                                </Link>
                              </div>
                            )}
                          </div>

                          {!uploading && (
                            <button
                              type="button"
                              className="btn-close btn-sm flex-shrink-0"
                              aria-label={`Remove ${item.file.name}`}
                              onClick={() => removeFileItem(item.id)}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* PROCESSING STATUS BANNER */}
              {uploading && (
                <div
                  className="mt-3 p-3 rounded d-flex align-items-center"
                  style={{
                    backgroundColor: "#EFF6FF",
                    border: "1px solid #BFDBFE",
                    color: "#1E40AF",
                  }}
                >
                  <div
                    className="spinner-border spinner-border-sm text-primary me-3 flex-shrink-0"
                    role="status"
                    aria-hidden="true"
                  ></div>
                  <div>
                    <div className="fw-semibold">Processing PDFs...</div>
                    <small className="text-muted">
                      {progressText ||
                        "Extracting text, chunking content, and indexing AI knowledge embeddings."}
                    </small>
                  </div>
                </div>
              )}

              {/* GENERAL ERROR BANNER */}
              {error && (
                <div className="alert alert-danger mt-3 mb-0">{error}</div>
              )}

              {/* SUCCESS BANNER */}
              {message && (
                <div
                  className="mt-3 p-3 rounded d-flex flex-column gap-2"
                  style={{
                    backgroundColor: "#F0FDF4",
                    border: "1px solid #BBF7D0",
                    color: "#166534",
                  }}
                >
                  <div className="d-flex align-items-center">
                    <i className="bi bi-check-circle-fill fs-5 me-2" />
                    <div>{message}</div>
                  </div>
                  <div className="d-flex flex-wrap gap-2 mt-1">
                    <Link to="/library" className="btn btn-sm btn-success fw-semibold">
                      View in Library
                    </Link>
                    {subject.trim() && (
                      <Link
                        to={`/test?subject=${encodeURIComponent(subject.trim())}`}
                        className="btn btn-sm btn-primary fw-semibold"
                      >
                        Practice {subject.trim()}
                      </Link>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-success"
                      onClick={() => {
                        setMessage("");
                        clearAllFiles();
                      }}
                    >
                      Upload More
                    </button>
                  </div>
                </div>
              )}

              {/* ACTION BUTTON */}
              {selectedItems.length > 0 &&
              uploadableItems.length === 0 &&
              completedCount === 0 &&
              duplicateItems.length > 0 ? (
                <Link
                  to="/library"
                  className="btn btn-primary w-100 mt-3 py-2 fw-semibold d-inline-flex justify-content-center align-items-center gap-2"
                >
                  View Existing Notes in Library
                </Link>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary w-100 mt-3 py-2 fw-semibold"
                  onClick={handleUpload}
                  disabled={
                    uploadableItems.length === 0 ||
                    !subject.trim() ||
                    uploading
                  }
                >
                  {uploading ? (
                    <>
                      <span
                        className="spinner-border spinner-border-sm me-2"
                        role="status"
                        aria-hidden="true"
                      ></span>
                      Uploading &amp; Processing PDFs...
                    </>
                  ) : uploadableItems.length > 1 ? (
                    `Upload ${uploadableItems.length} PDFs`
                  ) : (
                    "Upload PDF"
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default PDFUpload;
