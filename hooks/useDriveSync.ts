import { useSyncExternalStore } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import localforage from "localforage";
import * as XLSX from "xlsx";
import Papa from "papaparse";
import { fetchWithSessionRetry } from "@/lib/fetchWithSessionRetry";

interface DriveFile {
  id: string;
  name: string;
  modifiedTime: string;
  mimeType: string;
  size: string;
}

export interface CachedRow {
  _id: string;
  _fileId: string;
  _fileName: string;
  _folderId: string;
  _sheetName?: string;
  [key: string]: unknown;
}

interface SyncState {
  isSyncing: boolean;
  syncProgress: string;
}

const DEFAULT_SYNC_STATE: SyncState = { isSyncing: false, syncProgress: "" };
const syncStateMap = new Map<string, SyncState>();
const syncListeners = new Set<() => void>();

function getFolderSyncState(folderId?: string | null): SyncState {
  if (!folderId) return DEFAULT_SYNC_STATE;
  return syncStateMap.get(folderId) ?? DEFAULT_SYNC_STATE;
}

function setFolderSyncState(folderId: string, next: Partial<SyncState>) {
  const prev = syncStateMap.get(folderId) ?? DEFAULT_SYNC_STATE;
  const updated: SyncState = { ...prev, ...next };
  if (!updated.isSyncing && !updated.syncProgress) {
    syncStateMap.delete(folderId);
  } else {
    syncStateMap.set(folderId, updated);
  }
  syncListeners.forEach((listener) => listener());
}

function subscribeSyncState(listener: () => void) {
  syncListeners.add(listener);
  return () => {
    syncListeners.delete(listener);
  };
}

