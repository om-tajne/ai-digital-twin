import {
  useCallback,
  useMemo,
  useState,
  useEffect,
  useContext,
  useRef,
} from "react";
import {
  Button,
  Dropdown,
  Form,
  InputGroup,
  Modal,
  Spinner,
} from "react-bootstrap";
import { AuthContext } from "../context/AuthContext";
import FileCard from "../components/FileCard.jsx";
import { FASTAPI_API_URL } from "../config";
import { authFetch, pollPdfTaskStatus } from "../utils/authFetch";

const API_BASE_URL = FASTAPI_API_URL;

const formatDate = (dateString) => {
  if (!dateString) return "Recently";

  const date = new Date(dateString);

  if (Number.isNaN(date.getTime())) return "Recently";

  return date.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
};

const normalizeQuery = (value = "") => value.trim().toLowerCase();

export default function Library() {
  const { user } = useContext(AuthContext);
  const studentId = user?.student_id;

  const [documents, setDocuments] = useState([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedSubject, setSelectedSubject] = useState("All");
  const [sortMode, setSortMode] = useState("recent");

  const [loading, setLoading] = useState(Boolean(studentId));
  const [loadError, setLoadError] = useState("");
  const [isUploading, setIsUploading] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const [showUploadModal, setShowUploadModal] = useState(false);
  const [uploadFile, setUploadFile] = useState(null);
  const [uploadSubject, setUploadSubject] = useState("");
  const [uploadError, setUploadError] = useState("");
  const [uploadSuccess, setUploadSuccess] = useState("");

  const [itemToDelete, setItemToDelete] = useState(null);

  const fileInputRef = useRef(null);
  const closeModalTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (closeModalTimerRef.current) {
        window.clearTimeout(closeModalTimerRef.current);
      }
    };
  }, []);

  // FETCH DOCUMENTS

  const loadDocumentsList = useCallback(async (id) => {
    const response = await authFetch(`${API_BASE_URL}/documents/${id}`);

    if (!response.ok) {
      throw new Error("Failed to fetch documents");
    }

    const data = await response.json();

    return Array.isArray(data.documents)
      ? data.documents.map((doc) => ({
          id: doc.document_id,
          name: doc.filename || "Untitled PDF",
          subject: doc.subject || "Uncategorized",
          uploadedAt: doc.created_at || new Date().toISOString(),
          size: doc.size || null,
          type: "file",
        }))
      : [];
  }, []);

  const fetchDocuments = useCallback(async () => {
    if (!studentId) {
      setDocuments([]);
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      setLoadError("");
      const fetchedDocuments = await loadDocumentsList(studentId);
      setDocuments(fetchedDocuments);
    } catch (error) {
      console.error("Failed to fetch documents:", error);
      setLoadError(
        "Could not load your library. Make sure the backend is running, then retry."
      );
    } finally {
      setLoading(false);
    }
  }, [studentId, loadDocumentsList]);

  useEffect(() => {
    if (!studentId) {
      setDocuments([]);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);

    (async () => {
      try {
        const fetchedDocuments = await loadDocumentsList(studentId);
        if (!cancelled) {
          setDocuments(fetchedDocuments);
          setLoadError("");
        }
      } catch (error) {
        console.error("Failed to fetch documents:", error);
        if (!cancelled) {
          setLoadError(
            "Could not load your library. Make sure the backend is running, then retry."
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [studentId, loadDocumentsList]);

  // SUBJECTS

  const subjects = useMemo(() => {
    const subjectMap = new Map();

    documents.forEach((document) => {
      const subject = document.subject?.trim() || "Uncategorized";

      if (!subjectMap.has(subject)) {
        subjectMap.set(subject, {
          name: subject,
          count: 0,
          documents: [],
        });
      }

      const subjectData = subjectMap.get(subject);

      subjectData.count += 1;
      subjectData.documents.push(document);
    });

    return Array.from(subjectMap.values()).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
  }, [documents]);

  // SEARCH AND FILTER

  const query = normalizeQuery(searchQuery);

  const filteredDocuments = useMemo(() => {
    let result = [...documents];

    if (selectedSubject !== "All") {
      result = result.filter(
        (document) => document.subject === selectedSubject
      );
    }

    if (query) {
      result = result.filter((document) => {
        const fileName = document.name?.toLowerCase() || "";
        const subject = document.subject?.toLowerCase() || "";

        return fileName.includes(query) || subject.includes(query);
      });
    }

    result.sort((left, right) => {
      switch (sortMode) {
        case "name-asc":
          return left.name.localeCompare(right.name);

        case "name-desc":
          return right.name.localeCompare(left.name);

        case "subject":
          return left.subject.localeCompare(right.subject);

        case "recent":
        default:
          return (
            new Date(right.uploadedAt).getTime() -
            new Date(left.uploadedAt).getTime()
          );
      }
    });

    return result;
  }, [documents, selectedSubject, query, sortMode]);

  // RECENT DOCUMENTS

  const recentDocuments = useMemo(() => {
    return [...documents]
      .sort(
        (a, b) =>
          new Date(b.uploadedAt).getTime() -
          new Date(a.uploadedAt).getTime()
      )
      .slice(0, 6);
  }, [documents]);

  // UPLOAD MODAL RESET

  const resetUploadModal = () => {
    if (isUploading) return;

    if (closeModalTimerRef.current) {
      window.clearTimeout(closeModalTimerRef.current);
      closeModalTimerRef.current = null;
    }

    setShowUploadModal(false);
    setUploadFile(null);
    setUploadSubject("");
    setUploadError("");
    setUploadSuccess("");

    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  // SELECT PDF

  const handleSelectFile = (event) => {
    const selectedFile = event.target.files?.[0];

    setUploadError("");
    setUploadSuccess("");

    if (!selectedFile) {
      setUploadFile(null);
      return;
    }

    const isPDF =
      selectedFile.type === "application/pdf" ||
      selectedFile.name.toLowerCase().endsWith(".pdf");

    if (!isPDF) {
      setUploadFile(null);
      setUploadError("Only PDF files are supported.");
      event.target.value = "";
      return;
    }

    setUploadFile(selectedFile);
  };

  // UPLOAD PDF

  const handleUpload = async () => {
    setUploadError("");
    setUploadSuccess("");

    if (!uploadSubject.trim()) {
      setUploadError("Please enter the subject name.");
      return;
    }

    if (!uploadFile) {
      setUploadError("Please select a PDF file.");
      return;
    }

    if (!studentId) {
      setUploadError("Student ID not found. Please login again.");
      return;
    }

    try {
      setIsUploading(true);

      const formData = new FormData();

      formData.append("file", uploadFile);
      formData.append("subject", uploadSubject.trim());
      formData.append("student_id", studentId);

      const response = await authFetch(`${API_BASE_URL}/upload-pdf`, {
        method: "POST",
        body: formData,
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.detail || "PDF upload failed.");
      }

      if (data.status === "queued" && data.task_id) {
        setUploadSuccess(`${uploadFile.name} uploaded — indexing AI chunks...`);
        const finalStatus = await pollPdfTaskStatus(
          API_BASE_URL,
          data.task_id,
          {
            onStatus: (st) => {
              if (st.status === "processing") {
                setUploadSuccess(`Extracting & embedding ${uploadFile.name}...`);
              }
            },
          }
        );
        const chunksCount =
          finalStatus?.chunks_created ?? data.chunks_created ?? 0;
        setUploadSuccess(
          chunksCount > 0
            ? `${uploadFile.name} indexed into ${chunksCount} AI chunks!`
            : `${uploadFile.name} uploaded and queued successfully.`
        );
      } else {
        setUploadSuccess(`${uploadFile.name} uploaded successfully.`);
      }

      setUploadFile(null);
      setUploadSubject("");

      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }

      await fetchDocuments();

      if (closeModalTimerRef.current) {
        window.clearTimeout(closeModalTimerRef.current);
      }
      closeModalTimerRef.current = window.setTimeout(() => {
        setShowUploadModal(false);
        setUploadSuccess("");
        closeModalTimerRef.current = null;
      }, 1200);
    } catch (error) {
      console.error("Upload error:", error);

      setUploadError(
        error.message || "Something went wrong while uploading."
      );
    } finally {
      setIsUploading(false);
    }
  };

  // DELETE DOCUMENT

  const handleDelete = (document) => {
    setItemToDelete(document);
  };

  const handleConfirmDelete = async () => {
    if (!itemToDelete || isDeleting) return;

    const targetId = itemToDelete.id;
    const targetSubject = itemToDelete.subject;

    try {
      setIsDeleting(true);

      const response = await authFetch(
        `${API_BASE_URL}/documents/${targetId}`,
        {
          method: "DELETE",
        }
      );

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(data.detail || "Failed to delete document.");
      }

      let remainingInSubject = 0;

      setDocuments((previous) => {
        const nextDocs = previous.filter((doc) => doc.id !== targetId);
        remainingInSubject = nextDocs.filter(
          (doc) => doc.subject === targetSubject
        ).length;
        return nextDocs;
      });

      setSelectedSubject((currentSubject) => {
        if (currentSubject !== targetSubject) {
          return currentSubject;
        }
        return remainingInSubject === 0 ? "All" : currentSubject;
      });

      setItemToDelete(null);
    } catch (error) {
      console.error("Delete error:", error);

      alert(
        error.message || "Something went wrong while deleting the document."
      );
    } finally {
      setIsDeleting(false);
    }
  };

  // SUBJECT SELECTION

  const handleSubjectClick = (subject) => {
    setSelectedSubject(subject);
    setSearchQuery("");

    window.scrollTo({
      top: 0,
      behavior: "smooth",
    });
  };

  // OPEN FILE

  const handleOpenFile = (file) => {
    console.log("Open file:", file);

    // PDF view/download endpoint can be connected here later.
  };

  // EMPTY STATES

  const hasDocuments = documents.length > 0;

  const noSearchResults = hasDocuments && filteredDocuments.length === 0;

  return (
    <>
      <div className="library-page min-vh-100 text-light">
        {/* HEADER */}

        <header className="library-header">
          <div className="library-header-inner">
            <div className="library-brand">
              <div className="library-brand-icon">
                <i className="bi bi-book-half" />
              </div>

              <div>
                <div className="library-title">My Library</div>
                <div className="library-subtitle">
                  Your study materials in one place
                </div>
              </div>
            </div>

            <div className="library-search">
              <InputGroup>
                <InputGroup.Text>
                  <i className="bi bi-search" />
                </InputGroup.Text>

                <Form.Control
                  type="search"
                  placeholder="Search notes, PDFs or subjects..."
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                />

                {searchQuery && (
                  <Button
                    variant="link"
                    className="library-search-clear"
                    onClick={() => setSearchQuery("")}
                  >
                    <i className="bi bi-x-lg" />
                  </Button>
                )}
              </InputGroup>
            </div>

            <Button
              className="library-upload-header-btn"
              onClick={() => {
                setUploadError("");
                setUploadSuccess("");
                setShowUploadModal(true);
              }}
            >
              <i className="bi bi-cloud-arrow-up me-2" />
              Upload PDF
            </Button>
          </div>
        </header>

        {/* MAIN CONTENT */}

        <main className="library-main">
          {/* STATS */}

          <section className="library-stats">
            <div className="library-stat-card">
              <div className="library-stat-icon subject-icon">
                <i className="bi bi-journal-bookmark-fill" />
              </div>

              <div>
                <div className="library-stat-value">{subjects.length}</div>
                <div className="library-stat-label">Subjects</div>
              </div>
            </div>

            <div className="library-stat-card">
              <div className="library-stat-icon document-icon">
                <i className="bi bi-file-earmark-pdf-fill" />
              </div>

              <div>
                <div className="library-stat-value">{documents.length}</div>
                <div className="library-stat-label">Documents</div>
              </div>
            </div>

            <div className="library-stat-card">
              <div className="library-stat-icon recent-icon">
                <i className="bi bi-clock-history" />
              </div>

              <div>
                <div className="library-stat-value">
                  {recentDocuments.length}
                </div>
                <div className="library-stat-label">Recent</div>
              </div>
            </div>
          </section>

          {/* SUBJECTS */}

          <section className="library-section">
            <div className="library-section-header">
              <div>
                <h2>Subjects</h2>
                <p>Browse your study material by subject</p>
              </div>

              {selectedSubject !== "All" && (
                <Button
                  variant="link"
                  className="library-clear-filter"
                  onClick={() => setSelectedSubject("All")}
                >
                  View All
                  <i className="bi bi-arrow-right ms-2" />
                </Button>
              )}
            </div>

            {loadError && !loading ? (
              <div
                className="p-3 mb-3 rounded-3 d-flex align-items-center justify-content-between gap-3"
                style={{
                  background: "rgba(239, 68, 68, 0.1)",
                  border: "1px solid rgba(239, 68, 68, 0.3)",
                  color: "#fca5a5",
                  fontSize: 14,
                }}
              >
                <span>
                  <i className="bi bi-exclamation-triangle-fill me-2" />
                  {loadError}
                </span>
                <Button
                  size="sm"
                  variant="outline-danger"
                  onClick={fetchDocuments}
                >
                  Retry
                </Button>
              </div>
            ) : null}

            {loading ? (
              <div className="library-loading">
                <Spinner animation="border" />
                <span>Loading your subjects...</span>
              </div>
            ) : subjects.length === 0 ? (
              <div className="library-empty">
                <div className="library-empty-icon">
                  <i className="bi bi-journal-x" />
                </div>

                <h4>No subjects yet</h4>
                <p>Upload your first PDF to create a subject.</p>

                <Button
                  className="library-primary-btn"
                  onClick={() => setShowUploadModal(true)}
                >
                  <i className="bi bi-plus-lg me-2" />
                  Upload Study Material
                </Button>
              </div>
            ) : (
              <div className="subject-grid">
                <button
                  type="button"
                  className={`subject-card ${
                    selectedSubject === "All" ? "subject-card-active" : ""
                  }`}
                  onClick={() => handleSubjectClick("All")}
                >
                  <div className="subject-card-top">
                    <div className="subject-folder all-folder">
                      <i className="bi bi-collection-fill" />
                    </div>

                    {selectedSubject === "All" && (
                      <span className="subject-selected">Selected</span>
                    )}
                  </div>

                  <div className="subject-card-name">All Documents</div>

                  <div className="subject-card-meta">
                    {documents.length} Documents
                  </div>

                  <div className="subject-card-footer">
                    <span>View library</span>
                    <i className="bi bi-arrow-up-right" />
                  </div>
                </button>

                {subjects.map((subject, index) => (
                  <button
                    type="button"
                    className={`subject-card ${
                      selectedSubject === subject.name
                        ? "subject-card-active"
                        : ""
                    }`}
                    key={subject.name}
                    onClick={() => handleSubjectClick(subject.name)}
                  >
                    <div className="subject-card-top">
                      <div
                        className={`subject-folder folder-${index % 5}`}
                      >
                        <i className="bi bi-folder-fill" />
                      </div>

                      {selectedSubject === subject.name && (
                        <span className="subject-selected">Selected</span>
                      )}
                    </div>

                    <div className="subject-card-name" title={subject.name}>
                      {subject.name}
                    </div>

                    <div className="subject-card-meta">
                      {subject.count}{" "}
                      {subject.count === 1 ? "Document" : "Documents"}
                    </div>

                    <div className="subject-card-footer">
                      <span>Open subject</span>
                      <i className="bi bi-arrow-up-right" />
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* DOCUMENTS */}

          <section className="library-section documents-section">
            <div className="library-section-header">
              <div>
                <div className="documents-heading-row">
                  <h2>
                    {selectedSubject === "All"
                      ? "All Documents"
                      : selectedSubject}
                  </h2>

                  <span className="documents-count">
                    {filteredDocuments.length}
                  </span>
                </div>

                <p>
                  {selectedSubject === "All"
                    ? "All your uploaded study material"
                    : `Documents uploaded for ${selectedSubject}`}
                </p>
              </div>

              <Dropdown align="end">
                <Dropdown.Toggle
                  variant="dark"
                  className="library-sort-btn"
                >
                  <i className="bi bi-sliders2 me-2" />
                  Sort
                </Dropdown.Toggle>

                <Dropdown.Menu variant="dark" className="library-dropdown">
                  <Dropdown.Item
                    active={sortMode === "recent"}
                    onClick={() => setSortMode("recent")}
                  >
                    <i className="bi bi-clock me-2" />
                    Recently added
                  </Dropdown.Item>

                  <Dropdown.Item
                    active={sortMode === "name-asc"}
                    onClick={() => setSortMode("name-asc")}
                  >
                    <i className="bi bi-sort-alpha-down me-2" />
                    Name A to Z
                  </Dropdown.Item>

                  <Dropdown.Item
                    active={sortMode === "name-desc"}
                    onClick={() => setSortMode("name-desc")}
                  >
                    <i className="bi bi-sort-alpha-up me-2" />
                    Name Z to A
                  </Dropdown.Item>

                  <Dropdown.Item
                    active={sortMode === "subject"}
                    onClick={() => setSortMode("subject")}
                  >
                    <i className="bi bi-bookmark me-2" />
                    By subject
                  </Dropdown.Item>
                </Dropdown.Menu>
              </Dropdown>
            </div>

            {loading ? (
              <div className="library-loading">
                <Spinner animation="border" />
                <span>Loading documents...</span>
              </div>
            ) : noSearchResults ? (
              <div className="library-empty small-empty">
                <div className="library-empty-icon">
                  <i className="bi bi-search" />
                </div>

                <h4>No documents found</h4>
                <p>Try a different file name or subject.</p>

                <Button
                  variant="link"
                  className="library-clear-filter"
                  onClick={() => {
                    setSearchQuery("");
                    setSelectedSubject("All");
                  }}
                >
                  Clear filters
                </Button>
              </div>
            ) : filteredDocuments.length === 0 ? (
              <div className="library-empty small-empty">
                <div className="library-empty-icon">
                  <i className="bi bi-file-earmark-x" />
                </div>

                <h4>No documents here</h4>
                <p>Upload a PDF to start building your library.</p>

                <Button
                  className="library-primary-btn"
                  onClick={() => setShowUploadModal(true)}
                >
                  <i className="bi bi-cloud-arrow-up me-2" />
                  Upload PDF
                </Button>
              </div>
            ) : (
              <div className="document-grid">
                {filteredDocuments.map((file) => (
                  <div className="document-wrapper" key={file.id}>
                    <FileCard
                      file={file}
                      onClick={() => handleOpenFile(file)}
                      onDelete={() => handleDelete(file)}
                    />

                    <div className="document-extra-info">
                      <span className="document-subject">
                        <i className="bi bi-folder2 me-1" />
                        {file.subject}
                      </span>

                      <span className="document-date">
                        {formatDate(file.uploadedAt)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </main>

        {/* FLOATING UPLOAD BUTTON */}

        <button
          type="button"
          className="library-floating-upload"
          onClick={() => {
            setUploadError("");
            setUploadSuccess("");
            setShowUploadModal(true);
          }}
          aria-label="Upload PDF"
        >
          <i className="bi bi-plus-lg" />
        </button>

        {/* UPLOAD MODAL */}

        <Modal
          show={showUploadModal}
          onHide={resetUploadModal}
          centered
          contentClassName="library-upload-modal"
        >
          <Modal.Header
            closeButton
            closeVariant="white"
            className="border-0"
          >
            <div>
              <Modal.Title>Upload Study Material</Modal.Title>
              <div className="upload-modal-subtitle">
                Add a PDF to your study library
              </div>
            </div>
          </Modal.Header>

          <Modal.Body>
            {uploadError && (
              <div className="upload-alert upload-alert-error">
                <i className="bi bi-exclamation-circle-fill" />
                <span>{uploadError}</span>
              </div>
            )}

            {uploadSuccess && (
              <div className="upload-alert upload-alert-success">
                <i className="bi bi-check-circle-fill" />
                <span>{uploadSuccess}</span>
              </div>
            )}

            <Form.Group className="mb-4">
              <Form.Label>Subject Name</Form.Label>

              <Form.Control
                type="text"
                placeholder="e.g. Operating Systems"
                value={uploadSubject}
                onChange={(event) => {
                  setUploadSubject(event.target.value);
                  setUploadError("");
                }}
                disabled={isUploading}
              />

              <Form.Text>
                Enter the subject related to this PDF.
              </Form.Text>
            </Form.Group>

            <Form.Group>
              <Form.Label>PDF Document</Form.Label>

              <div
                className={`upload-drop-zone ${
                  uploadFile ? "upload-drop-zone-selected" : ""
                }`}
                onClick={() =>
                  !isUploading && fileInputRef.current?.click()
                }
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,application/pdf"
                  hidden
                  onChange={handleSelectFile}
                  disabled={isUploading}
                />

                {uploadFile ? (
                  <>
                    <div className="upload-selected-icon">
                      <i className="bi bi-file-earmark-pdf-fill" />
                    </div>

                    <div className="upload-selected-name">
                      {uploadFile.name}
                    </div>

                    <div className="upload-selected-size">
                      {(uploadFile.size / 1024 / 1024).toFixed(2)} MB
                    </div>

                    <button
                      type="button"
                      className="upload-change-btn"
                      onClick={(event) => {
                        event.stopPropagation();
                        fileInputRef.current?.click();
                      }}
                    >
                      Change PDF
                    </button>
                  </>
                ) : (
                  <>
                    <div className="upload-cloud-icon">
                      <i className="bi bi-cloud-arrow-up" />
                    </div>

                    <div className="upload-drop-title">Choose a PDF</div>

                    <div className="upload-drop-text">
                      Click here to browse your files
                    </div>

                    <div className="upload-drop-format">PDF files only</div>
                  </>
                )}
              </div>
            </Form.Group>
          </Modal.Body>

          <Modal.Footer className="border-0">
            <Button
              className="upload-cancel-btn"
              onClick={resetUploadModal}
              disabled={isUploading}
            >
              Cancel
            </Button>

            <Button
              className="upload-submit-btn"
              onClick={handleUpload}
              disabled={
                isUploading || !uploadFile || !uploadSubject.trim()
              }
            >
              {isUploading ? (
                <>
                  <Spinner size="sm" className="me-2" />
                  Uploading...
                </>
              ) : (
                <>
                  <i className="bi bi-cloud-arrow-up me-2" />
                  Upload PDF
                </>
              )}
            </Button>
          </Modal.Footer>
        </Modal>

        {/* DELETE MODAL */}

        <Modal
          show={itemToDelete !== null}
          onHide={() => !isDeleting && setItemToDelete(null)}
          centered
          contentClassName="library-delete-modal"
        >
          <Modal.Header
            closeButton
            closeVariant="white"
            className="border-0"
          >
            <Modal.Title>Delete Document</Modal.Title>
          </Modal.Header>

          <Modal.Body>
            <div className="delete-warning-icon">
              <i className="bi bi-trash3-fill" />
            </div>

            <h5>
              Delete{" "}
              <span className="delete-doc-name">{itemToDelete?.name}</span>?
            </h5>

            <p>
              This action cannot be undone and will remove the file from your
              library.
            </p>
          </Modal.Body>

          <Modal.Footer className="border-0">
            <Button
              className="delete-cancel-btn"
              onClick={() => !isDeleting && setItemToDelete(null)}
              disabled={isDeleting}
            >
              Cancel
            </Button>

            <Button
              className="delete-confirm-btn"
              onClick={handleConfirmDelete}
              disabled={isDeleting}
            >
              {isDeleting ? (
                <>
                  <Spinner size="sm" className="me-2" />
                  Deleting...
                </>
              ) : (
                <>
                  <i className="bi bi-trash3 me-2" />
                  Delete
                </>
              )}
            </Button>
          </Modal.Footer>
        </Modal>
      </div>
    </>
  );
}