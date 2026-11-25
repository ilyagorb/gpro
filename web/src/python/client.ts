/**
 * Talks to the Python worker. Calls are queued and run one at a time, since
 * Pyodide runs a single interpreter.
 */
import { useSyncExternalStore } from "react";

/** What a failed call rejects with. `step_id` names the pipeline step that raised. */
export interface PythonError {
  error: string;
  traceback?: string;
  step_id?: string;
}

/** A call's answer: JSON metadata plus any NumPy arrays, copied out of Python. */
export interface Result<M> {
  meta: M;
  arrays: ArrayBufferView[];
}

interface Job {
  id: number;
  fn: string;
  args: unknown;
  blobs?: Uint8Array[];
  /** extra Pyodide packages to load first, e.g. ["h5py"] */
  packages?: string[];
  resolve: (r: Result<unknown>) => void;
  reject: (e: unknown) => void;
}

export interface PythonStatus {
  state: "loading" | "ready" | "error";
  text: string;
}

class PythonClient {
  private worker: Worker | null = null;
  private queue: Job[] = [];
  private running: Job | null = null;
  private nextId = 1;
  private statusValue: PythonStatus = { state: "loading", text: "Starting Python…" };
  private listeners = new Set<() => void>();

  start() {
    if (this.worker) return;
    this.worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = (event) => {
      const message = event.data;
      if (message.type === "status") {
        this.statusValue = { state: message.state, text: message.text };
        this.listeners.forEach((l) => l());
        return;
      }
      const job = this.running;
      if (!job || job.id !== message.id) return;
      this.running = null;
      if (message.error) job.reject(message.error as PythonError);
      else job.resolve({ meta: message.meta, arrays: message.arrays });
      this.pump();
    };
  }

  get status() {
    return this.statusValue;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Run `fn` in the bridge module. `blobs` are passed as raw bytes,
   *  `packages` are loaded before the call when it needs them. */
  call<M = unknown>(fn: string, args: unknown = {}, options: { blobs?: Uint8Array[]; packages?: string[] } = {}) {
    this.start();
    return new Promise<Result<M>>((resolve, reject) => {
      this.queue.push({
        id: this.nextId++, fn, args, blobs: options.blobs, packages: options.packages,
        resolve: (r) => resolve(r as Result<M>), reject,
      });
      this.pump();
    });
  }

  private pump() {
    if (this.running || this.queue.length === 0 || !this.worker) return;
    const job = this.queue.shift()!;
    this.running = job;
    this.worker.postMessage({ id: job.id, fn: job.fn, args: job.args, blobs: job.blobs, packages: job.packages });
  }
}

export const python = new PythonClient();

export function usePythonStatus(): PythonStatus {
  return useSyncExternalStore(python.subscribe, () => python.status);
}

/** The message of a failed call, or of any other error. */
export function errorText(error: unknown): string {
  if (error && typeof error === "object" && "error" in error) return String((error as PythonError).error);
  return String(error);
}
