
import React, {
  useState,
  useRef,
  useCallback,
  useEffect,
} from "react";

import {
  FileText,
  Upload,
  X,
  CheckCircle2,
  AlertCircle,
  Paperclip,
} from "lucide-react";

import {
  uploadPdfDocument,
  getTaskStatus,
} from "./services/api";

const MAX_SIZE_DEFAULT = 25;

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;

  const kb = bytes / 1024;

  if (kb < 1024) return `${kb.toFixed(0)} KB`;

  return `${(kb / 1024).toFixed(1)} MB`;
}

function isPdf(file) {
  return (
    file.type === "application/pdf" ||
    file.name.toLowerCase().endsWith(".pdf")
  );
}

let idCounter = 0;

function nextId() {
  idCounter += 1;
  return `file-${idCounter}-${Date.now()}`;
}

export default function PdfSubmissionUpload({
  onFilesReady,
  maxSizeMB = MAX_SIZE_DEFAULT,
  multiple = true,
}) {
  const [items, setItems] = useState([]);
  const [isDragging, setIsDragging] = useState(false);

  const dragCounter = useRef(0);
  const inputRef = useRef(null);

  const pollingIntervals = useRef(new Map());

  /* Upload and background task polling */

  useEffect(() => {
    const pending = items.filter(
      (item) =>
        item.status === "uploading" &&
        !item.startedUpload
    );

    if (!pending.length) return;

    pending.forEach(async (item) => {
      setItems((prev) =>
        prev.map((p) =>
          p.id === item.id
            ? {
                ...p,
                startedUpload: true,
                progress: 20,
              }
            : p
        )
      );

      try {
        const uploadRes = await uploadPdfDocument(item.file);

        if (
          uploadRes.status === "queued" ||
          uploadRes.status === "success"
        ) {
          const taskId = uploadRes.task_id;

          setItems((prev) =>
            prev.map((p) =>
              p.id === item.id
                ? {
                    ...p,
                    progress: 60,
                    taskId,
                  }
                : p
            )
          );

          if (
            taskId === "inline-complete" ||
            uploadRes.status === "success"
          ) {
            setItems((prev) =>
              prev.map((p) =>
                p.id === item.id
                  ? {
                      ...p,
                      progress: 100,
                      status: "done",
                    }
                  : p
              )
            );

            return;
          }

          const interval = setInterval(async () => {
            try {
              const statusRes = await getTaskStatus(taskId);

              if (
                statusRes.status === "SUCCESS" ||
                statusRes.status === "SUCCESSFUL"
              ) {
                clearInterval(interval);
                pollingIntervals.current.delete(item.id);

                setItems((prev) =>
                  prev.map((p) =>
                    p.id === item.id
                      ? {
                          ...p,
                          progress: 100,
                          status: "done",
                        }
                      : p
                  )
                );
              } else if (
                statusRes.status === "FAILURE"
              ) {
                clearInterval(interval);
                pollingIntervals.current.delete(item.id);

                setItems((prev) =>
                  prev.map((p) =>
                    p.id === item.id
                      ? {
                          ...p,
                          status: "error",
                          error:
                            statusRes.error ||
                            "Background processing failed.",
                        }
                      : p
                  )
                );
              }
            } catch (err) {
              console.error(
                "Task status polling failed:",
                err
              );
            }
          }, 1500);

          pollingIntervals.current.set(
            item.id,
            interval
          );
        } else {
          setItems((prev) =>
            prev.map((p) =>
              p.id === item.id
                ? {
                    ...p,
                    status: "error",
                    error:
                      uploadRes.message ||
                      "Failed to upload PDF.",
                  }
                : p
            )
          );
        }
      } catch (err) {
        setItems((prev) =>
          prev.map((p) =>
            p.id === item.id
              ? {
                  ...p,
                  status: "error",
                  error: err.message,
                }
              : p
          )
        );
      }
    });
  }, [items]);

  /* Cleanup polling intervals */

  useEffect(() => {
    return () => {
      pollingIntervals.current.forEach((interval) => {
        clearInterval(interval);
      });

      pollingIntervals.current.clear();
    };
  }, []);

  /* Notify parent when completed files change */

  useEffect(() => {
    if (onFilesReady) {
      onFilesReady(
        items
          .filter((item) => item.status === "done")
          .map((item) => item.file)
      );
    }
  }, [items, onFilesReady]);

  /* Validate and add files */

  const addFiles = useCallback(
    (fileList) => {
      const incoming = Array.from(fileList);

      const validated = incoming.map((file) => {
        if (!isPdf(file)) {
          return {
            id: nextId(),
            file,
            status: "error",
            progress: 0,
            error: "Only PDF files are accepted.",
          };
        }

        if (file.size > maxSizeMB * 1024 * 1024) {
          return {
            id: nextId(),
            file,
            status: "error",
            progress: 0,
            error: `File is over the ${maxSizeMB} MB limit.`,
          };
        }

        return {
          id: nextId(),
          file,
          status: "uploading",
          progress: 0,
          error: null,
        };
      });

      setItems((prev) => {
        const base = multiple ? prev : [];
        return [...base, ...validated];
      });
    },
    [maxSizeMB, multiple]
  );

  /* Drag and drop */

  const onDrop = useCallback(
    (e) => {
      e.preventDefault();
      e.stopPropagation();

      dragCounter.current = 0;
      setIsDragging(false);

      if (e.dataTransfer?.files?.length) {
        addFiles(e.dataTransfer.files);
      }
    },
    [addFiles]
  );

  const onDragEnter = useCallback((e) => {
    e.preventDefault();
    e.stopPropagation();

    dragCounter.current += 1;
    setIsDragging(true);
  }, []);

  const onDragLeave = useCallback((e) => {
    e.preventDefault();
    e.stopPropagation();

    dragCounter.current -= 1;

    if (dragCounter.current <= 0) {
      dragCounter.current = 0;
      setIsDragging(false);
    }
  }, []);

  const onDragOver = useCallback((e) => {
    e.preventDefault();
    e.stopPropagation();
  }, []);

  /* Remove file */

  const removeItem = (id) => {
    const interval = pollingIntervals.current.get(id);

    if (interval) {
      clearInterval(interval);
      pollingIntervals.current.delete(id);
    }

    setItems((prev) =>
      prev.filter((item) => item.id !== id)
    );
  };

  const openPicker = () => {
    inputRef.current?.click();
  };

  return (
    <div className="pdf-upload-wrap">
      <style>{css}</style>

      {/* HEADER */}

      <div className="upload-header">
        <span className="upload-eyebrow">
          Assignment Submission
        </span>

        <h2 className="upload-title">
          Turn in your <span>PDF</span>
        </h2>

        <p className="upload-subtitle">
          Drop your file in the upload area below,
          or click to browse. Only PDF files are accepted,
          up to {maxSizeMB} MB each.
        </p>
      </div>

      {/* DROPZONE */}

      <div
        role="button"
        tabIndex={0}
        aria-label="Upload PDF, drop a file here or press Enter to browse"
        onClick={openPicker}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openPicker();
          }
        }}
        onDrop={onDrop}
        onDragEnter={onDragEnter}
        onDragLeave={onDragLeave}
        onDragOver={onDragOver}
        className={`dropzone ${
          isDragging ? "dropzone-active" : ""
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf,.pdf"
          multiple={multiple}
          onChange={(e) => {
            if (e.target.files?.length) {
              addFiles(e.target.files);
            }

            e.target.value = "";
          }}
          className="hidden-input"
        />

        <div className="folder-tab">
          <Paperclip size={18} />
        </div>

        <div className="dropzone-inner">
          <div className="upload-icon">
            <Upload size={28} />
          </div>

          <p className="dropzone-text">
            {isDragging
              ? "Release to add your PDF"
              : "Drag your PDF here"}
          </p>

          <p className="dropzone-subtext">
            or click to choose a file
          </p>

          <span className="upload-format">
            <FileText size={13} />
            PDF files only · Maximum {maxSizeMB} MB
          </span>
        </div>
      </div>

      {/* FILE LIST */}

      {items.length > 0 && (
        <div className="upload-files-section">
          <div className="files-heading">
            <h3>Selected Files</h3>

            <span className="file-count">
              {items.length}{" "}
              {items.length === 1 ? "file" : "files"}
            </span>
          </div>

          <ul
            className="upload-file-list"
            aria-label="Selected files"
          >
            {items.map((it) => (
              <li
                key={it.id}
                className="file-card"
              >
                <div className="file-icon">
                  <FileText size={20} />
                </div>

                <div className="file-info">
                  <div className="file-name-row">
                    <span
                      className="file-name"
                      title={it.file.name}
                    >
                      {it.file.name}
                    </span>

                    <span className="file-size">
                      {formatBytes(it.file.size)}
                    </span>
                  </div>

                  {it.status === "uploading" && (
                    <>
                      <div className="progress-track">
                        <div
                          className="progress-fill"
                          style={{
                            width: `${it.progress}%`,
                          }}
                        />
                      </div>

                      <span className="status-uploading">
                        Uploading / Processing...
                      </span>
                    </>
                  )}

                  {it.status === "done" && (
                    <div className="status-row">
                      <CheckCircle2 size={14} />
                      <span className="status-done">
                        Received successfully
                      </span>
                    </div>
                  )}

                  {it.status === "error" && (
                    <div className="status-row">
                      <AlertCircle size={14} />
                      <span className="status-error">
                        {it.error}
                      </span>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => removeItem(it.id)}
                  aria-label={`Remove ${it.file.name}`}
                  className="remove-btn"
                >
                  <X size={16} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/* NAVY + TEAL + ORANGE THEME */

const css = `
  .pdf-upload-wrap {
    --upload-bg: #0F172A;
    --upload-panel: #1E293B;
    --upload-raised: #243449;
    --upload-border: rgba(148, 163, 184, 0.22);
    --upload-text: #F8FAFC;
    --upload-muted: #94A3B8;
    --upload-teal: #14B8A6;
    --upload-light: #5EEAD4;
    --upload-orange: #F97316;

    width: 100%;
    max-width: 560px;
    margin: 0 auto;
    font-family: Inter, system-ui, sans-serif;
    color: var(--upload-text);
  }

  .pdf-upload-wrap * {
    box-sizing: border-box;
  }

  .upload-header {
    margin-bottom: 22px;
  }

  .upload-eyebrow {
    display: block;
    font-size: 11px;
    letter-spacing: 0.15em;
    text-transform: uppercase;
    color: var(--upload-light);
    font-weight: 700;
    margin-bottom: 8px;
  }

  .upload-title {
    font-size: clamp(24px, 4vw, 30px);
    font-weight: 700;
    margin: 0 0 8px;
    color: var(--upload-text);
  }

  .upload-title span {
    color: var(--upload-teal);
  }

  .upload-subtitle {
    margin: 0;
    font-size: 14px;
    line-height: 1.6;
    color: var(--upload-muted);
    max-width: 460px;
  }

  /* Dropzone */

  .dropzone {
    position: relative;
    background:
      linear-gradient(145deg, #1E293B, #172B3B);
    border: 2px dashed rgba(20, 184, 166, 0.5);
    border-radius: 16px;
    padding: 42px 24px 30px;
    text-align: center;
    cursor: pointer;
    transition:
      background 0.2s ease,
      border-color 0.2s ease,
      transform 0.2s ease,
      box-shadow 0.2s ease;
  }

  .dropzone:hover {
    border-color: var(--upload-light);
    background: #243B4B;
    box-shadow: 0 8px 24px rgba(20, 184, 166, 0.1);
  }

  .dropzone-active {
    background: rgba(20, 184, 166, 0.12);
    border-color: var(--upload-orange);
    border-style: solid;
    transform: scale(1.01);
    box-shadow: 0 0 0 4px rgba(249, 115, 22, 0.08);
  }

  .dropzone:focus-visible {
    outline: 3px solid var(--upload-orange);
    outline-offset: 4px;
  }

  .hidden-input {
    display: none;
  }

  .folder-tab {
    position: absolute;
    top: -13px;
    left: 26px;
    background: #0F766E;
    color: #F8FAFC;
    border: 1px solid var(--upload-teal);
    border-bottom: none;
    border-radius: 7px 7px 0 0;
    padding: 6px 12px 4px;
    display: flex;
    align-items: center;
  }

  .dropzone-inner {
    display: flex;
    flex-direction: column;
    align-items: center;
  }

  .upload-icon {
    width: 58px;
    height: 58px;
    border-radius: 16px;
    background: rgba(20, 184, 166, 0.13);
    border: 1px solid rgba(94, 234, 212, 0.25);
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--upload-light);
    margin-bottom: 14px;
    transition: 0.2s ease;
  }

  .dropzone:hover .upload-icon {
    background: rgba(20, 184, 166, 0.22);
    transform: translateY(-2px);
  }

  .dropzone-active .upload-icon {
    color: var(--upload-orange);
    border-color: var(--upload-orange);
  }

  .dropzone-text {
    font-size: 16px;
    font-weight: 700;
    margin: 0 0 5px;
    color: var(--upload-text);
  }

  .dropzone-subtext {
    font-size: 13px;
    margin: 0;
    color: var(--upload-muted);
  }

  .upload-format {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-top: 18px;
    padding: 6px 11px;
    border-radius: 999px;
    background: rgba(148, 163, 184, 0.09);
    color: var(--upload-muted);
    font-size: 11px;
  }

  /* File list */

  .upload-files-section {
    margin-top: 24px;
  }

  .files-heading {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    margin-bottom: 12px;
  }

  .files-heading h3 {
    font-size: 15px;
    font-weight: 700;
    color: var(--upload-text);
    margin: 0;
  }

  .file-count {
    font-size: 11px;
    color: var(--upload-light);
    background: rgba(20, 184, 166, 0.12);
    border: 1px solid rgba(20, 184, 166, 0.2);
    border-radius: 999px;
    padding: 5px 10px;
  }

  .upload-file-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .file-card {
    display: flex;
    align-items: center;
    gap: 12px;
    background: linear-gradient(145deg, #1E293B, #192B3B);
    border: 1px solid var(--upload-border);
    border-radius: 12px;
    padding: 12px;
    transition:
      border-color 0.2s ease,
      transform 0.2s ease,
      background 0.2s ease;
    animation: uploadSlideIn 0.28s ease-out;
  }

  .file-card:hover {
    border-color: rgba(20, 184, 166, 0.5);
    background: var(--upload-raised);
    transform: translateY(-2px);
  }

  .file-icon {
    flex-shrink: 0;
    width: 40px;
    height: 40px;
    border-radius: 10px;
    background: rgba(20, 184, 166, 0.13);
    color: var(--upload-light);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .file-info {
    flex: 1;
    min-width: 0;
  }

  .file-name-row {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    align-items: baseline;
  }

  .file-name {
    font-size: 13px;
    font-weight: 600;
    color: var(--upload-text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .file-size {
    font-size: 11px;
    color: var(--upload-muted);
    flex-shrink: 0;
  }

  /* Progress */

  .progress-track {
    margin-top: 9px;
    height: 5px;
    border-radius: 10px;
    background: rgba(148, 163, 184, 0.15);
    overflow: hidden;
  }

  .progress-fill {
    height: 100%;
    background: linear-gradient(
      90deg,
      var(--upload-teal),
      var(--upload-light)
    );
    border-radius: 10px;
    transition: width 0.3s ease;
  }

  .status-uploading {
    display: block;
    margin-top: 5px;
    font-size: 11px;
    color: var(--upload-muted);
  }

  .status-row {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 7px;
  }

  .status-done {
    font-size: 12px;
    color: var(--upload-light);
    font-weight: 600;
  }

  .status-row:has(.status-done) svg {
    color: var(--upload-teal);
  }

  .status-error {
    font-size: 12px;
    color: #FDA4AF;
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .status-row:has(.status-error) svg {
    color: #FB7185;
    flex-shrink: 0;
  }

  /* Remove button */

  .remove-btn {
    flex-shrink: 0;
    border: 1px solid transparent;
    background: transparent;
    color: var(--upload-muted);
    cursor: pointer;
    padding: 7px;
    border-radius: 8px;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: 0.2s ease;
  }

  .remove-btn:hover {
    background: rgba(249, 115, 22, 0.14);
    border-color: rgba(249, 115, 22, 0.3);
    color: #FDBA74;
  }

  .remove-btn:focus-visible {
    outline: 2px solid var(--upload-orange);
    outline-offset: 2px;
  }

  @keyframes uploadSlideIn {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  @media (max-width: 480px) {
    .dropzone {
      padding: 36px 16px 24px;
    }

    .file-card {
      gap: 9px;
      padding: 10px;
    }

    .file-name-row {
      flex-direction: column;
      align-items: flex-start;
      gap: 3px;
    }

    .file-size {
      font-size: 10px;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .file-card {
      animation: none;
    }

    .dropzone,
    .upload-icon,
    .progress-fill,
    .file-card {
      transition: none;
    }
  }
`;
