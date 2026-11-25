/** FloatingPanel: a draggable, resizable window, used by the Process workspace
 * and the filter editors.
 *
 * Dragging is bound to the header only, so the radargram canvas keeps its own
 * mouse handling (shift-drag zoom, click-to-pick) untouched.
 *
 * The panel is a controlled component: it never stores its own geometry, it
 * reports moves through onChange so the page can persist the whole layout.
 */

import { GripVertical, X } from "lucide-react";
import { useRef } from "react";

export interface PanelRect {
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
}

/** Height of the header strip, subtracted to give children their usable box. */
export const PANEL_HEADER_H = 34;

interface Props {
  title: string;
  /** Shown in brackets after the title, cut short when long. */
  detail?: string;
  rect: PanelRect;
  minW?: number;
  minH?: number;
  /** Extra controls rendered in the header, left of the close button. */
  controls?: React.ReactNode;
  /** Selected window — the reference for the workspace's arrange actions. */
  active?: boolean;
  /** Extra classes on the panel root (e.g. re-enabling pointer events when the
   *  panel floats inside a pass-through overlay). */
  className?: string;
  onChange: (rect: Partial<PanelRect>) => void;
  onFocus: () => void;
  onClose?: () => void;
  /** Given the usable inner box, so canvases can size themselves exactly. */
  children: (inner: { w: number; h: number }) => React.ReactNode;
}

export default function FloatingPanel({
  title, detail, rect, minW = 260, minH = 140, controls, active, className = "",
  onChange, onFocus, onClose, children,
}: Props) {
  // pointer offset from the rect origin, captured on drag start
  const grab = useRef<{ dx: number; dy: number } | null>(null);
  const resize = useRef<{ x: number; y: number; w: number; h: number } | null>(null);

  function startDrag(e: React.PointerEvent) {
    if (e.button !== 0) return;
    onFocus();
    grab.current = { dx: e.clientX - rect.x, dy: e.clientY - rect.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onDrag(e: React.PointerEvent) {
    if (!grab.current) return;
    onChange({
      x: Math.max(0, e.clientX - grab.current.dx),
      y: Math.max(0, e.clientY - grab.current.dy),
    });
  }

  function endDrag(e: React.PointerEvent) {
    grab.current = null;
    e.currentTarget.releasePointerCapture(e.pointerId);
  }

  function startResize(e: React.PointerEvent) {
    if (e.button !== 0) return;
    e.stopPropagation();
    onFocus();
    resize.current = { x: e.clientX, y: e.clientY, w: rect.w, h: rect.h };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onResize(e: React.PointerEvent) {
    if (!resize.current) return;
    const r = resize.current;
    onChange({
      w: Math.max(minW, r.w + (e.clientX - r.x)),
      h: Math.max(minH, r.h + (e.clientY - r.y)),
    });
  }

  function endResize(e: React.PointerEvent) {
    resize.current = null;
    e.currentTarget.releasePointerCapture(e.pointerId);
  }

  return (
    <div
      className={`panel absolute flex flex-col overflow-hidden shadow-lg shadow-black/50 ${
        active ? "outline outline-1 outline-accent-lo" : ""} ${className}`}
      style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h, zIndex: rect.z }}
      onPointerDown={onFocus}
    >
      <div
        className={`flex shrink-0 cursor-grab items-center gap-2 border-b border-line px-2 select-none active:cursor-grabbing ${
          active ? "bg-raised-hi" : "bg-raised"}`}
        style={{ height: PANEL_HEADER_H }}
        onPointerDown={startDrag}
        onPointerMove={onDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <GripVertical size={14} className="shrink-0 text-faint" aria-label="Drag to move" />
        <span className="text-sm font-medium whitespace-nowrap">{title}</span>
        {detail && (
          <span className="truncate text-sm text-muted" title={detail}>
            [{detail}]
          </span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-1.5" onPointerDown={(e) => e.stopPropagation()}>
          {controls}
          {onClose && (
            <button className="icon-btn hover:text-danger" title="Close window" onClick={onClose}><X size={16} /></button>
          )}
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-hidden">{children({ w: rect.w, h: rect.h - PANEL_HEADER_H })}</div>

      <ResizeCorner onPointerDown={startResize} onPointerMove={onResize} onPointerUp={endResize} onPointerCancel={endResize} />
    </div>
  );
}

/** The diagonal grip in the bottom-right corner of a resizable box. Place it
 *  inside a positioned (relative/absolute) element. */
export function ResizeCorner({ title = "Drag to resize", ...handlers }: {
  title?: string;
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerMove?: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerUp?: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerCancel?: (e: React.PointerEvent<HTMLDivElement>) => void;
  onDoubleClick?: () => void;
}) {
  return (
    <div className="absolute right-0 bottom-0 z-10 h-4 w-4 cursor-nwse-resize touch-none" title={title} {...handlers}>
      <svg viewBox="0 0 16 16" className="h-4 w-4">
        <path d="M15 6 L6 15 M15 11 L11 15" stroke="#6c6457" strokeWidth="1.4" fill="none" />
      </svg>
    </div>
  );
}
