import { useState, useEffect, useCallback } from "react";
import { AuthContext } from "./AuthContext";
import { FASTAPI_API_URL } from "../config";
import {
  authFetch,
  clearStudentSession,
  getAuthToken,
  setAuthToken,
} from "../utils/authFetch";

function readInitialSession() {
  try {
    const saved = localStorage.getItem("user");
    const savedToken = getAuthToken();
    if (!saved || !savedToken) {
      // Clear stale pre-JWT student session cleanly so protected APIs never 401-loop
      if (saved && !savedToken) {
        clearStudentSession();
      }
      return { user: null, token: "" };
    }
    return { user: JSON.parse(saved), token: savedToken };
  } catch {
    clearStudentSession();
    return { user: null, token: "" };
  }
}

export const AuthProvider = ({ children }) => {
  const initialSession = readInitialSession();
  const [user, setUser] = useState(initialSession.user);
  const [token, setToken] = useState(initialSession.token);

  const persistSession = useCallback((nextUser, nextToken) => {
    if (nextToken !== undefined) {
      setAuthToken(nextToken);
      setToken(nextToken || "");
    }
    if (nextUser) {
      const normalized = {
        ...nextUser,
        student_id: nextUser.student_id || nextUser.id || "",
        is_pro: Boolean(nextUser.is_pro),
      };
      setUser(normalized);
      localStorage.setItem("user", JSON.stringify(normalized));
      if (normalized.student_id) {
        localStorage.setItem("student_id", String(normalized.student_id));
      }
      return normalized;
    }
    setUser(null);
    localStorage.removeItem("user");
    localStorage.removeItem("student_id");
    return null;
  }, []);

  const updateUser = useCallback((patch) => {
    setUser((prev) => {
      if (!prev && !patch) return null;
      const merged = {
        ...(prev || {}),
        ...(typeof patch === "function" ? patch(prev) : patch),
      };
      merged.is_pro = Boolean(merged.is_pro);
      localStorage.setItem("user", JSON.stringify(merged));
      if (merged.student_id) {
        localStorage.setItem("student_id", String(merged.student_id));
      }
      return merged;
    });
  }, []);

  const refreshUser = useCallback(async () => {
    if (!getAuthToken()) return null;
    try {
      const res = await authFetch(`${FASTAPI_API_URL}/me`);
      if (!res.ok) return null;
      const data = await res.json();
      if (data && data.student_id) {
        return persistSession(data, getAuthToken());
      }
      return null;
    } catch {
      return null;
    }
  }, [persistSession]);

  useEffect(() => {
    const handleExpired = () => {
      setUser(null);
      setToken("");
    };
    window.addEventListener("auth:expired", handleExpired);
    return () => window.removeEventListener("auth:expired", handleExpired);
  }, []);

  useEffect(() => {
    if (!token) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const res = await authFetch(`${FASTAPI_API_URL}/me`);
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (!cancelled && data && data.student_id) {
          persistSession(data, getAuthToken());
        }
      } catch {
        // Ignore background refresh failures
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token, persistSession]);

  const login = async (email, password) => {
    try {
      const res = await fetch(`${FASTAPI_API_URL}/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email,
          password,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        return {
          success: false,
          error: data.detail || data.error || "Login failed",
        };
      }

      if (data.success && data.user) {
        const savedUser = persistSession(data.user, data.access_token || "");
        return {
          success: true,
          user: savedUser,
        };
      }

      return {
        success: false,
        error: data.detail || data.error || "Login failed",
      };
    } catch (error) {
      console.error("Login error:", error);

      return {
        success: false,
        error: "Unable to connect to server",
      };
    }
  };

  const signup = async (studentData) => {
    try {
      const res = await fetch(`${FASTAPI_API_URL}/students`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(studentData),
      });

      const data = await res.json();

      if (!res.ok) {
        return {
          success: false,
          error: data.detail || data.error || "Signup failed",
        };
      }

      const rawUser = data.user || (data.student_id ? data : null);
      if (rawUser && (rawUser.student_id || data.student_id)) {
        const savedUser = persistSession(
          {
            ...rawUser,
            student_id: rawUser.student_id || data.student_id,
          },
          data.access_token || ""
        );
        return {
          success: true,
          user: savedUser,
        };
      }

      return {
        success: false,
        error: data.detail || data.error || "Signup failed",
      };
    } catch (error) {
      console.error("Signup error:", error);

      return {
        success: false,
        error: "Unable to connect to server",
      };
    }
  };

  const logout = () => {
    clearStudentSession();
    setUser(null);
    setToken("");
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        login,
        signup,
        logout,
        updateUser,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};
