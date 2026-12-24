"use client";

import { useEffect, useRef, useState } from "react";
import { DropdownMenu, DropdownTrigger, useDropdownKeyboard } from "./Dropdown";
import type { Dealer } from "@/lib/dealers";

export function DealerPicker({
  id,
  value,
  initialLabel,
  onChange,
  placeholder = "Search dealers…",
}: {
  id?: string;
  value: string;
  initialLabel?: string;
  onChange: (dealer: Dealer | null) => void;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [dealers, setDealers] = useState<Dealer[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedLabel, setSelectedLabel] = useState(initialLabel ?? "");
  const anchorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSelectedLabel(initialLabel ?? "");
  }, [initialLabel]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const response = await fetch(`/api/dealers?search=${encodeURIComponent(query.trim())}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (response.ok) {
          const data = (await response.json()) as { dealers: Dealer[] };
          setDealers(data.dealers ?? []);
        }
      } catch (error) {
        if ((error as Error).name !== "AbortError") setDealers([]);
      } finally {
        setLoading(false);
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, query]);

  function choose(dealer: Dealer) {
    setSelectedLabel(dealer.name);
    onChange(dealer);
    setOpen(false);
    setQuery("");
  }

  function clear() {
    setSelectedLabel("");
    onChange(null);
  }

  const { activeIndex, setActiveIndex, handleKeyDown } = useDropdownKeyboard({
    count: dealers.length,
    onSelect: (index) => {
      const dealer = dealers[index];
      if (dealer) choose(dealer);
    },
    onClose: () => setOpen(false),
  });

  return (
    <div ref={anchorRef} className="relative min-w-0">
      <DropdownTrigger
        id={id}
        display={value && selectedLabel ? selectedLabel : placeholder}
        hasValue={Boolean(value)}
        open={open}
        onToggle={() => setOpen((current) => !current)}
        onClear={clear}
        clearLabel="Clear dealer"
        title={value && selectedLabel ? selectedLabel : undefined}
      />
      <DropdownMenu
        open={open}
        anchorRef={anchorRef}
        onClose={() => setOpen(false)}
        minWidth={280}
        maxWidth={540}
        ariaLabel="Dealer search results"
      >
        <div className="dropdown-search-wrap">
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Search by dealer, dealer no., FI, vendor or city…"
            className="dropdown-search"
            aria-label="Search dealers"
          />
        </div>
        <div className="dropdown-list" role="listbox" aria-label="Dealers">
          {loading ? <p className="dropdown-empty">Searching…</p> : null}
          {!loading && dealers.length === 0 ? <p className="dropdown-empty">No dealers found.</p> : null}
          {!loading
            ? dealers.map((dealer, index) => (
                <button
                  key={dealer.id}
                  type="button"
                  role="option"
                  aria-selected={dealer.id === value}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => choose(dealer)}
                  className={`dropdown-option ${dealer.id === value ? "is-selected" : ""} ${
                    activeIndex === index ? "is-active" : ""
                  }`}
                >
                  <span className="dropdown-option-title">{dealer.name}</span>
                  <span className="dropdown-option-subtitle">
                    {[
                      dealer.dealer_number ?? dealer.license_number ? `Dealer No. ${dealer.dealer_number ?? dealer.license_number}` : null,
                      dealer.fi_number ? `FI ${dealer.fi_number}` : null,
                      dealer.vendor_number ? `Vendor ${dealer.vendor_number}` : null,
                      dealer.contact_name,
                      dealer.phone,
                      dealer.city,
                      dealer.state,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </button>
              ))
            : null}
        </div>
      </DropdownMenu>
    </div>
  );
}
