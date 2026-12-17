"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AlertIcon, CheckCircleIcon } from "./Icons";
import { formatHours, formatLongDate, formatTime } from "@/lib/format";

export type QuickClockEntry = {
  id: string;
  clock_in: string;
  clock_out: string | null;
  break_minutes?: number;
  total_hours?: number | null;
  notes?: string | null;
  location_id?: string | null;
  location_name?: string | null;
};

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function elapsedSince(clockIn: string, now: Date): { clock: string; short: string } {
  const start = new Date(clockIn).getTime();
  const diffMs = Number.isNaN(start) ? 0 : Math.max(0, now.getTime() - start);
  const totalSeconds = Math.floor(diffMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return {
    clock: `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`,
    short: `${hours}h ${pad(minutes)}m`,
  };
}

async function fetchActiveEntry(): Promise<{ activeEntry: QuickClockEntry | null } | null> {
  try {
    const response = await fetch("/api/timesheet/clock", { cache: "no-store" });
    if (!response.ok) return null;
    const data = (await response.json().catch(() => ({}))) as { activeEntry?: QuickClockEntry | null };
    if (data && Object.prototype.hasOwnProperty.call(data, "activeEntry")) {
      return { activeEntry: data.activeEntry ?? null };
    }
  } catch {
    // Keep the current status if the refresh fails.
  }
  return null;
}

export function QuickClock({
  initialActive = null,
  serverNowIso,
  variant = "page",
  allowDetails = false,
  weeklyHours,
  onChanged,
  locations = [],
  defaultLocationId = null,
}: {
  initialActive?: QuickClockEntry | null;
  serverNowIso: string;
  variant?: "page" | "widget";
  allowDetails?: boolean;
  weeklyHours?: number;
  onChanged?: () => void;
  locations?: { id: string; name: string }[];
  defaultLocationId?: string | null;
}) {
  const router = useRouter();
  const [active, setActive] = useState<QuickClockEntry | null>(initialActive);
  const [now, setNow] = useState<Date>(() => {
    const parsed = new Date(serverNowIso);
    return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  });
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [notes, setNotes] = useState("");
  const [breakMinutes, setBreakMinutes] = useState("0");
  const [clockLocationId, setClockLocationId] = useState(defaultLocationId ?? "");
  const [locationOpen, setLocationOpen] = useState(false);
  const [locationSearch, setLocationSearch] = useState("");

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!active) setClockLocationId(defaultLocationId ?? "");
  }, [defaultLocationId, active]);

  useEffect(() => {
    let cancelled = false;
    async function refreshActive() {
      const data = await fetchActiveEntry();
      if (!cancelled && !busyRef.current && data) {
        setActive(data.activeEntry);
      }
    }
    void refreshActive();
    return () => {
      cancelled = true;
    };
  }, []);

  const elapsed = active ? elapsedSince(active.clock_in, now) : null;
  const isWorking = Boolean(active);
  const selectedLocation = locations.find((location) => location.id === clockLocationId) ?? null;
  const filteredLocations = locations.filter((location) =>
    location.name.toLowerCase().includes(locationSearch.trim().toLowerCase()),
  );
  const canClockIn = isWorking || Boolean(selectedLocation);

  async function refreshActiveAfterConflict() {
    const data = await fetchActiveEntry();
    if (data) setActive(data.activeEntry);
  }

  async function clock(action: "in" | "out") {
    if (busy) return;
    if (action === "in" && !clockLocationId) {
      setError("Select a dealership location before clocking in.");
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const payload =
        action === "in"
          ? {
              action,
              notes: notes.trim() || undefined,
              location_id: clockLocationId,
            }
          : {
              action,
              break_minutes: Number(breakMinutes || 0),
              notes: notes.trim() || undefined,
            };
      const response = await fetch("/api/timesheet/clock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => ({}))) as {
        entry?: QuickClockEntry;
        error?: string;
      };
      if (!response.ok || !data.entry) {
        setError(data.error ?? "Unable to update the clock. Please try again.");
        if (response.status === 409) await refreshActiveAfterConflict();
        return;
      }

      const entry = data.entry;
      if (action === "in") {
        setActive(entry);
        setNotice(
          `Clocked in at ${formatTime(entry.clock_in)} at ${entry.location_name ?? selectedLocation?.name ?? "selected location"}. Your shift is now running.`,
        );
      } else {
        setActive(null);
        const duration =
          entry.total_hours ??
          Math.max(
            0,
            (new Date(entry.clock_out ?? new Date().toISOString()).getTime() - new Date(entry.clock_in).getTime()) /
              3_600_000 -
              Number(entry.break_minutes ?? 0) / 60,
          );
        setNotice(
          `Clocked out at ${formatTime(entry.clock_out)}. Shift recorded at ${entry.location_name ?? "selected location"}: ${formatHours(duration)} hours.`,
        );
      }
      setNotes("");
      setBreakMinutes("0");
      setDetailsOpen(false);
      onChanged?.();
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const isWidget = variant === "widget";

  return (
    <section
      className={`card overflow-hidden ${isWidget ? "" : "shadow-md"}`}
      aria-label="Quick time clock"
      data-clock-status={isWorking ? "working" : "not-clocked-in"}
    >
      <div
        className={`${
          isWorking
            ? "bg-gradient-to-br from-emerald-50 via-white to-white"
            : "bg-gradient-to-br from-slate-50 via-white to-white"
        } ${isWidget ? (isWorking ? "p-3" : "p-4") : "p-4 sm:p-6"}`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-brand-600">Time Clock</p>
            <p
              className={`mt-1 font-semibold ${
                isWorking ? "text-emerald-700" : "text-slate-700"
              } ${isWidget ? "text-base" : "text-lg sm:text-xl"}`}
            >
              {isWorking ? "Currently Working" : "Not Clocked In"}
            </p>
          </div>
          <span
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide ${
              isWorking ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-700"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${isWorking ? "animate-pulse bg-emerald-500" : "bg-slate-400"}`}
              aria-hidden="true"
            />
            {isWorking ? "On the clock" : "Off the clock"}
          </span>
        </div>

        <div className={`${isWidget ? "mt-2" : "mt-3"} flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1`}>
          <p className={`font-semibold text-slate-900 ${isWidget ? "text-base" : "text-lg sm:text-xl"}`}>
            {formatLongDate(now)}
          </p>
          <p
            className={`font-mono font-bold tabular-nums text-slate-700 ${isWidget ? "text-lg" : "text-2xl sm:text-3xl"}`}
            suppressHydrationWarning
          >
            {formatTime(now)}
          </p>
        </div>

        {isWorking && active ? (
          <div
            className={`rounded-xl border border-emerald-200 bg-white/80 ${
              isWidget ? "mt-2 p-2.5 sm:p-3" : "mt-4 p-3 sm:p-4"
            }`}
          >
            <div className={isWidget ? "grid grid-cols-2 items-end gap-2" : "flex flex-wrap items-end justify-between gap-3"}>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Clocked in at</p>
                <p className={`mt-0.5 font-bold text-slate-900 ${isWidget ? "text-base" : "text-lg"}`}>
                  {formatTime(active.clock_in)}
                </p>
              </div>
              <div className="text-right">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Elapsed time</p>
                <p
                  className={`font-mono font-extrabold leading-none tabular-nums text-emerald-700 ${
                    isWidget ? "text-[22px]" : "text-4xl sm:text-5xl"
                  }`}
                  data-testid="elapsed-time"
                >
                  {elapsed?.clock ?? "00:00:00"}
                </p>
                <p className="mt-1 text-xs font-semibold text-slate-500">{elapsed?.short ?? "0h 00m"}</p>
              </div>
            </div>
            <p className="mt-2 text-xs font-medium text-slate-600">
              Location: <span className="text-slate-900">{active.location_name ?? "Unassigned"}</span>
            </p>
          </div>
        ) : (
          <p className="mt-3 text-sm text-slate-600">
            Tap the green button to start your shift. The time is saved immediately.
          </p>
        )}

        {!isWorking ? (
          <div className={isWidget ? "mt-2" : "mt-3"}>
            <label htmlFor="quick-clock-location-search" className="label">
              Dealership location (required)
            </label>
            <button
              id="quick-clock-location"
              type="button"
              className="input flex min-h-[44px] items-center justify-between gap-2 py-2 text-left"
              aria-haspopup="listbox"
              aria-expanded={locationOpen}
              onClick={() => setLocationOpen((open) => !open)}
              disabled={busy}
            >
              <span className={selectedLocation ? "truncate text-slate-900" : "truncate text-slate-400"}>
                {selectedLocation ? selectedLocation.name : "Select dealership location…"}
              </span>
              <span aria-hidden="true" className="shrink-0 text-slate-400">▾</span>
            </button>
            {locationOpen ? (
              <div className="mt-1 rounded-lg border border-slate-200 bg-white p-2 shadow-lg">
                <input
                  id="quick-clock-location-search"
                  autoFocus
                  className="input min-h-[44px] py-2"
                  placeholder="Search dealership locations…"
                  value={locationSearch}
                  onChange={(event) => setLocationSearch(event.target.value)}
                  aria-label="Search dealership locations"
                />
                <div className="mt-1 max-h-56 overflow-y-auto" role="listbox" aria-label="Dealership locations">
                  {locations.length === 0 ? (
                    <p className="px-2 py-2 text-sm text-slate-500">No active dealership locations are available.</p>
                  ) : filteredLocations.length === 0 ? (
                    <p className="px-2 py-2 text-sm text-slate-500">No matching dealership location.</p>
                  ) : (
                    filteredLocations.map((location) => (
                      <button
                        key={location.id}
                        type="button"
                        role="option"
                        aria-selected={location.id === clockLocationId}
                        className={`flex min-h-[44px] w-full items-center rounded-md px-2 py-2 text-left text-sm hover:bg-slate-50 ${
                          location.id === clockLocationId ? "bg-brand-50 font-semibold text-brand-800" : "text-slate-800"
                        }`}
                        onClick={() => {
                          setClockLocationId(location.id);
                          setLocationOpen(false);
                          setLocationSearch("");
                          setError(null);
                        }}
                      >
                        {location.name}
                      </button>
                    ))
                  )}
                </div>
              </div>
            ) : null}
            {locations.length === 0 ? (
              <p className="mt-1 text-xs text-amber-700">
                Add an active dealership location in the Location Directory before clocking in.
              </p>
            ) : !selectedLocation ? (
              <p className="mt-1 text-xs text-slate-500">Select a location to enable Clock In.</p>
            ) : null}
          </div>
        ) : null}

        <button
          type="button"
          onClick={() => void clock(isWorking ? "out" : "in")}
          disabled={busy || !canClockIn}
          aria-busy={busy}
          className={`${isWidget ? "mt-3" : "mt-4"} flex min-h-[64px] w-full items-center justify-center gap-2 rounded-xl px-5 py-4 text-lg font-extrabold uppercase tracking-wide text-white shadow-md transition-colors focus:outline-none focus-visible:ring-4 disabled:cursor-not-allowed disabled:opacity-70 ${
            isWorking
              ? "bg-red-600 hover:bg-red-700 focus-visible:ring-red-200"
              : "bg-emerald-600 hover:bg-emerald-700 focus-visible:ring-emerald-200"
          }`}
        >
          {busy ? (isWorking ? "Clocking out…" : "Clocking in…") : isWorking ? "CLOCK OUT" : "CLOCK IN"}
        </button>

        {allowDetails ? (
          <div className="mt-3">
            <button
              type="button"
              onClick={() => setDetailsOpen((open) => !open)}
              aria-expanded={detailsOpen}
              className="flex min-h-[44px] w-full items-center justify-between rounded-lg px-2 text-left text-sm font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-800"
            >
              <span>Add note or break (optional)</span>
              <span aria-hidden="true">{detailsOpen ? "▲" : "▼"}</span>
            </button>
            {detailsOpen ? (
              <div className="mt-2 grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-white p-3 sm:grid-cols-2">
                <div className={isWorking ? "" : "sm:col-span-2"}>
                  <label htmlFor="quick-clock-notes" className="label">
                    Notes
                  </label>
                  <input
                    id="quick-clock-notes"
                    className="input"
                    value={notes}
                    onChange={(event) => setNotes(event.target.value)}
                    placeholder="Optional note for this shift"
                  />
                </div>
                {isWorking ? (
                  <div>
                    <label htmlFor="quick-clock-break" className="label">
                      Break minutes
                    </label>
                    <input
                      id="quick-clock-break"
                      className="input"
                      inputMode="numeric"
                      value={breakMinutes}
                      onChange={(event) => setBreakMinutes(event.target.value.replace(/\D/g, ""))}
                      placeholder="0"
                    />
                    <p className="mt-1 text-xs text-slate-500">Subtracted from the shift when you clock out.</p>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {notice ? (
          <div
            role="status"
            aria-live="polite"
            className="mt-3 flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm font-medium text-emerald-800"
          >
            <CheckCircleIcon className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{notice}</span>
          </div>
        ) : null}
        {error ? (
          <div
            role="alert"
            className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700"
          >
            <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        ) : null}

        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <Link
            href="/timesheet#history"
            className="inline-flex min-h-[44px] items-center text-sm font-semibold text-brand-700 hover:text-brand-600"
          >
            View time history →
          </Link>
          {typeof weeklyHours === "number" ? (
            <span className="text-xs text-slate-500">
              Hours this week: <strong className="font-semibold text-slate-700">{formatHours(weeklyHours)}</strong>
            </span>
          ) : null}
          {!isWidget ? (
            <span className="w-full text-right text-[11px] text-slate-500 sm:w-auto">
              Times shown in business timezone
            </span>
          ) : null}
        </div>
      </div>
    </section>
  );
}
