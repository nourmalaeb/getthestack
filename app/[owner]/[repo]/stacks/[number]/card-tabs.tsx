"use client";

import { useId, useState } from "react";

export type CardTab = {
  /** Unique within the card. */
  id: string;
  label: React.ReactNode;
  panel: React.ReactNode;
};

/**
 * A card's extra detail behind a row of tabs, all closed at first. Opening
 * one shows its panel; opening it again closes it, so the row is the
 * section's toggle too.
 */
export function CardTabs({ tabs }: { tabs: CardTab[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const panelId = useId();
  const active = tabs.find((t) => t.id === open);
  return (
    <div className="mt-3">
      <div role="group" aria-label="Details" className="flex flex-wrap items-center gap-1">
        <span
          aria-hidden
          className={`mr-0.5 inline-block text-sm text-secondary transition-transform ${
            active ? "rotate-90" : ""
          }`}
        >
          ›
        </span>
        {tabs.map((tab) => {
          const isOpen = tab.id === open;
          return (
            <button
              key={tab.id}
              type="button"
              aria-expanded={isOpen}
              aria-controls={isOpen ? panelId : undefined}
              onClick={() => setOpen(isOpen ? null : tab.id)}
              className={`flex items-center gap-1.5 rounded-md px-2 py-0.5 text-sm select-none ${
                isOpen
                  ? "bg-neutral-100 text-foreground dark:bg-neutral-800"
                  : "text-secondary hover:text-foreground"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      {active && (
        <div
          id={panelId}
          className="mt-3 border-l-2 border-neutral-200 pl-4 dark:border-neutral-800"
        >
          {active.panel}
        </div>
      )}
    </div>
  );
}
