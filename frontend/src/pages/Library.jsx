
import {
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

const API_BASE_URL = "http://127.0.0.1:8000/api/v1";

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

const normalizeQuery = (value = "") =>
  value.trim().toLowerCase();

export default function Library() {
  const { user } = useContext(AuthContext);

  const [documents, setDocuments] = useState([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedSubject, setSelectedSubject] = useState("All");
  const [sortMode, setSortMode] = useState("recent");

  const [loading, setLoading] = useState(true);
  const [isUploading, setIsUploading] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const [showUploadModal, setShowUploadModal] = useState(false);
  const [uploadFile, setUploadFile] = useState(null);
  const [uploadSubject, setUploadSubject] = useState("");
  const [uploadError, setUploadError] = useState("");
  const [uploadSuccess, setUploadSuccess] = useState("");

  const [itemToDelete, setItemToDelete] = useState(null);

  const fileInputRef = useRef(null);

  // FETCH DOCUMENTS

  const fetchDocuments = async () => {
    if (!user?.student_id) {
      setDocuments([]);
      setLoading(false);
      return;
    }

    try {
      setLoading(true);

      const response = await fetch(
        `${API_BASE_URL}/documents/${user.student_id}`
      );

      if (!response.ok) {
        throw new Error("Failed to fetch documents.");
      }

      const data = await response.json();

      const fetchedDocuments = Array.isArray(data.documents)
        ? data.documents.map((doc) => ({
            id: doc.document_id,
            name: doc.filename || "Untitled PDF",
            subject: doc.subject || "Uncategorized",
            uploadedAt: doc.created_at || new Date().toISOString(),
            size: doc.size || null,
            type: "file",
          }))
        : [];

      setDocuments(fetchedDocuments);
    } catch (error) {
      console.error("Failed to fetch documents:", error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDocuments();
  }, [user?.student_id]);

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

        return (
          fileName.includes(query) ||
          subject.includes(query)
        );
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

    if (!user?.student_id) {
      setUploadError("Student ID not found. Please login again.");
      return;
    }

    try {
      setIsUploading(true);

      const formData = new FormData();

      formData.append("file", uploadFile);
      formData.append("subject", uploadSubject.trim());
      formData.append("student_id", user.student_id);

      const response = await fetch(
        `${API_BASE_URL}/upload-pdf`,
        {
          method: "POST",
          body: formData,
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.detail || "PDF upload failed.");
      }

      setUploadSuccess(
        `${uploadFile.name} uploaded successfully.`
      );

      setUploadFile(null);
      setUploadSubject("");

      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }

      // Refresh document list after successful upload
      await fetchDocuments();

      // Close modal after success
      window.setTimeout(() => {
        setShowUploadModal(false);
        setUploadSuccess("");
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

    try {
      setIsDeleting(true);

      const response = await fetch(
        `${API_BASE_URL}/documents/${itemToDelete.id}`,
        {
          method: "DELETE",
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.detail || "Failed to delete document."
        );
      }

      setDocuments((previous) =>
        previous.filter(
          (document) => document.id !== itemToDelete.id
        )
      );

      setItemToDelete(null);

      setSelectedSubject((currentSubject) => {
        if (currentSubject !== itemToDelete.subject) {
          return currentSubject;
        }

        const remaining = documents.filter(
          (document) =>
            document.id !== itemToDelete.id &&
            document.subject === itemToDelete.subject
        );

        return remaining.length === 0 ? "All" : currentSubject;
      });

    } catch (error) {
      console.error("Delete error:", error);

      alert(
        error.message ||
          "Something went wrong while deleting the document."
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

  const noSearchResults =
    hasDocuments && filteredDocuments.length === 0;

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
                  onChange={(event) =>
                    setSearchQuery(event.target.value)
                  }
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
                <div className="library-stat-value">
                  {subjects.length}
                </div>
                <div className="library-stat-label">
                  Subjects
                </div>
              </div>
            </div>

            <div className="library-stat-card">
              <div className="library-stat-icon document-icon">
                <i className="bi bi-file-earmark-pdf-fill" />
              </div>

              <div>
                <div className="library-stat-value">
                  {documents.length}
                </div>
                <div className="library-stat-label">
                  Documents
                </div>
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
                <div className="library-stat-label">
                  Recent
                </div>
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
                    selectedSubject === "All"
                      ? "subject-card-active"
                      : ""
                  }`}
                  onClick={() => handleSubjectClick("All")}
                >
                  <div className="subject-card-top">
                    <div className="subject-folder all-folder">
                      <i className="bi bi-collection-fill" />
                    </div>

                    {selectedSubject === "All" && (
                      <span className="subject-selected">
                        Selected
                      </span>
                    )}
                  </div>

                  <div className="subject-card-name">
                    All Documents
                  </div>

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
                    onClick={() =>
                      handleSubjectClick(subject.name)
                    }
                  >
                    <div className="subject-card-top">
                      <div
                        className={`subject-folder folder-${index % 5}`}
                      >
                        <i className="bi bi-folder-fill" />
                      </div>

                      {selectedSubject === subject.name && (
                        <span className="subject-selected">
                          Selected
                        </span>
                      )}
                    </div>

                    <div
                      className="subject-card-name"
                      title={subject.name}
                    >
                      {subject.name}
                    </div>

                    <div className="subject-card-meta">
                      {subject.count}{" "}
                      {subject.count === 1
                        ? "Document"
                        : "Documents"}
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

                <Dropdown.Menu
                  variant="dark"
                  className="library-dropdown"
                >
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
                  <div
                    className="document-wrapper"
                    key={file.id}
                  >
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

                    <div className="upload-drop-title">
                      Choose a PDF
                    </div>

                    <div className="upload-drop-text">
                      Click here to browse your files
                    </div>

                    <div className="upload-drop-format">
                      PDF files only
                    </div>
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
                isUploading ||
                !uploadFile ||
                !uploadSubject.trim()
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

            <h5>Delete this document?</h5>

            <p>
              You are about to delete
              <strong> {itemToDelete?.name}</strong>.
            </p>

            <div className="delete-document-info">
              <i className="bi bi-file-earmark-pdf-fill" />

              <div>
                <div>{itemToDelete?.name}</div>
                <small>{itemToDelete?.subject}</small>
              </div>
            </div>

            <div className="delete-note">
              <i className="bi bi-info-circle me-2" />
              This action cannot be undone.
            </div>
          </Modal.Body>

          <Modal.Footer className="border-0">
            <Button
              className="upload-cancel-btn"
              onClick={() => setItemToDelete(null)}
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

      {/* ALL PAGE STYLES */}

      <style>{`

        /* MAIN PAGE */

        .library-page {
          background: #0F172A;
          min-height: 100vh;
          color: #F8FAFC;
        }

        /* HEADER */

        .library-header {
          position: sticky;
          top: 0;
          z-index: 1000;
          background: rgba(15, 23, 42, 0.96);
          backdrop-filter: blur(18px);
          border-bottom: 1px solid rgba(94, 234, 212, 0.15);
        }

        .library-header-inner {
          min-height: 76px;
          max-width: 1500px;
          margin: auto;
          padding: 0 28px;
          display: grid;
          grid-template-columns: 1fr minmax(300px, 620px) 1fr;
          align-items: center;
          gap: 28px;
        }

        .library-brand {
          display: flex;
          align-items: center;
          gap: 12px;
        }

        .library-brand-icon {
          width: 44px;
          height: 44px;
          display: flex;
          align-items: center;
          justify-content: center;
          border-radius: 13px;
          background: linear-gradient(135deg, #14B8A6, #0F766E);
          color: #FFFFFF;
          font-size: 20px;
          box-shadow: 0 6px 20px rgba(20, 184, 166, 0.2);
        }

        .library-title {
          font-size: 21px;
          font-weight: 700;
          color: #F8FAFC;
        }

        .library-subtitle {
          color: #94A3B8;
          font-size: 12px;
          margin-top: 2px;
        }

        /* SEARCH */

        .library-search .input-group {
          height: 44px;
          background: #1E293B;
          border: 1px solid #334155;
          border-radius: 12px;
          overflow: hidden;
          transition: border-color 0.2s ease;
        }

        .library-search .input-group:focus-within {
          border-color: #14B8A6;
          box-shadow: 0 0 0 3px rgba(20, 184, 166, 0.1);
        }

        .library-search .input-group-text {
          background: transparent;
          border: 0;
          color: #5EEAD4;
          padding-left: 15px;
        }

        .library-search .form-control {
          background: transparent;
          border: 0;
          color: #F8FAFC;
          box-shadow: none;
          font-size: 14px;
        }

        .library-search .form-control::placeholder {
          color: #94A3B8;
        }

        .library-search-clear {
          color: #94A3B8 !important;
          text-decoration: none;
        }

        .library-search-clear:hover {
          color: #F97316 !important;
        }

        /* BUTTONS */

        .library-upload-header-btn,
        .library-primary-btn,
        .upload-submit-btn {
          border: 0 !important;
          border-radius: 10px !important;
          background: #14B8A6 !important;
          color: #0F172A !important;
          font-weight: 700 !important;
          transition: all 0.25s ease;
        }

        .library-upload-header-btn {
          justify-self: end;
          padding: 11px 18px !important;
        }

        .library-upload-header-btn:hover,
        .library-primary-btn:hover,
        .upload-submit-btn:hover {
          background: #F97316 !important;
          color: #FFFFFF !important;
          transform: translateY(-2px);
        }

        /* MAIN */

        .library-main {
          width: min(1500px, calc(100% - 56px));
          margin: auto;
          padding: 34px 0 100px;
        }

        /* STATS */

        .library-stats {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 16px;
          margin-bottom: 42px;
        }

        .library-stat-card {
          display: flex;
          align-items: center;
          gap: 15px;
          padding: 20px;
          background: linear-gradient(145deg, #1E293B, #102A35);
          border: 1px solid rgba(94, 234, 212, 0.15);
          border-radius: 17px;
          box-shadow: 0 10px 30px rgba(0, 0, 0, 0.15);
          transition: all 0.25s ease;
        }

        .library-stat-card:hover {
          border-color: #14B8A6;
          transform: translateY(-3px);
        }

        .library-stat-icon {
          width: 46px;
          height: 46px;
          flex-shrink: 0;
          display: flex;
          align-items: center;
          justify-content: center;
          border-radius: 13px;
          font-size: 19px;
        }

        .subject-icon {
          background: rgba(20, 184, 166, 0.14);
          color: #5EEAD4;
        }

        .document-icon {
          background: rgba(249, 115, 22, 0.13);
          color: #FB923C;
        }

        .recent-icon {
          background: rgba(94, 234, 212, 0.12);
          color: #5EEAD4;
        }

        .library-stat-value {
          font-size: 24px;
          font-weight: 700;
          color: #F8FAFC;
        }

        .library-stat-label {
          color: #94A3B8;
          font-size: 13px;
        }

        /* SECTION */

        .library-section {
          margin-bottom: 46px;
        }

        .library-section-header {
          display: flex;
          align-items: flex-end;
          justify-content: space-between;
          gap: 20px;
          margin-bottom: 20px;
        }

        .library-section-header h2 {
          margin: 0;
          color: #F8FAFC;
          font-size: 22px;
          font-weight: 700;
        }

        .library-section-header p {
          margin: 6px 0 0;
          color: #94A3B8;
          font-size: 13px;
        }

        .library-clear-filter {
          color: #5EEAD4 !important;
          text-decoration: none !important;
          font-size: 13px;
        }

        .library-clear-filter:hover {
          color: #F97316 !important;
        }

        /* SUBJECT CARDS */

        .subject-grid {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
          gap: 15px;
        }

        .subject-card {
          position: relative;
          min-height: 190px;
          padding: 19px;
          text-align: left;
          color: #F8FAFC;
          background: linear-gradient(145deg, #1E293B, #102A35);
          border: 1px solid rgba(94, 234, 212, 0.16);
          border-radius: 17px;
          cursor: pointer;
          transition: all 0.25s ease;
        }

        .subject-card:hover {
          transform: translateY(-5px);
          background: linear-gradient(145deg, #F97316, #EA580C);
          border-color: #FB923C;
          box-shadow: 0 12px 28px rgba(249, 115, 22, 0.2);
        }

        .subject-card:hover .subject-card-name,
        .subject-card:hover .subject-card-meta,
        .subject-card:hover .subject-card-footer,
        .subject-card:hover .subject-card-footer i {
          color: #FFFFFF;
        }

        .subject-card-active {
          border-color: #14B8A6;
          box-shadow: 0 0 0 1px rgba(20, 184, 166, 0.15);
        }

        .subject-card-top {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          margin-bottom: 23px;
        }

        .subject-folder {
          width: 50px;
          height: 50px;
          display: flex;
          align-items: center;
          justify-content: center;
          border-radius: 14px;
          font-size: 23px;
        }

        .all-folder,
        .folder-0,
        .folder-1,
        .folder-2,
        .folder-3,
        .folder-4 {
          background: rgba(20, 184, 166, 0.13);
          color: #5EEAD4;
        }

        .folder-1 {
          background: rgba(249, 115, 22, 0.13);
          color: #FB923C;
        }

        .folder-2 {
          background: rgba(94, 234, 212, 0.13);
          color: #5EEAD4;
        }

        .folder-3 {
          background: rgba(251, 146, 60, 0.13);
          color: #FDBA74;
        }

        .folder-4 {
          background: rgba(20, 184, 166, 0.13);
          color: #2DD4BF;
        }

        .subject-selected {
          font-size: 10px;
          font-weight: 600;
          color: #5EEAD4;
          background: rgba(20, 184, 166, 0.1);
          border: 1px solid rgba(94, 234, 212, 0.25);
          padding: 5px 8px;
          border-radius: 20px;
        }

        .subject-card-name {
          color: #F8FAFC;
          font-size: 16px;
          font-weight: 650;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        .subject-card-meta {
          color: #94A3B8;
          font-size: 12px;
          margin-top: 5px;
        }

        .subject-card-footer {
          position: absolute;
          left: 19px;
          right: 19px;
          bottom: 17px;
          display: flex;
          align-items: center;
          justify-content: space-between;
          color: #94A3B8;
          font-size: 11px;
        }

        .subject-card-footer i {
          color: #5EEAD4;
        }

        .subject-card:hover .subject-folder {
          background: rgba(255, 255, 255, 0.2);
          color: #FFFFFF;
        }

        .subject-card:hover .subject-selected {
          color: #FFFFFF;
          border-color: rgba(255, 255, 255, 0.4);
          background: rgba(255, 255, 255, 0.15);
        }

        /* DOCUMENTS */

        .documents-section {
          margin-top: 12px;
        }

        .documents-heading-row {
          display: flex;
          align-items: center;
          gap: 9px;
        }

        .documents-count {
          min-width: 25px;
          height: 22px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          padding: 0 7px;
          border-radius: 20px;
          background: rgba(20, 184, 166, 0.12);
          color: #5EEAD4;
          font-size: 11px;
          font-weight: 600;
        }

        .library-sort-btn {
          border: 1px solid #334155 !important;
          background: #1E293B !important;
          color: #CBD5E1 !important;
          border-radius: 10px !important;
          font-size: 12px !important;
        }

        .library-sort-btn:hover {
          border-color: #14B8A6 !important;
          color: #5EEAD4 !important;
        }

        .library-dropdown {
          background: #1E293B !important;
          border: 1px solid #334155 !important;
          border-radius: 12px !important;
        }

        .library-dropdown .dropdown-item {
          color: #CBD5E1;
          font-size: 13px;
          padding: 9px 13px;
        }

        .library-dropdown .dropdown-item:hover {
          background: #102A35;
          color: #5EEAD4;
        }

        .library-dropdown .dropdown-item.active {
          background: rgba(20, 184, 166, 0.14);
          color: #5EEAD4;
        }

        .document-grid {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
          gap: 17px;
        }

        .document-wrapper {
          min-width: 0;
        }

        .document-wrapper .card {
          height: 190px !important;
          background: linear-gradient(145deg, #1E293B, #102A35) !important;
          border: 1px solid rgba(94, 234, 212, 0.15) !important;
          border-radius: 17px !important;
          transition: all 0.25s ease;
        }

        .document-wrapper .card:hover {
          transform: translateY(-4px);
          border-color: #14B8A6 !important;
          box-shadow: 0 12px 28px rgba(20, 184, 166, 0.12);
        }

        .document-extra-info {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          padding: 9px 4px 0;
          font-size: 11px;
        }

        .document-subject {
          color: #5EEAD4;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          max-width: 70%;
        }

        .document-date {
          color: #94A3B8;
          white-space: nowrap;
        }

        /* EMPTY STATES */

        .library-empty {
          min-height: 280px;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          text-align: center;
          background: #1E293B;
          border: 1px dashed #475569;
          border-radius: 18px;
          padding: 35px;
        }

        .small-empty {
          min-height: 260px;
        }

        .library-empty-icon {
          width: 62px;
          height: 62px;
          display: flex;
          align-items: center;
          justify-content: center;
          border-radius: 17px;
          background: rgba(20, 184, 166, 0.12);
          color: #5EEAD4;
          font-size: 25px;
          margin-bottom: 15px;
        }

        .library-empty h4 {
          color: #F8FAFC;
          font-size: 17px;
          margin-bottom: 6px;
        }

        .library-empty p {
          color: #94A3B8;
          font-size: 13px;
          margin-bottom: 18px;
        }

        .library-primary-btn {
          padding: 10px 17px !important;
          font-size: 13px !important;
        }

        /* LOADING */

        .library-loading {
          min-height: 180px;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 12px;
          color: #94A3B8;
          font-size: 13px;
        }

        .library-loading .spinner-border {
          width: 22px;
          height: 22px;
          color: #14B8A6;
        }

        /* FLOATING BUTTON */

        .library-floating-upload {
          position: fixed;
          right: 30px;
          bottom: 30px;
          width: 58px;
          height: 58px;
          border: 0;
          border-radius: 17px;
          background: #14B8A6;
          color: #0F172A;
          font-size: 20px;
          display: flex;
          align-items: center;
          justify-content: center;
          box-shadow: 0 10px 28px rgba(20, 184, 166, 0.25);
          z-index: 1050;
          transition: all 0.25s ease;
        }

        .library-floating-upload:hover {
          background: #F97316;
          color: #FFFFFF;
          transform: translateY(-4px);
        }

        /* MODALS */

        .library-upload-modal,
        .library-delete-modal {
          background: #0F172A !important;
          color: #F8FAFC;
          border: 1px solid #334155 !important;
          border-radius: 19px !important;
        }

        .library-upload-modal .modal-title,
        .library-delete-modal .modal-title {
          color: #F8FAFC;
          font-size: 19px;
          font-weight: 700;
        }

        .upload-modal-subtitle {
          color: #94A3B8;
          font-size: 12px;
          margin-top: 4px;
        }

        .library-upload-modal .form-label {
          color: #CBD5E1;
          font-size: 13px;
          font-weight: 600;
        }

        .library-upload-modal .form-control {
          height: 45px;
          background: #1E293B !important;
          border: 1px solid #334155 !important;
          color: #F8FAFC !important;
          border-radius: 10px;
          box-shadow: none !important;
        }

        .library-upload-modal .form-control:focus {
          border-color: #14B8A6 !important;
          box-shadow: 0 0 0 3px rgba(20, 184, 166, 0.12) !important;
        }

        .library-upload-modal .form-control::placeholder {
          color: #94A3B8;
        }

        .library-upload-modal .form-text {
          color: #94A3B8;
          font-size: 11px;
        }

        .upload-drop-zone {
          min-height: 190px;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          text-align: center;
          padding: 25px;
          background: #1E293B;
          border: 1px dashed #475569;
          border-radius: 15px;
          cursor: pointer;
          transition: all 0.2s ease;
        }

        .upload-drop-zone:hover,
        .upload-drop-zone-selected {
          border-color: #14B8A6;
          background: #102A35;
        }

        .upload-cloud-icon {
          width: 53px;
          height: 53px;
          display: flex;
          align-items: center;
          justify-content: center;
          border-radius: 15px;
          background: rgba(20, 184, 166, 0.13);
          color: #5EEAD4;
          font-size: 25px;
          margin-bottom: 12px;
        }

        .upload-drop-title {
          color: #F8FAFC;
          font-size: 14px;
          font-weight: 650;
        }

        .upload-drop-text {
          color: #94A3B8;
          font-size: 12px;
          margin-top: 4px;
        }

        .upload-drop-format {
          color: #64748B;
          font-size: 10px;
          margin-top: 8px;
        }

        .upload-selected-icon {
          color: #F97316;
          font-size: 40px;
          margin-bottom: 7px;
        }

        .upload-selected-name {
          max-width: 90%;
          color: #F8FAFC;
          font-size: 13px;
          font-weight: 600;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        .upload-selected-size {
          color: #94A3B8;
          font-size: 11px;
          margin-top: 3px;
        }

        .upload-change-btn {
          margin-top: 10px;
          background: transparent;
          border: 0;
          color: #5EEAD4;
          font-size: 11px;
          font-weight: 600;
          cursor: pointer;
        }

        .upload-change-btn:hover {
          color: #F97316;
        }

        .upload-alert {
          display: flex;
          align-items: center;
          gap: 9px;
          padding: 11px 13px;
          border-radius: 10px;
          font-size: 12px;
          margin-bottom: 17px;
        }

        .upload-alert-error {
          color: #FCA5A5;
          background: rgba(239, 68, 68, 0.08);
          border: 1px solid rgba(239, 68, 68, 0.2);
        }

        .upload-alert-success {
          color: #5EEAD4;
          background: rgba(20, 184, 166, 0.08);
          border: 1px solid rgba(20, 184, 166, 0.2);
        }

        .upload-cancel-btn {
          border: 1px solid #334155 !important;
          background: #1E293B !important;
          color: #CBD5E1 !important;
          border-radius: 10px !important;
          font-size: 12px !important;
        }

        .upload-cancel-btn:hover {
          border-color: #F97316 !important;
          color: #FDBA74 !important;
        }

        .upload-submit-btn {
          padding: 9px 16px !important;
          font-size: 12px !important;
        }

        /* DELETE MODAL */

        .delete-warning-icon {
          width: 55px;
          height: 55px;
          display: flex;
          align-items: center;
          justify-content: center;
          border-radius: 15px;
          background: rgba(249, 115, 22, 0.12);
          color: #F97316;
          font-size: 22px;
          margin-bottom: 15px;
        }

        .library-delete-modal h5 {
          color: #F8FAFC;
          font-size: 17px;
          margin-bottom: 6px;
        }

        .library-delete-modal p {
          color: #94A3B8;
          font-size: 12px;
        }

        .delete-document-info {
          display: flex;
          align-items: center;
          gap: 12px;
          padding: 12px;
          background: #1E293B;
          border: 1px solid #334155;
          border-radius: 11px;
          margin: 15px 0;
        }

        .delete-document-info > i {
          color: #F97316;
          font-size: 24px;
        }

        .delete-document-info div {
          min-width: 0;
          color: #F8FAFC;
          font-size: 12px;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        .delete-document-info small {
          color: #94A3B8;
          font-size: 10px;
        }

        .delete-note {
          color: #94A3B8;
          font-size: 11px;
        }

        .delete-confirm-btn {
          border: 0 !important;
          background: #F97316 !important;
          color: #FFFFFF !important;
          border-radius: 10px !important;
          font-size: 12px !important;
          font-weight: 600 !important;
        }

        .delete-confirm-btn:hover {
          background: #EA580C !important;
        }

        /* RESPONSIVE */

        @media (max-width: 900px) {
          .library-header-inner {
            grid-template-columns: 1fr auto;
            gap: 15px;
            padding: 12px 20px;
          }

          .library-search {
            grid-column: 1 / -1;
            grid-row: 2;
          }

          .library-upload-header-btn {
            grid-column: 2;
            grid-row: 1;
          }

          .library-stats {
            grid-template-columns: 1fr;
          }

          .library-main {
            width: calc(100% - 32px);
            padding-top: 25px;
          }
        }

        @media (max-width: 600px) {
          .library-header-inner {
            padding: 11px 15px;
          }

          .library-subtitle {
            display: none;
          }

          .library-title {
            font-size: 18px;
          }

          .library-brand-icon {
            width: 38px;
            height: 38px;
          }

          .library-upload-header-btn {
            padding: 9px 11px !important;
            font-size: 0 !important;
          }

          .library-upload-header-btn i {
            margin: 0 !important;
            font-size: 16px;
          }

          .library-section-header {
            align-items: flex-start;
          }

          .subject-grid {
            grid-template-columns: repeat(2, minmax(0, 1fr));
          }

          .subject-card {
            padding: 14px;
            min-height: 180px;
          }

          .subject-card-footer {
            left: 14px;
            right: 14px;
          }

          .document-grid {
            grid-template-columns: 1fr;
          }

          .library-floating-upload {
            right: 20px;
            bottom: 20px;
          }
        }

        @media (prefers-reduced-motion: reduce) {
          .library-page *,
          .library-page *::before,
          .library-page *::after {
            transition: none !important;
            animation-duration: 0.01ms !important;
          }
        }

      `}</style>
    </>
  );
}
