/// <reference types="vite/client" />

declare module "virtual:python-sources" {
  const sources: Record<string, string>;
  export default sources;
}

declare module "virtual:theory-basics" {
  const pages: { velocity: string; twtt: string };
  export default pages;
}

/** Minimal File System Access API (Chromium), not in every TypeScript lib. */
interface FileSystemWritableFileStreamLike {
  write(data: BlobPart): Promise<void>;
  close(): Promise<void>;
}
interface FileSystemFileHandle {
  queryPermission?(d: { mode: "read" | "readwrite" }): Promise<PermissionState>;
  requestPermission?(d: { mode: "read" | "readwrite" }): Promise<PermissionState>;
}
interface Window {
  showSaveFilePicker?(options?: {
    suggestedName?: string;
    types?: { description?: string; accept: Record<string, string[]> }[];
  }): Promise<FileSystemFileHandle>;
}
