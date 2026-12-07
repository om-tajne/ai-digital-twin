import { FASTAPI_URL } from "../config";
import { authFetch } from "./authFetch";

export const TARGETED_PRACTICE_COUNT = 5;

const STORAGE_KEY = "adt_practice_prefetch_v1";
const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHED_ENTRIES = 12;

const resolvedCache = new Map();
const inflightMap = new Map();
const warmedBatchKeys = new Set();

function normalizeSubject(subject) {
  const s = String(subject || "").trim();
  return s && s.toLowerCase() !== "general" ? s : "";
}

function buildKey(studentId, topic, subject) {
  const sid = String(studentId || "").trim();
  const cleanTopic = String(topic || "").trim().toLowerCase();
  const cleanSubject = normalizeSubject(subject).toLowerCase();
  return `${sid}|${cleanTopic}|${cleanSubject}`;
}

export function buildTargetedGuidelines(topic, subject) {
  const cleanTopic = String(topic || "").trim();
  const cleanSubject = normalizeSubject(subject);
  const label = cleanSubject ? `${cleanTopic} (${cleanSubject})` : cleanTopic;
  return (
    `Targeted practice on "${label}". Every question MUST be about ${cleanTopic} only - ` +
    `do not ask about any other topic. Mix conceptual and application questions to expose gaps.`
  );
}

function readStorageStore() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeStorageStore(store) {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function hasFullPrefetchSet(questions, minCount = TARGETED_PRACTICE_COUNT) {
  return Array.isArray(questions) && questions.length >= Math.max(1, minCount);
}

function saveToCache(key, data, minCount = TARGETED_PRACTICE_COUNT) {
  if (!data || !hasFullPrefetchSet(data.questions, minCount)) return;
  const entry = { data, expiresAt: Date.now() + CACHE_TTL_MS };

  if (resolvedCache.size >= MAX_CACHED_ENTRIES) {
    const oldestKey = resolvedCache.keys().next().value;
    if (oldestKey) resolvedCache.delete(oldestKey);
  }
  resolvedCache.set(key, entry);

  const store = readStorageStore();
  const now = Date.now();
  for (const k of Object.keys(store)) {
    if (!store[k]?.expiresAt || store[k].expiresAt <= now) {
      delete store[k];
    }
  }
  const keys = Object.keys(store);
  if (keys.length >= MAX_CACHED_ENTRIES) {
    delete store[keys[0]];
  }
  store[key] = entry;
  writeStorageStore(store);
}

function deleteFromCache(key) {
  resolvedCache.delete(key);
  const store = readStorageStore();
  if (key in store) {
    delete store[key];
    writeStorageStore(store);
  }
}

export function invalidatePrefetchedPractice(studentId, topic, subject) {
  if (!studentId || !topic) return;
  deleteFromCache(buildKey(studentId, topic, subject));
}

export function getCachedPrefetchedPractice(
  studentId,
  topic,
  subject,
  minCount = TARGETED_PRACTICE_COUNT
) {
  if (!studentId || !topic) return null;
  const key = buildKey(studentId, topic, subject);
  const now = Date.now();

  const memEntry = resolvedCache.get(key);
  if (memEntry) {
    if (memEntry.expiresAt > now && hasFullPrefetchSet(memEntry.data?.questions, minCount)) {
      return memEntry.data;
    }
    resolvedCache.delete(key);
  }

  const store = readStorageStore();
  const stored = store[key];
  if (stored) {
    if (stored.expiresAt > now && hasFullPrefetchSet(stored.data?.questions, minCount)) {
      resolvedCache.set(key, stored);
      return stored.data;
    }
    delete store[key];
    writeStorageStore(store);
  }

  return null;
}

export function clearPracticePrefetchCache() {
  resolvedCache.clear();
  inflightMap.clear();
  warmedBatchKeys.clear();
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("auth:session-cleared", clearPracticePrefetchCache);
  window.addEventListener("auth:expired", clearPracticePrefetchCache);
}

export function warmTopicsInBackend(studentId, items = []) {
  if (!studentId || !Array.isArray(items) || !items.length) return;
  const topics = [];
  const seen = new Set();

  for (const item of items) {
    const topic = String(typeof item === "string" ? item : item?.topic || "").trim();
    const subject = typeof item === "string" ? "" : normalizeSubject(item?.subject);
    if (!topic) continue;
    const dedupeKey = `${topic.toLowerCase()}|${subject.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    topics.push(subject ? { topic, subject } : { topic });
    if (topics.length >= 5) break;
  }

  if (!topics.length) return;
  const batchKey = `topics:${studentId}:${topics.map((t) => t.topic.toLowerCase()).join(",")}`;
  if (warmedBatchKeys.has(batchKey)) return;
  warmedBatchKeys.add(batchKey);

  authFetch(`${FASTAPI_URL}/api/v1/tests/prewarm`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ student_id: studentId, topics }),
  }).catch(() => {});
}

export function warmDocumentsInBackend(studentId, documentIds = []) {
  if (!studentId || !Array.isArray(documentIds) || !documentIds.length) return;
  const ids = [...new Set(documentIds.map((id) => String(id || "").trim()).filter(Boolean))].slice(0, 5);
  if (!ids.length) return;

  const batchKey = `docs:${studentId}:${ids.join(",")}`;
  if (warmedBatchKeys.has(batchKey)) return;
  warmedBatchKeys.add(batchKey);

  authFetch(`${FASTAPI_URL}/api/v1/tests/prewarm`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ student_id: studentId, document_ids: ids }),
  }).catch(() => {});
}

async function fetchTargetedPracticeFromApi({
  studentId,
  topic,
  subject,
  numQuestions = TARGETED_PRACTICE_COUNT,
  cacheOnly = false,
}) {
  const cleanTopic = String(topic || "").trim();
  const cleanSubject = normalizeSubject(subject);
  const response = await authFetch(`${FASTAPI_URL}/api/v1/tests/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      student_id: studentId,
      topic: cleanTopic,
      subject: cleanSubject || undefined,
      num_questions: numQuestions,
      fast_start: true,
      cache_only: cacheOnly,
      guidelines: buildTargetedGuidelines(cleanTopic, cleanSubject),
    }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(
      data?.detail || data?.message || `Practice generation failed: ${response.status}`
    );
  }
  return data;
}

