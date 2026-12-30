import type { Session } from "next-auth";
import { getSession } from "next-auth/react";

let isFatalSessionError = false;
let refreshPromise: Promise<Session | null> | null = null;

/**
 * 재로그인 시 치명적 세션 에러 플래그를 초기화합니다.
 */
export function resetFatalSessionError() {
  isFatalSessionError = false;
}

function notifySessionExpired() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("session-expired"));
  }
}

/**
 * 401 Unauthorized 에러 발생 시, 온라인 상태일 때만 세션을 백그라운드에서 다시 불러온(Refresh) 후
 * 투명하게 1회 자동 재시도하는 fetch 래퍼 함수입니다.
 * 병렬 요청 시 중복 getSession() 호출을 방지하고, 치명적 만료 시 강제 로그아웃 대신 인앱 모달 이벤트를 발생시킵니다.
 */
export async function fetchWithSessionRetry(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  let response = await fetch(input, init);

  // 401(Unauthorized) 에러 시 온라인 상태에서만 1회에 한해 세션을 갱신하고 다시 요청
  if (response.status === 401) {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      return response;
    }

    if (isFatalSessionError) {
      notifySessionExpired();
      return response;
    }

    console.warn("401 Unauthorized received. Attempting to refresh session and retry...");

    try {
      // 병렬 API 요청이 동시에 401을 만났을 때 getSession()을 1회만 공유 호출
      if (!refreshPromise) {
        refreshPromise = getSession().finally(() => {
          refreshPromise = null;
        });
      }
      const newSession = await refreshPromise;

      if (!newSession || newSession.error === "RefreshAccessTokenError") {
        isFatalSessionError = true;
        notifySessionExpired();
        return response;
      }

      // 세션 갱신 성공 시 1회 재시도(Retry)
      let retryInit = init;
      if (init?.headers) {
        const headers = new Headers(init.headers);
        if (headers.has("Authorization") && newSession.accessToken) {
          headers.set("Authorization", `Bearer ${newSession.accessToken}`);
          retryInit = { ...init, headers };
        }
      }
      response = await fetch(input, retryInit);

      // 재시도 후에도 401이면 치명적 세션 만료로 판정하고 모달 알림
      if (response.status === 401) {
        isFatalSessionError = true;
        notifySessionExpired();
      }
    } catch (err) {
      console.error("Session refresh error:", err);
    }
  }

  return response;
}
