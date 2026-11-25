/**
 * Browser storage (IndexedDB). Projects are kept as JSON, the original data
 * files as bytes. Nothing leaves the user's computer.
 */

const DB_NAME = "gpro";
const VERSION = 2;

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("projects")) db.createObjectStore("projects", { keyPath: "id" });
      if (!db.objectStoreNames.contains("files")) db.createObjectStore("files");
      // where each project was last saved as a file (a FileSystemFileHandle)
      if (!db.objectStoreNames.contains("handles")) db.createObjectStore("handles");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opening;
}

async function run<T>(store: string, mode: IDBTransactionMode, action: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const request = action(tx.objectStore(store));
    tx.oncomplete = () => resolve(request.result as T);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export const db = {
  allProjects: <T>() => run<T[]>("projects", "readonly", (s) => s.getAll()),
  getProject: <T>(id: string) => run<T | undefined>("projects", "readonly", (s) => s.get(id)),
  putProject: <T>(project: T) => run<void>("projects", "readwrite", (s) => s.put(project)),
  deleteProject: (id: string) => run<void>("projects", "readwrite", (s) => s.delete(id)),
  getFile: (id: string) => run<Uint8Array | undefined>("files", "readonly", (s) => s.get(id)),
  putFile: (id: string, bytes: Uint8Array) => run<void>("files", "readwrite", (s) => s.put(bytes, id)),
  deleteFile: (id: string) => run<void>("files", "readwrite", (s) => s.delete(id)),
  getHandle: <T>(id: string) => run<T | undefined>("handles", "readonly", (s) => s.get(id)),
  putHandle: <T>(id: string, value: T) => run<void>("handles", "readwrite", (s) => s.put(value, id)),
  deleteHandle: (id: string) => run<void>("handles", "readwrite", (s) => s.delete(id)),
};
