import { z } from "zod";

/**
 * Google Drive 파일/폴더 ID 및 "root" 별칭 검증 스키마
 * Drive API q 쿼리 문자열 내 따옴표(') 삽입 등 쿼리 인젝션을 차단합니다.
 */
export const driveIdSchema = z
  .string()
  .min(1)
  .regex(/^[a-zA-Z0-9_-]+$/);

/**
 * googleapis 또는 Google REST API 호출 중 401 Unauthorized 에러 여부를 판별합니다.
 */
export function isGoogleUnauthorizedError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as {
    code?: number | string;
    status?: number;
    response?: { status?: number };
  };
  return (
    err.code === 401 ||
    err.code === "401" ||
    err.status === 401 ||
    err.response?.status === 401
  );
}
