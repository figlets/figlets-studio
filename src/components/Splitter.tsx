// Draggable dividers between panes. Sizes are remembered in this browser; double-click a divider (or press
// Home) to go back to the default; arrow keys move it too.
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";

const KEY = "figlets-studio:layout";

function readAll(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}");
  } catch {
    return {};
  }
}

/**
 * A size (px) remembered under `name`; returns [size, set, reset]. Until the user sets one, the size is
 * `initial()`, recomputed when the window is resized (so a default can depend on the window's size).
 */
export function useStoredSize(name: string, initial: () => number): [number, (v: number) => void, () => void] {
  const [stored, setStored] = useState(() => typeof readAll()[name] === "number");
  const [size, setSize] = useState(() => {
    const v = readAll()[name];
    return typeof v === "number" && Number.isFinite(v) ? v : initial();
  });
  const initialRef = useRef(initial);
  initialRef.current = initial;
  useEffect(() => {
    if (stored) return;
    const on = () => setSize(initialRef.current());
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, [stored]);
  const save = useCallback(
    (v: number) => {
      setStored(true);
      setSize(v);
      try {
        localStorage.setItem(KEY, JSON.stringify({ ...readAll(), [name]: Math.round(v) }));
      } catch {
        /* storage unavailable */
      }
    },
    [name],
  );
  const reset = useCallback(() => {
    setStored(false);
    setSize(initialRef.current());
    try {
      const all = readAll();
      delete all[name];
      localStorage.setItem(KEY, JSON.stringify(all));
    } catch {
      /* storage unavailable */
    }
  }, [name]);
  return [size, save, reset];
}

interface Props {
  /** "x": a vertical bar that resizes widths; "y": a horizontal bar that resizes heights. */
  direction: "x" | "y";
  value: number;
  min: number;
  /** Upper limit, computed when a drag starts (e.g. from the window size). */
  max: () => number;
  onChange: (v: number) => void;
  onReset: () => void;
  /** Dragging right/down shrinks the size instead of growing it (a pane on the right or bottom). */
  invert?: boolean;
  label: string;
  className?: string;
  style?: CSSProperties;
}

export default function Splitter({ direction, value, min, max, onChange, onReset, invert, label, className, style }: Props) {
  const drag = useRef<{ start: number; value: number; max: number } | null>(null);
  const clamp = (v: number, hi: number) => Math.round(Math.min(Math.max(v, min), Math.max(min, hi)));
  const pos = (e: React.PointerEvent) => (direction === "x" ? e.clientX : e.clientY);
  const end = () => {
    drag.current = null;
    document.body.classList.remove("resizing", "resizing-x", "resizing-y");
  };
  return (
    <div
      role="separator"
      aria-orientation={direction === "x" ? "vertical" : "horizontal"}
      aria-label={label}
      aria-valuenow={Math.round(value)}
      aria-valuemin={min}
      tabIndex={0}
      title={`${label}: drag to resize, double-click to reset`}
      className={`splitter splitter-${direction}${className ? ` ${className}` : ""}`}
      style={style}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        drag.current = { start: pos(e), value, max: max() };
        // the preview iframe would otherwise swallow the pointer while it is over it
        document.body.classList.add("resizing", `resizing-${direction}`);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const delta = (pos(e) - d.start) * (invert ? -1 : 1);
        onChange(clamp(d.value + delta, d.max));
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 50 : 10;
        const grow = direction === "x" ? ["ArrowRight"] : ["ArrowDown"];
        const shrink = direction === "x" ? ["ArrowLeft"] : ["ArrowUp"];
        let d = 0;
        if (grow.includes(e.key)) d = step;
        else if (shrink.includes(e.key)) d = -step;
        else if (e.key === "Home") {
          e.preventDefault();
          onReset();
          return;
        } else return;
        e.preventDefault();
        onChange(clamp(value + d * (invert ? -1 : 1), max()));
      }}
    />
  );
}
