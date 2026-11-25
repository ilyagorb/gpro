import { usePythonStatus } from "../python/client";

/** Python (Pyodide) loads in the background; this says when it is ready. */
export default function PythonStatus() {
  const s = usePythonStatus();
  const color = s.state === "ready" ? "bg-accent" : s.state === "error" ? "bg-danger" : "bg-faint animate-pulse";
  return (
    <span
      className="flex items-center gap-1.5 text-xs text-muted"
      title="Processing runs in Python, inside this browser"
    >
      <span className={`h-1.5 w-1.5 rounded-full ${color}`} />
      {s.text}
    </span>
  );
}
