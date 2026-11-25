/**
 * UI state that survives leaving a page: which view was open, panel sizes,
 * display settings. Kept in localStorage, per browser.
 *
 *   const [view, setView] = usePersistentState(`gpro.map.${p.id}.view`, "2d");
 *
 * Use a project id in the key for anything that belongs to one project, and a
 * plain key ("gpro.colormap") for preferences shared by all projects.
 */
import { useCallback, useEffect, useRef, useState } from "react";

export function readStored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export function writeStored(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or blocked: the setting just isn't remembered */
  }
}

export function clearStored(...keys: string[]) {
  for (const k of keys) {
    try {
      localStorage.removeItem(k);
    } catch {
      /* ignore */
    }
  }
}

/** useState that reads its first value from localStorage and writes every
 *  change back. When `key` changes (another project), the stored value for the
 *  new key is loaded. */
export function usePersistentState<T>(key: string, fallback: T): [T, (v: T | ((prev: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => readStored(key, fallback));
  const keyRef = useRef(key);
  const fallbackRef = useRef(fallback);
  fallbackRef.current = fallback;

  useEffect(() => {
    if (keyRef.current === key) return;
    keyRef.current = key;
    setValue(readStored(key, fallbackRef.current));
  }, [key]);

  const set = useCallback((v: T | ((prev: T) => T)) => {
    setValue((prev) => {
      const next = typeof v === "function" ? (v as (p: T) => T)(prev) : v;
      writeStored(keyRef.current, next);
      return next;
    });
  }, []);

  return [value, set];
}
