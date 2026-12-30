import { useCallback, useSyncExternalStore } from "react";

export interface Folder {
  id: string;
  name: string;
  fullPath?: string;
}

let cachedRaw: string | null | undefined = undefined;
let cachedFolder: Folder | null = null;

function getSelectedFolderSnapshot(): Folder | null {
  if (typeof window === "undefined") return null;
  const raw = localStorage.getItem("selectedFolder");
  if (raw === cachedRaw) return cachedFolder;
  cachedRaw = raw;
  if (!raw) {
    cachedFolder = null;
    return null;
  }
  try {
    cachedFolder = JSON.parse(raw) as Folder;
  } catch {
    cachedFolder = null;
  }
  return cachedFolder;
}

function getServerSnapshot(): Folder | null {
  return null;
}

function subscribeSelectedFolder(listener: () => void) {
  if (typeof window === "undefined") return () => {};
  const handleChange = () => listener();
  window.addEventListener("selectedFolderChanged", handleChange);
  window.addEventListener("storage", handleChange);
  return () => {
    window.removeEventListener("selectedFolderChanged", handleChange);
    window.removeEventListener("storage", handleChange);
  };
}

export function useSelectedFolder() {
  const folder = useSyncExternalStore(
    subscribeSelectedFolder,
    getSelectedFolderSnapshot,
    getServerSnapshot
  );

  const setAndSaveFolder = useCallback((newFolder: Folder | null) => {
    if (newFolder) {
      const serialized = JSON.stringify(newFolder);
      localStorage.setItem("selectedFolder", serialized);
      cachedRaw = serialized;
      cachedFolder = newFolder;
    } else {
      localStorage.removeItem("selectedFolder");
      cachedRaw = null;
      cachedFolder = null;
    }
    window.dispatchEvent(new Event("selectedFolderChanged"));
  }, []);

  return [folder, setAndSaveFolder] as const;
}
