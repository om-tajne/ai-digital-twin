import { FASTAPI_URL } from "../config";
import { authFetch } from "./authFetch";

const STORAGE_PREFIX = "adt_student_subjects_v1_";

export function normalizeSubjectLabel(value = "") {
  return String(value || "").replace(/\s+/g, " ").trim();
}

export function isGenericSubject(value = "") {
  const low = normalizeSubjectLabel(value).toLowerCase();
  return !low || low === "general" || low === "uncategorized";
}

export function mergeSubjectLists(...lists) {
  const byLower = new Map();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      const cleaned = normalizeSubjectLabel(raw);
      if (isGenericSubject(cleaned)) continue;
      const key = cleaned.toLowerCase();
      if (!byLower.has(key)) {
        byLower.set(key, cleaned);
      }
    }
  }
  return Array.from(byLower.values()).sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: "base" })
  );
}

export function resolveCanonicalSubjectName(rawName, existingSubjects = []) {
  const cleaned = normalizeSubjectLabel(rawName);
  if (!cleaned) return "";
  const low = cleaned.toLowerCase();
  const match = existingSubjects.find(
    (s) => normalizeSubjectLabel(s).toLowerCase() === low
  );
  return match || cleaned;
}

export function getLocalSubjects(studentId) {
  if (!studentId) return [];
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${studentId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? mergeSubjectLists(parsed) : [];
  } catch {
    return [];
  }
}

export function saveLocalSubjects(studentId, subjects) {
  if (!studentId) return;
  try {
    const merged = mergeSubjectLists(subjects);
    localStorage.setItem(`${STORAGE_PREFIX}${studentId}`, JSON.stringify(merged));
  } catch {
    // Ignore storage quota errors
  }
}

export function removeLocalSubject(studentId, rawName) {
  if (!studentId) return;
  const targetLow = normalizeSubjectLabel(rawName).toLowerCase();
  if (!targetLow) return;
  const current = getLocalSubjects(studentId);
  const filtered = current.filter(
    (s) => normalizeSubjectLabel(s).toLowerCase() !== targetLow
  );
  saveLocalSubjects(studentId, filtered);
}

export async function fetchStudentSubjects(studentId, existingDocuments = []) {
  const docSubjects = (Array.isArray(existingDocuments) ? existingDocuments : [])
    .map((d) => d?.subject)
    .filter(Boolean);
  const localSubjects = getLocalSubjects(studentId);

  if (!studentId) {
    return mergeSubjectLists(docSubjects);
  }

  try {
    const response = await authFetch(
      `${FASTAPI_URL}/api/v1/subjects/${encodeURIComponent(studentId)}`
    );
    if (response.ok) {
      const data = await response.json();
      const serverSubjects = Array.isArray(data?.subjects) ? data.subjects : [];
      const merged = mergeSubjectLists(serverSubjects, docSubjects);
      saveLocalSubjects(studentId, merged);
      return merged;
    }
  } catch {
    // Fall back to documents + localStorage
  }

  const fallback = mergeSubjectLists(docSubjects, localSubjects);
  saveLocalSubjects(studentId, fallback);
  return fallback;
}

export async function saveStudentSubject(studentId, rawName, knownSubjects = []) {
  const cleaned = normalizeSubjectLabel(rawName);
  if (!cleaned) {
    return { subject: "", subjects: mergeSubjectLists(knownSubjects) };
  }

  const localCanonical = resolveCanonicalSubjectName(cleaned, knownSubjects);
  const localMerged = mergeSubjectLists(knownSubjects, getLocalSubjects(studentId), [localCanonical]);
  if (studentId) {
    saveLocalSubjects(studentId, localMerged);
  }

  if (!studentId) {
    return { subject: localCanonical, subjects: localMerged };
  }

  try {
    const response = await authFetch(`${FASTAPI_URL}/api/v1/subjects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        student_id: studentId,
        name: localCanonical,
      }),
    });
    if (response.ok) {
      const data = await response.json();
      const canonical = normalizeSubjectLabel(data?.subject) || localCanonical;
      const merged = mergeSubjectLists(data?.subjects || [], localMerged, [canonical]);
      saveLocalSubjects(studentId, merged);
      return { subject: canonical, subjects: merged };
    }
  } catch {
    // Keep local subject list when backend is temporarily unreachable
  }

  return { subject: localCanonical, subjects: localMerged };
}
