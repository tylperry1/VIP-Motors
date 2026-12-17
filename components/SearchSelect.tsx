"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { DropdownMenu, DropdownTrigger, useDropdownKeyboard } from "./Dropdown";

export type SelectOption = {
  value: string;
  label: string;
  sublabel?: string;
};

/** Searchable dropdown with a filter box and an optional clear option. */
export function SearchSelect({
  id,
  options,
  value,
  onChange,
  placeholder = "Select…",
  emptyLabel = "None",
  disabled = false,
  allowClear = true,
}: {
  id?: string;
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  emptyLabel?: string;
  disabled?: boolean;
  allowClear?: boolean;
}) {
  const selected = options.find((option) => option.value === value) ?? null;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const anchorRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return options;
    return options.filter(
      (option) =>
        option.label.toLowerCase().includes(term) ||
        (option.sublabel ?? "").toLowerCase().includes(term),
    );
  }, [options, query]);

  const showClearOption = allowClear && query.trim() === "";
  const itemCount = (showClearOption ? 1 : 0) + filtered.length;

  function close() {
    setOpen(false);
  }

  const { activeIndex, setActiveIndex, handleKeyDown } = useDropdownKeyboard({
    count: filtered.length,
    onSelect: (index) => {
      const option = filtered[index];
      if (!option) return;
      onChange(option.value);
      setOpen(false);
    },
    onClose: close,
  });

  function chooseIndex(index: number) {
    if (showClearOption && index === 0) {
      onChange("");
      setOpen(false);
      return;
    }
    const option = filtered[index - (showClearOption ? 1 : 0)];
    if (!option) return;
    onChange(option.value);
    setOpen(false);
  }

  return (
    <div ref={anchorRef} className="relative min-w-0">
      <DropdownTrigger
        id={id}
        display={selected ? selected.label : placeholder}
        hasValue={Boolean(selected)}
        open={open}
        disabled={disabled}
        onToggle={() => setOpen((current) => !current)}
        onClear={
          allowClear
            ? () => {
                onChange("");
                setOpen(false);
              }
            : undefined
        }
        clearLabel="Clear selection"
        title={selected ? selected.label : undefined}
      />

      <DropdownMenu
        open={open}
        anchorRef={anchorRef}
        onClose={close}
        minWidth={260}
        maxWidth={460}
        ariaLabel={placeholder}
      >
        <div className="dropdown-search-wrap">
          <input
            autoFocus
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(-1);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") {
                event.preventDefault();
                const next =
                  event.key === "ArrowDown"
                    ? itemCount === 0
                      ? -1
                      : (activeIndex + 1) % itemCount
                    : event.key === "ArrowUp"
                      ? itemCount === 0
                        ? -1
                        : activeIndex <= 0
                          ? itemCount - 1
                          : activeIndex - 1
                      : event.key === "Home"
                        ? itemCount > 0
                          ? 0
                          : -1
                        : itemCount > 0
                          ? itemCount - 1
                          : -1;
                setActiveIndex(next);
              } else if (event.key === "Enter") {
                if (activeIndex >= 0 && activeIndex < itemCount) {
                  event.preventDefault();
                  chooseIndex(activeIndex);
                }
              } else if (event.key === "Escape") {
                event.preventDefault();
                handleKeyDown(event);
              }
            }}
            placeholder="Type to filter…"
            className="dropdown-search"
            aria-label="Filter options"
            aria-controls={listId}
            aria-activedescendant={activeIndex >= 0 ? `${listId}-option-${activeIndex}` : undefined}
          />
        </div>
        <div id={listId} className="dropdown-list" role="listbox" aria-label={placeholder}>
          {showClearOption ? (
            <button
              id={`${listId}-option-0`}
              type="button"
              role="option"
              aria-selected={false}
              onMouseEnter={() => setActiveIndex(0)}
              onClick={() => chooseIndex(0)}
              className={`dropdown-option ${activeIndex === 0 ? "is-active" : ""}`}
            >
              <span className="dropdown-option-title">{emptyLabel}</span>
            </button>
          ) : null}
          {filtered.length === 0 ? (
            <p className="dropdown-empty">No matches.</p>
          ) : (
            filtered.map((option, index) => {
              const itemIndex = index + (showClearOption ? 1 : 0);
              return (
                <button
                  key={option.value}
                  id={`${listId}-option-${itemIndex}`}
                  type="button"
                  role="option"
                  aria-selected={option.value === value}
                  onMouseEnter={() => setActiveIndex(itemIndex)}
                  onClick={() => chooseIndex(itemIndex)}
                  className={`dropdown-option ${option.value === value ? "is-selected" : ""} ${
                    activeIndex === itemIndex ? "is-active" : ""
                  }`}
                >
                  <span className="dropdown-option-title">{option.label}</span>
                  {option.sublabel ? (
                    <span className="dropdown-option-subtitle">{option.sublabel}</span>
                  ) : null}
                </button>
              );
            })
          )}
        </div>
      </DropdownMenu>
    </div>
  );
}
