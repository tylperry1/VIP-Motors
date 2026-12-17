"use client";

import { createPortal } from "react-dom";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode, RefObject } from "react";
import { ChevronDownIcon, XIcon } from "./Icons";

/**
 * Shared dropdown design system primitives.
 * Height, padding, radius, font size, focus/error/disabled states and menu
 * spacing are defined once in app/globals.css and used by every picker.
 */
export function DropdownTrigger({
  id,
  display,
  hasValue,
  open,
  disabled = false,
  onToggle,
  onClear,
  clearLabel = "Clear selection",
  ariaLabel,
  leading,
  title,
  className = "",
}: {
  id?: string;
  display: ReactNode;
  hasValue: boolean;
  open: boolean;
  disabled?: boolean;
  onToggle: () => void;
  onClear?: () => void;
  clearLabel?: string;
  ariaLabel?: string;
  leading?: ReactNode;
  title?: string;
  className?: string;
}) {
  const showClear = Boolean(hasValue && onClear);
  return (
    <div className="dropdown-trigger-wrap">
      <button
        type="button"
        id={id}
        disabled={disabled}
        onClick={onToggle}
        className={`dropdown-control dropdown-trigger ${showClear ? "has-clear" : ""} ${className}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        title={title}
      >
        {leading ? <span className="dropdown-leading shrink-0 text-slate-400">{leading}</span> : null}
        <span className={`dropdown-value ${hasValue ? "" : "dropdown-placeholder"}`}>{display}</span>
      </button>
      {showClear ? (
        <button
          type="button"
          className="dropdown-clear"
          aria-label={clearLabel}
          title={clearLabel}
          onClick={(event) => {
            event.stopPropagation();
            onClear?.();
          }}
        >
          <XIcon className="h-4 w-4" />
        </button>
      ) : null}
      <ChevronDownIcon className={`dropdown-chevron ${open ? "is-open" : ""}`} aria-hidden="true" />
    </div>
  );
}

/**
 * Positions a dropdown panel against its trigger. Portals to document.body so
 * menus are never clipped by cards, tables or modals. Keeps the panel inside
 * the viewport and flips it upward when there is not enough room below.
 */
export function DropdownMenu({
  open,
  anchorRef,
  onClose,
  children,
  className = "",
  minWidth = 240,
  maxWidth,
  portal = true,
  role,
  ariaLabel,
}: {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  minWidth?: number;
  maxWidth?: number;
  portal?: boolean;
  role?: string;
  ariaLabel?: string;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [portalStyle, setPortalStyle] = useState<CSSProperties>({ visibility: "hidden" });

  useLayoutEffect(() => {
    if (!open) return;
    function update() {
      const anchor = anchorRef.current;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const margin = 8;
      const gap = 6;
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;
      let width = Math.max(rect.width, minWidth);
      if (maxWidth) width = Math.min(width, maxWidth);
      width = Math.min(width, viewportWidth - margin * 2);
      const left = Math.min(Math.max(rect.left, margin), Math.max(margin, viewportWidth - margin - width));
      const spaceBelow = viewportHeight - rect.bottom - gap - margin;
      const spaceAbove = rect.top - gap - margin;
      const panelHeight = panelRef.current?.scrollHeight ?? 320;
      const openUp = spaceBelow < Math.min(260, panelHeight) && spaceAbove > spaceBelow;
      const available = Math.max(96, openUp ? spaceAbove : spaceBelow);
      const maxHeight = Math.min(460, available);
      setPortalStyle({
        position: "fixed",
        left,
        width,
        maxWidth: `calc(100vw - ${margin * 2}px)`,
        maxHeight,
        zIndex: 80,
        ...(openUp ? { bottom: viewportHeight - rect.top + gap } : { top: rect.bottom + gap }),
      });
    }
    update();
    const frame = requestAnimationFrame(update);
    const observer =
      typeof ResizeObserver !== "undefined" && panelRef.current ? new ResizeObserver(update) : null;
    if (observer && panelRef.current) observer.observe(panelRef.current);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, anchorRef, minWidth, maxWidth]);

  useEffect(() => {
    if (!open) return;
    const focusTimer = window.setTimeout(() => {
      const panel = panelRef.current;
      if (!panel || panel.contains(document.activeElement)) return;
      const target =
        panel.querySelector<HTMLElement>(
          'input:not([type="checkbox"]):not([type="radio"]), select, textarea, button.dropdown-option',
        ) ?? panel.querySelector<HTMLElement>('input, button');
      target?.focus();
    }, 0);
    return () => window.clearTimeout(focusTimer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      // Keep a parent menu open while a nested dropdown inside it is used.
      if (target instanceof Element && target.closest(".dropdown-menu")) return;
      onClose();
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      onClose();
      anchorRef.current?.querySelector<HTMLElement>("button")?.focus();
    }
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose, anchorRef]);

  if (!open) return null;

  const panelClass = `dropdown-menu ${className}`.trim();
  const panel = (
    <div
      ref={panelRef}
      className={panelClass}
      style={portalStyle}
      role={role}
      aria-label={ariaLabel}
    >
      {children}
    </div>
  );

  if (!portal || typeof document === "undefined") return panel;
  return createPortal(panel, document.body);
}

/** Shared arrow/Enter/Home/End/Escape navigation for a list of selectable rows. */
export function useDropdownKeyboard({
  count,
  onSelect,
  onClose,
}: {
  count: number;
  onSelect: (index: number) => void;
  onClose: () => void;
}) {
  const [activeIndex, setActiveIndex] = useState(-1);

  useEffect(() => {
    setActiveIndex(-1);
  }, [count]);

  function handleKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (count === 0) return;
      setActiveIndex((current) => (current + 1) % count);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (count === 0) return;
      setActiveIndex((current) => (current <= 0 ? count - 1 : current - 1));
    } else if (event.key === "Home") {
      event.preventDefault();
      if (count > 0) setActiveIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      if (count > 0) setActiveIndex(count - 1);
    } else if (event.key === "Enter") {
      if (activeIndex >= 0 && activeIndex < count) {
        event.preventDefault();
        onSelect(activeIndex);
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  }

  return { activeIndex, setActiveIndex, handleKeyDown };
}
