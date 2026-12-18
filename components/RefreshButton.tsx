"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

/**
 * Shared refresh control. Re-fetches the current page's server data without a
 * full browser reload. The route, location filter, search, filters, tabs and
 * unsaved form state are kept because only the server components refresh.
 */
export function RefreshButton({ variant = "header" }: { variant?: "header" | "nav" }) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "refreshing" | "done" | "error">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  function refresh() {
    if (state === "refreshing") return;
    setState("refreshing");
    try {
      router.refresh();
      timer.current = setTimeout(() => {
        setState("done");
        timer.current = setTimeout(() => setState("idle"), 2500);
      }, 700);
    } catch {
      setState("error");
      timer.current = setTimeout(() => setState("idle"), 4000);
    }
  }

  const label =
    state === "refreshing" ? "Refreshing…" : state === "done" ? "Updated" : state === "error" ? "Refresh failed" : "Refresh";

  const base =
    variant === "nav"
      ? "flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm font-semibold text-white transition-colors hover:bg-white/10 disabled:cursor-wait disabled:opacity-70"
      : "flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-wait disabled:opacity-70 sm:px-3";

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={refresh}
        disabled={state === "refreshing"}
        aria-label="Refresh page data"
        title="Refresh page data"
        className={base}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`h-4 w-4 ${state === "refreshing" ? "animate-spin" : ""}`}
        >
          <path d="M21 12a9 9 0 1 1-2.64-6.36" />
          <path d="M21 3v6h-6" />
        </svg>
        <span className={variant === "header" ? "hidden min-[420px]:inline" : "inline"}>{state === "idle" ? "Refresh" : label}</span>
      </button>
      <span aria-live="polite" className="sr-only">
        {state === "refreshing" ? "Refreshing page data" : state === "done" ? "Page data updated" : state === "error" ? "Refresh failed" : ""}
      </span>
    </div>
  );
}
