"use client";

import { MonitorIcon, MoonIcon, SunIcon } from "./Icons";
import { useTheme, type ThemeMode } from "./ThemeProvider";

const OPTIONS: Array<{
  value: ThemeMode;
  label: string;
  hint: string;
  Icon: ({ className }: { className?: string }) => React.ReactNode;
}> = [
  { value: "light", label: "Light", hint: "Light appearance", Icon: SunIcon },
  { value: "dark", label: "Dark", hint: "Dark appearance", Icon: MoonIcon },
  { value: "auto", label: "Auto", hint: "Follow the device appearance", Icon: MonitorIcon },
];

/**
 * Three-option appearance selector used in Account Settings and the
 * navigation user menu. The active option is marked by fill, weight and
 * aria-checked, so the state never relies on color alone.
 */
export function ThemeSelector({ variant = "menu" }: { variant?: "menu" | "panel" }) {
  const { mode, setMode, resolved } = useTheme();
  const panel = variant === "panel";

  return (
    <div className={panel ? "" : "px-4 py-3"}>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span
          id={panel ? "theme-selector-label" : undefined}
          className={
            panel
              ? "text-sm font-semibold text-slate-900"
              : "text-[11px] font-semibold uppercase tracking-wide text-slate-500"
          }
        >
          Appearance
        </span>
        <span className="text-[11px] text-slate-500">
          {mode === "auto" ? `Auto · ${resolved === "dark" ? "Dark" : "Light"}` : mode === "dark" ? "Dark" : "Light"}
        </span>
      </div>
      <div
        role="radiogroup"
        aria-label="Appearance"
        aria-labelledby={panel ? "theme-selector-label" : undefined}
        className="grid grid-cols-3 gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1"
      >
        {OPTIONS.map(({ value, label, hint, Icon }) => {
          const active = mode === value;
          return (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={hint}
              title={hint}
              onClick={() => setMode(value)}
              data-theme-option={value}
              className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 lg:min-h-[36px] ${
                active
                  ? "bg-white font-semibold text-brand-700 shadow-sm ring-1 ring-inset ring-brand-400/60"
                  : "text-slate-500 hover:bg-white/70 hover:text-slate-800"
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{label}</span>
              {active ? <span className="sr-only">(selected)</span> : null}
            </button>
          );
        })}
      </div>
      {panel ? (
        <p className="mt-2 text-xs text-slate-500">
          Light and Dark apply everywhere right away. Auto follows this device&apos;s light or dark setting and updates
          when that setting changes.
        </p>
      ) : null}
    </div>
  );
}
