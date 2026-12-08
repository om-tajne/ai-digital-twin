import { useEffect, useMemo, useRef, useState } from "react";
import { normalizeSubjectLabel } from "../utils/subjectStore";

export default function SubjectSelector({
  value,
  onChange,
  subjects = [],
  onAddSubject,
  disabled = false,
  variant = "light",
  inputId = "subjectInput",
  placeholder = "Select or type a subject (e.g. Operating Systems)",
}) {
  const [open, setOpen] = useState(false);
  const [filterByQuery, setFilterByQuery] = useState(false);
  const [savingNew, setSavingNew] = useState(false);
  const [addedFeedback, setAddedFeedback] = useState("");
  const containerRef = useRef(null);

  const isDark = variant === "dark";
  const normalizedInput = normalizeSubjectLabel(value);
  const normalizedLower = normalizedInput.toLowerCase();

  const exactMatch = useMemo(() => {
    if (!normalizedLower) return null;
    return (
      subjects.find(
        (s) => normalizeSubjectLabel(s).toLowerCase() === normalizedLower
      ) || null
    );
  }, [subjects, normalizedLower]);

  const canAddNew =
    Boolean(normalizedInput) &&
    !exactMatch &&
    normalizedLower !== "general" &&
    normalizedLower !== "uncategorized";

  const visibleSubjects = useMemo(() => {
    if (!filterByQuery || !normalizedLower) {
      return subjects;
    }
    return subjects.filter((s) =>
      normalizeSubjectLabel(s).toLowerCase().includes(normalizedLower)
    );
  }, [subjects, filterByQuery, normalizedLower]);

  useEffect(() => {
    const handleOutsideClick = (event) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target)
      ) {
        setOpen(false);
        setFilterByQuery(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  const handleSelectExisting = (subj) => {
    onChange(subj);
    setFilterByQuery(false);
    setOpen(false);
    setAddedFeedback("");
  };

  const handleAddNew = async () => {
    if (!normalizedInput || savingNew) return;
    if (exactMatch) {
      handleSelectExisting(exactMatch);
      return;
    }
    setSavingNew(true);
    try {
      const savedName = onAddSubject
        ? await onAddSubject(normalizedInput)
        : normalizedInput;
      const finalName = savedName || normalizedInput;
      onChange(finalName);
      setFilterByQuery(false);
      setOpen(false);
      setAddedFeedback(`Added "${finalName}" to your subjects`);
    } finally {
      setSavingNew(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === "Escape") {
      setOpen(false);
      setFilterByQuery(false);
    } else if (e.key === "ArrowDown") {
      setOpen(true);
    } else if (e.key === "Enter" && canAddNew) {
      e.preventDefault();
      handleAddNew();
    }
  };

  const menuBg = isDark ? "#0f172a" : "#ffffff";
  const menuBorder = isDark ? "#334155" : "#cbd5e1";
  const itemColor = isDark ? "#e2e8f0" : "#1e293b";
  const mutedColor = isDark ? "#94a3b8" : "#64748b";
  const activeBg = isDark ? "rgba(56, 189, 248, 0.16)" : "#eff6ff";
  const hoverBg = isDark ? "rgba(148, 163, 184, 0.12)" : "#f8fafc";

  return (
    <div ref={containerRef} className="position-relative">
      <div className="input-group">
        <input
          id={inputId}
          type="text"
          className="form-control"
          placeholder={placeholder}
          value={value}
          onFocus={() => {
            setOpen(true);
          }}
          onChange={(e) => {
            onChange(e.target.value);
            setFilterByQuery(true);
            setOpen(true);
            setAddedFeedback("");
          }}
          onKeyDown={handleKeyDown}
          disabled={disabled}
          autoComplete="off"
          aria-expanded={open}
          aria-autocomplete="list"
          style={
            isDark
              ? {
                  backgroundColor: "#0b1120",
                  borderColor: "#334155",
                  color: "#f8fafc",
                }
              : undefined
          }
        />

        {canAddNew && (
          <button
            type="button"
            className="btn btn-outline-primary fw-semibold"
            onClick={handleAddNew}
            disabled={disabled || savingNew}
            title={`Add "${normalizedInput}" to subjects dropdown`}
          >
            <i className="bi bi-plus-lg me-1" aria-hidden="true" />
            {savingNew ? "Adding..." : "Add"}
          </button>
        )}

        <button
          type="button"
          className={`btn ${isDark ? "btn-outline-secondary" : "btn-outline-secondary"}`}
          onClick={() => {
            if (disabled) return;
            setFilterByQuery(false);
            setOpen((prev) => !prev);
          }}
          disabled={disabled}
          aria-label="Toggle subject dropdown"
          title="Choose from saved subjects"
          style={
            isDark
              ? {
                  backgroundColor: "#162033",
                  borderColor: "#334155",
                  color: "#cbd5e1",
                }
              : undefined
          }
        >
          <i
            className={`bi ${open ? "bi-chevron-up" : "bi-chevron-down"}`}
            aria-hidden="true"
          />
        </button>
      </div>

      {open && !disabled && (
        <div
          role="listbox"
          className="shadow-lg rounded-3 mt-1 py-1 position-absolute w-100"
          style={{
            zIndex: 1055,
            backgroundColor: menuBg,
            border: `1px solid ${menuBorder}`,
            maxHeight: "240px",
            overflowY: "auto",
          }}
        >
          {visibleSubjects.length > 0 ? (
            visibleSubjects.map((subj) => {
              const isSelected =
                normalizeSubjectLabel(subj).toLowerCase() === normalizedLower;
              return (
                <button
                  key={subj}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className="w-100 border-0 text-start px-3 py-2 d-flex align-items-center justify-content-between"
                  style={{
                    backgroundColor: isSelected ? activeBg : "transparent",
                    color: itemColor,
                    fontSize: "0.94rem",
                    cursor: "pointer",
                  }}
                  onMouseEnter={(e) => {
                    if (!isSelected) e.currentTarget.style.backgroundColor = hoverBg;
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.backgroundColor = isSelected
                      ? activeBg
                      : "transparent";
                  }}
                  onClick={() => handleSelectExisting(subj)}
                >
                  <span className="d-flex align-items-center gap-2">
                    <i
                      className="bi bi-folder2"
                      style={{ color: isDark ? "#38bdf8" : "#2563eb" }}
                      aria-hidden="true"
                    />
                    <span className={isSelected ? "fw-semibold" : ""}>
                      {subj}
                    </span>
                  </span>
                  {isSelected && (
                    <i
                      className="bi bi-check-lg"
                      style={{ color: isDark ? "#38bdf8" : "#2563eb" }}
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })
          ) : (
            <div
              className="px-3 py-2 small"
              style={{ color: mutedColor }}
            >
              {subjects.length === 0
                ? "No saved subjects yet — type a subject name above to add one."
                : `No existing subject matches "${normalizedInput}".`}
            </div>
          )}

          {canAddNew && (
            <div
              style={{
                borderTop: `1px solid ${menuBorder}`,
                marginTop: "4px",
                paddingTop: "4px",
              }}
            >
              <button
                type="button"
                className="w-100 border-0 text-start px-3 py-2 d-flex align-items-center gap-2 fw-semibold"
                style={{
                  backgroundColor: "transparent",
                  color: isDark ? "#38bdf8" : "#2563eb",
                  fontSize: "0.94rem",
                  cursor: "pointer",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.backgroundColor = activeBg;
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.backgroundColor = "transparent";
                }}
                onClick={handleAddNew}
                disabled={savingNew}
              >
                <i className="bi bi-plus-circle-fill" aria-hidden="true" />
                <span>Add &quot;{normalizedInput}&quot;</span>
              </button>
            </div>
          )}
        </div>
      )}

      {addedFeedback && (
        <div
          className="small mt-1 d-flex align-items-center gap-1"
          style={{ color: isDark ? "#34d399" : "#15803d" }}
        >
          <i className="bi bi-check-circle-fill" aria-hidden="true" />
          <span>{addedFeedback}</span>
        </div>
      )}
    </div>
  );
}
