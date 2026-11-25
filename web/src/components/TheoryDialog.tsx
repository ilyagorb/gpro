/** A modal with a title and a Markdown page (theory that is not tied to a filter). */

import { X } from "lucide-react";
import { useEffect } from "react";
import { Markdown } from "./Markdown";

export default function TheoryDialog({ title, source, onClose }: { title: string; source: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-8" onClick={onClose}>
      <div className="panel flex max-h-[85vh] w-full max-w-3xl flex-col" role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3 border-b border-line px-5 py-3">
          <h3 className="text-lg font-semibold">{title}</h3>
          <button className="icon-btn ml-auto" title="Close" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="overflow-y-auto px-5 py-4">
          <Markdown source={source} />
        </div>
      </div>
    </div>
  );
}