export function prefetchTargetedPractice({
  studentId,
  topic,
  subject,
  numQuestions = TARGETED_PRACTICE_COUNT,
  cacheOnly = false,
}) {
  const cleanTopic = String(topic || "").trim();
  if (!studentId || !cleanTopic) return Promise.resolve(null);

  const cached = getCachedPrefetchedPractice(studentId, cleanTopic, subject, numQuestions);
  if (cached) return Promise.resolve(cached);

  const key = buildKey(studentId, cleanTopic, subject);
  if (inflightMap.has(key)) return inflightMap.get(key);

  if (cacheOnly) {
    return fetchTargetedPracticeFromApi({
      studentId,
      topic: cleanTopic,
      subject,
      numQuestions,
      cacheOnly: true,
    })
      .then((data) => {
        if (hasFullPrefetchSet(data?.questions, numQuestions)) {
          saveToCache(key, data, numQuestions);
          return data;
        }
        return null;
      })
      .catch(() => null);
  }

  const promise = fetchTargetedPracticeFromApi({
    studentId,
    topic: cleanTopic,
    subject,
    numQuestions,
    cacheOnly: false,
  })
    .then((data) => {
      if (hasFullPrefetchSet(data?.questions, numQuestions)) {
        saveToCache(key, data, numQuestions);
        return data;
      }
      return data?.questions?.length ? data : null;
    })
    .catch(() => null)
    .finally(() => {
      inflightMap.delete(key);
    });

  inflightMap.set(key, promise);
  return promise;
}

export async function consumeOrFetchTargetedPractice({
  studentId,
  topic,
  subject,
  numQuestions = TARGETED_PRACTICE_COUNT,
}) {
  const cleanTopic = String(topic || "").trim();
  const key = buildKey(studentId, cleanTopic, subject);

  const cached = getCachedPrefetchedPractice(studentId, cleanTopic, subject, numQuestions);
  if (cached) {
    deleteFromCache(key);
    return cached;
  }

  if (inflightMap.has(key)) {
    const inflightResult = await inflightMap.get(key);
    if (inflightResult && hasFullPrefetchSet(inflightResult.questions, numQuestions)) {
      deleteFromCache(key);
      return inflightResult;
    }
  }

  const data = await fetchTargetedPracticeFromApi({
    studentId,
    topic: cleanTopic,
    subject,
    numQuestions,
  });
  deleteFromCache(key);
  return data;
}
