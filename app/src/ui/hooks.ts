import { useEffect, useRef, useState } from "react";

export function useMediaQuery(query: string): boolean {
  const get = () => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia(query).matches : false);
  const [matches, setMatches] = useState(get);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const on = () => setMatches(mql.matches);
    on();
    mql.addEventListener("change", on);
    return () => mql.removeEventListener("change", on);
  }, [query]);
  return matches;
}

/** Keeps the last non-null value for `ms` after it goes away, flagged as leaving, so it can fade out in place. */
export function useLingering<T>(value: T | null, ms: number): { value: T | null; leaving: boolean } {
  const last = useRef<T | null>(null);
  const [gone, setGone] = useState(true);
  const present = value !== null;
  if (present) last.current = value;
  useEffect(() => {
    if (present) {
      setGone(false);
      return;
    }
    const t = window.setTimeout(() => setGone(true), ms);
    return () => window.clearTimeout(t);
  }, [present, ms]);
  if (present) return { value, leaving: false };
  return !gone && last.current !== null ? { value: last.current, leaving: true } : { value: null, leaving: false };
}

export function useReducedMotion(): boolean {
  return useMediaQuery("(prefers-reduced-motion: reduce)");
}

/**
 * The Fantasy UI Borders frames ship white. Tint them once to the ink colour on a canvas and expose them as CSS
 * variables, so `border-image` can use them in every browser.
 */
export function useInkFrames(): void {
  useEffect(() => {
    const frames: [string, string, string][] = [
      ["--frame-panel", "/assets/ui/panel-border-014.png", "#4a3320"],
      ["--frame-card", "/assets/ui/panel-border-011.png", "#6b4b22"],
      ["--frame-gilt", "/assets/ui/panel-border-014.png", "#d9b25a"],
      ["--divider", "/assets/ui/divider-fade-003.png", "#6b4b22"],
    ];
    let cancelled = false;
    for (const [name, url, color] of frames) {
      const img = new Image();
      img.onload = () => {
        if (cancelled) return;
        const canvas = document.createElement("canvas");
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(img, 0, 0);
        ctx.globalCompositeOperation = "source-in";
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        document.documentElement.style.setProperty(name, `url("${canvas.toDataURL("image/png")}")`);
      };
      img.src = url;
    }
    return () => {
      cancelled = true;
    };
  }, []);
}
