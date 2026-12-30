"use client";

import { useSyncExternalStore } from "react";

let currentIsOnline =
  typeof window !== "undefined" ? navigator.onLine : true;
const listeners = new Set<() => void>();
let cleanupListeners: (() => void) | null = null;
let pendingCheck: Promise<boolean> | null = null;

function setOnlineState(next: boolean) {
  if (currentIsOnline !== next) {
    currentIsOnline = next;
    listeners.forEach((listener) => listener());
  }
}

export async function checkRealNetwork(): Promise<boolean> {
  if (typeof window === "undefined") return false;

  // 1차: navigator.onLine으로 0초 심검(Zero-Latency)하여 오프라인 감지 시 즉시 차단
  if (!navigator.onLine) {
    setOnlineState(false);
    return false;
  }

  // 동시 다발적인 핑 요청을 하나로 병합 (Single-Flight)
  if (pendingCheck) return pendingCheck;

  pendingCheck = (async () => {
    try {
      // 2차: 서비스 워커 200 위조 캐시를 회피하기 위해 극소 정적 파일로 HEAD + no-store 능동 핑
      const res = await fetch(`/manifest.webmanifest?_t=${Date.now()}`, {
        method: "HEAD",
        cache: "no-store",
        signal: AbortSignal.timeout(1200),
      });

      const online = res.ok || res.status === 304;
      setOnlineState(online);
      return online;
    } catch {
      // 타임아웃(1.2초 초과) 또는 실제 통신 장애 발생 시 즉시 오프라인 전환
      setOnlineState(false);
      return false;
    } finally {
      pendingCheck = null;
    }
  })();

  return pendingCheck;
}

function startMonitoring() {
  if (typeof window === "undefined" || cleanupListeners) return;

  // 마운트 시 동기적 0초 심검 및 능동 회선 실증
  setOnlineState(navigator.onLine);
  void checkRealNetwork();

  const handleOnline = () => {
    void checkRealNetwork();
  };
  const handleOffline = () => {
    setOnlineState(false);
  };
  const handleFocus = () => {
    void checkRealNetwork();
  };

  window.addEventListener("online", handleOnline);
  window.addEventListener("offline", handleOffline);
  window.addEventListener("focus", handleFocus);

  // 화면 활성화 시 15초 주기 실시간 능동 판독 (앱 전역에서 단일 타이머만 유지)
  const interval = setInterval(() => {
    if (document.visibilityState === "visible") {
      void checkRealNetwork();
    }
  }, 15000);

  cleanupListeners = () => {
    window.removeEventListener("online", handleOnline);
    window.removeEventListener("offline", handleOffline);
    window.removeEventListener("focus", handleFocus);
    clearInterval(interval);
    cleanupListeners = null;
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    startMonitoring();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && cleanupListeners) {
      cleanupListeners();
    }
  };
}

function getSnapshot() {
  return currentIsOnline;
}

function getServerSnapshot() {
  return true;
}

export function useNetworkStatus() {
  const isOnline = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return { isOnline, checkRealNetwork };
}
