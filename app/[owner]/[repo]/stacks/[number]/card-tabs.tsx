"use client";

import { useId, useState } from "react";

export type CardTab = {
  /** Unique within the card. */
  id: string;
  label: React.ReactNode;
  panel: React.ReactNode;
};

/** Strong ease-out: quick to respond, soft to settle. */
const EASE_OUT = "ease-[cubic-bezier(0.23,1,0.32,1)]";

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
        {/* Clickable like the old <details> marker: opens the first tab or
            closes. Keyboard and screen readers use the tabs themselves. */}
        <button
          type="button"
          aria-hidden
          tabIndex={-1}
          onClick={() => setOpen(active ? null : tabs[0].id)}
          className="-my-1 mr-0.5 px-0.5 py-1 text-sm text-secondary hover:text-foreground"
        >
          <span
            className={`inline-block transition-transform duration-200 motion-reduce:transition-none ${EASE_OUT} ${
              active ? "rotate-90" : ""
            }`}
          >
            ›
          </span>
        </button>
        {tabs.map((tab) => {
          const isOpen = tab.id === open;
          return (
            <button
              key={tab.id}
              type="button"
              aria-expanded={isOpen}
              aria-controls={isOpen ? panelId : undefined}
              onClick={() => setOpen(isOpen ? null : tab.id)}
              // Taller on touch screens, for a finger.
              className={`flex items-center gap-1.5 rounded-md px-2 py-0.5 text-sm select-none transition-[color,background-color,scale] duration-150 active:scale-[0.97] pointer-coarse:py-1.5 ${EASE_OUT} ${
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
        // Fades in when the section opens, not when switching tabs: the same
        // element stays mounted, so @starting-style applies only once.
        <div
          id={panelId}
          className={`mt-3 border-l-2 border-neutral-200 pl-4 transition-[opacity,translate] duration-200 starting:-translate-y-1 starting:opacity-0 motion-reduce:starting:translate-y-0 dark:border-neutral-800 ${EASE_OUT}`}
        >
          {active.panel}
        </div>
      )}
    </div>
  );
}
