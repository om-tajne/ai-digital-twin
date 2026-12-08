const TOKEN_KEY = "access_token";
const USER_KEY = "user";
const STUDENT_ID_KEY = "student_id";
const GUARDIAN_TOKEN_KEY = "guardian_token";
const GUARDIAN_USER_KEY = "guardian_user";

export function getAuthToken() {
  return localStorage.getItem(TOKEN_KEY) || "";
}

export function setAuthToken(token) {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

export function clearStudentSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  localStorage.removeItem(STUDENT_ID_KEY);
  try {
    sessionStorage.removeItem("adt_practice_prefetch_v1");
    window.dispatchEvent(new CustomEvent("auth:session-cleared"));
  } catch {
    // Ignore non-browser test environments
  }
}

export function getAuthHeaders(extraHeaders = {}) {
  const token = getAuthToken();
  if (extraHeaders instanceof Headers) {
    const merged = new Headers(extraHeaders);
    if (token && !merged.has("Authorization")) {
      merged.set("Authorization", `Bearer ${token}`);
    }
    return merged;
  }
  const headers = { ...extraHeaders };
  if (token && !headers.Authorization && !headers.authorization) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export async function authFetch(url, options = {}) {
  const headers = getAuthHeaders(options.headers || {});
  const response = await fetch(url, {
    ...options,
    headers,
  });

  if (response.status === 401 && getAuthToken()) {
    clearStudentSession();
    window.dispatchEvent(new CustomEvent("auth:expired"));
  }

  return response;
}

export async function pollPdfTaskStatus(
  apiBaseUrl,
  taskId,
  { onStatus, intervalMs = 250, timeoutMs = 180000 } = {}
) {
  const startedAt = Date.now();
  const base = apiBaseUrl.replace(/\/+$/, "");
  let pollCount = 0;

  while (Date.now() - startedAt < timeoutMs) {
    const res = await authFetch(`${base}/task-status/${encodeURIComponent(taskId)}`);
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.detail || `Task status check failed (${res.status})`);
    }
    const statusData = await res.json();
    if (typeof onStatus === "function") {
      onStatus(statusData);
    }
    if (statusData.status === "completed") {
      return statusData;
    }
    if (statusData.status === "failed") {
      throw new Error(statusData.error || statusData.message || "PDF processing failed.");
    }
    pollCount += 1;
    const delay = pollCount < 8 ? intervalMs : Math.max(intervalMs, 500);
    await new Promise((resolve) => setTimeout(resolve, delay));
  }

  return { task_id: taskId, status: "queued" };
}

export function getGuardianToken() {
  return localStorage.getItem(GUARDIAN_TOKEN_KEY) || "";
}

export function setGuardianSession(token, guardian) {
  if (token) {
    localStorage.setItem(GUARDIAN_TOKEN_KEY, token);
  } else {
    localStorage.removeItem(GUARDIAN_TOKEN_KEY);
  }
  if (guardian) {
    localStorage.setItem(GUARDIAN_USER_KEY, JSON.stringify(guardian));
  } else {
    localStorage.removeItem(GUARDIAN_USER_KEY);
  }
}

export function getSavedGuardian() {
  try {
    const raw = localStorage.getItem(GUARDIAN_USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    localStorage.removeItem(GUARDIAN_USER_KEY);
    return null;
  }
}

export function clearGuardianSession() {
  localStorage.removeItem(GUARDIAN_TOKEN_KEY);
  localStorage.removeItem(GUARDIAN_USER_KEY);
}

export async function guardianFetch(url, options = {}) {
  const token = getGuardianToken();
  const headers = { ...(options.headers || {}) };
  if (token && !headers.Authorization && !headers.authorization) {
    headers.Authorization = `Bearer ${token}`;
  }
  const response = await fetch(url, {
    ...options,
    headers,
  });

  if (response.status === 401 && token) {
    clearGuardianSession();
    window.dispatchEvent(new CustomEvent("guardian:expired"));
  }

  return response;
}