export function useDriveSync(folderId?: string | null) {
  const queryClient = useQueryClient();
  const { isSyncing, syncProgress } = useSyncExternalStore(
    subscribeSyncState,
    () => getFolderSyncState(folderId),
    () => DEFAULT_SYNC_STATE
  );

  const cacheKey = `driveData_${folderId}`;
  const metadataKey = `driveMetadata_${folderId}`;

  // Fetch local cached data
  const { data: cachedData = [], isLoading: isLoadingCache } = useQuery({
    queryKey: [cacheKey],
    queryFn: async () => {
      if (!folderId) return [];
      const data = await localforage.getItem<CachedRow[]>(cacheKey);
      return data || [];
    },
    enabled: !!folderId,
  });

  // Sync mutation
  const syncMutation = useMutation({
    mutationFn: async () => {
      if (!folderId) return;

      // 동일 폴더 중복 동기화 방지
      if (getFolderSyncState(folderId).isSyncing) return;

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        alert("현재 오프라인 상태입니다. 인터넷 연결을 확인해주세요.");
        return;
      }

      // Cooldown check
      const lastSyncStr = await localforage.getItem<string>(`lastSync_${folderId}`);
      if (lastSyncStr) {
        const lastSyncDate = new Date(lastSyncStr);
        const diffSeconds = (Date.now() - lastSyncDate.getTime()) / 1000;
        if (diffSeconds < 30) {
          alert(`동기화는 30초마다 가능합니다. 잠시 후 다시 시도해 주세요. (${Math.ceil(30 - diffSeconds)}초 남음)`);
          return;
        }
      }

      setFolderSyncState(folderId, { isSyncing: true, syncProgress: "파일 목록 조회 중..." });

      try {
        // 1. Fetch remote file metadata
        const res = await fetchWithSessionRetry(`/api/drive/files?folderId=${encodeURIComponent(folderId)}`, {
          signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) throw new Error("Failed to fetch file list");
        const { files } = (await res.json()) as { files: DriveFile[] };

        // 2. Fetch local metadata
        const localMetadata = (await localforage.getItem<Record<string, string>>(metadataKey)) || {};
        let currentData = (await localforage.getItem<CachedRow[]>(cacheKey)) || [];

        const newMetadata: Record<string, string> = { ...localMetadata };
        let hasChanges = false;
        let abortedOffline = false;
        let failedDownloads = 0;

        for (let i = 0; i < files.length; i++) {
          if (typeof navigator !== "undefined" && !navigator.onLine) {
            console.warn("오프라인 전환 감지: 동기화 작업을 중지합니다.");
            abortedOffline = true;
            break;
          }
          const file = files[i];
          const localModified = localMetadata[file.id];

          // If file is new or modified
          if (!localModified || localModified !== file.modifiedTime) {
            setFolderSyncState(folderId, {
              syncProgress: `다운로드 중... (${i + 1}/${files.length}) ${file.name}`,
            });

            const dlRes = await fetchWithSessionRetry(
              `/api/drive/download?fileId=${encodeURIComponent(file.id)}&mimeType=${encodeURIComponent(file.mimeType)}`,
              {
                signal: AbortSignal.timeout(60000),
              }
            );
            if (!dlRes.ok) {
              console.error(`Failed to download ${file.name}`);
              failedDownloads++;
              continue;
            }

            hasChanges = true;
            const buffer = await dlRes.arrayBuffer();
            let rows: Record<string, unknown>[] = [];

            if (file.mimeType === "text/csv") {
              const text = new TextDecoder().decode(buffer);
              const result = Papa.parse<Record<string, unknown>>(text, { header: true, skipEmptyLines: true });
              rows = result.data.map((r) => ({ ...r, _sheetName: "CSV" }));
            } else {
              // Excel file or Google Sheet exported as Excel
              const workbook = XLSX.read(buffer, { type: "array", cellDates: true });
              for (const sheetName of workbook.SheetNames) {
                const worksheet = workbook.Sheets[sheetName];
                const sheetRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(worksheet, {
                  defval: "",
                  raw: false,
                  dateNF: "yyyy-mm-dd hh:mm:ss",
                });
                rows.push(...sheetRows.map((r) => ({ ...r, _sheetName: sheetName })));
              }
            }

            // Remove old rows for this file
            currentData = currentData.filter((row) => row._fileId !== file.id);

            // Append new rows with metadata
            const timestamp = Date.now();
            const newRows: CachedRow[] = rows.map((row, index) => ({
              ...row,
              _id: `${file.id}_${index}_${timestamp}`,
              _fileId: file.id,
              _fileName: file.name,
              _folderId: folderId,
            }));

            currentData.push(...newRows);
            newMetadata[file.id] = file.modifiedTime;
          }
        }

        // Clean up deleted files from local cache (only when sync wasn't interrupted)
        if (!abortedOffline) {
          const remoteIds = new Set(files.map((f) => f.id));
          const deletedIds = Object.keys(newMetadata).filter((id) => !remoteIds.has(id));
          if (deletedIds.length > 0) {
            hasChanges = true;
            deletedIds.forEach((id) => {
              delete newMetadata[id];
              currentData = currentData.filter((row) => row._fileId !== id);
            });
          }
        }

        // 3. Save changes and always record lastSyncTime on clean completion (including empty/unchanged folders)
        if (hasChanges) {
          setFolderSyncState(folderId, { syncProgress: "로컬 저장소 업데이트 중..." });

          const dataString = JSON.stringify(currentData);
          const sizeInBytes = new Blob([dataString]).size;

          await localforage.setItem(cacheKey, currentData);
          await localforage.setItem(metadataKey, newMetadata);
          await localforage.setItem(`cacheSize_${folderId}`, sizeInBytes);
        } else if (!abortedOffline && !lastSyncStr) {
          // 빈 폴더 최초 동기화 시 초기 캐시 용량(0) 기록
          const existingSize = await localforage.getItem<number>(`cacheSize_${folderId}`);
          if (existingSize === null) {
            await localforage.setItem(`cacheSize_${folderId}`, 0);
          }
        }

        if (!abortedOffline && failedDownloads === 0) {
          await localforage.setItem(`lastSync_${folderId}`, new Date().toISOString());
        }
      } finally {
        setFolderSyncState(folderId, { isSyncing: false, syncProgress: "" });
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [cacheKey] });
      queryClient.invalidateQueries({ queryKey: [`lastSync_${folderId}`] });
      queryClient.invalidateQueries({ queryKey: [`cacheSize_${folderId}`] });
    },
  });

  // Query for last sync time
  const { data: lastSyncTime, isLoading: isLoadingLastSync } = useQuery({
    queryKey: [`lastSync_${folderId}`],
    queryFn: async () => {
      if (!folderId) return null;
      return await localforage.getItem<string>(`lastSync_${folderId}`);
    },
    enabled: !!folderId,
  });

  return {
    cachedData,
    isLoadingCache,
    isSyncing,
    syncProgress,
    lastSyncTime,
    isLoadingLastSync,
    sync: () => syncMutation.mutate(),
  };
}
