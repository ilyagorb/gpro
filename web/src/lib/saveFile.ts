/**
 * Saving a project to a .gpro.zip file on disk.
 *
 * Chromium browsers can keep a handle to the file, so later saves overwrite
 * it without asking again. The handle lives in IndexedDB next to the project.
 * Other browsers download the zip instead.
 */

import { api, download } from "./api";
import { db } from "./db";

export interface SaveRecord {
  handle?: FileSystemFileHandle;
  /** file name shown in tooltips */
  fileName: string;
  /** wall-clock time of the save */
  savedAt: string;
  /** the project's updated_at that this file contains */
  projectUpdatedAt: string;
}

export const canPickFile = () => typeof window !== "undefined" && typeof window.showSaveFilePicker === "function";

export const getSaveRecord = (pid: string) => db.getHandle<SaveRecord>(pid).catch(() => undefined);

const safeName = (name: string) => (name.replace(/[\\/:*?"<>|]+/g, "_").trim() || "project") + ".gpro.zip";

/** Write the project to its file. Returns the new record, or null if the user cancelled.
 *  Call from a click handler: permission prompts need a user gesture. */
export async function saveProject(pid: string, name: string, asNew = false): Promise<SaveRecord | null> {
  const previous = await getSaveRecord(pid);
  let handle = previous?.handle;

  if (canPickFile()) {
    if (handle && !asNew) {
      try {
        let perm = await handle.queryPermission?.({ mode: "readwrite" });
        if (perm !== "granted") perm = await handle.requestPermission?.({ mode: "readwrite" });
        if (perm !== "granted") handle = undefined;
      } catch {
        handle = undefined;
      }
    }
    if (!handle || asNew) {
      try {
        handle = await window.showSaveFilePicker!({
          suggestedName: safeName(name),
          types: [{ description: "GPRo project", accept: { "application/zip": [".zip"] } }],
        });
      } catch (e) {
        if ((e as DOMException)?.name === "AbortError") return null;
        throw e;
      }
    }
  }

  // note the version before reading, so a change made meanwhile still counts as unsaved
  const updatedAt = (await api.getProject(pid)).updated_at;
  const bytes = await api.projectFile(pid);

  let record: SaveRecord;
  if (handle) {
    const stream = await (handle as unknown as {
      createWritable(): Promise<FileSystemWritableFileStreamLike>;
    }).createWritable();
    await stream.write(bytes as BlobPart);
    await stream.close();
    record = { handle, fileName: handle.name, savedAt: new Date().toISOString(), projectUpdatedAt: updatedAt };
  } else {
    const fileName = safeName(name);
    download(fileName, bytes as BlobPart, "application/zip");
    record = { fileName, savedAt: new Date().toISOString(), projectUpdatedAt: updatedAt };
  }
  await db.putHandle(pid, record).catch(() => {});
  return record;
}
