"use client";

import React, { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { CONCEPT_ICONS } from "@/lib/icons";

// Real screenshots in demo mode; regenerate them with the steps in docs/DEV.md.
// Only the extension is shown: the desktop and phone app is no longer maintained.
type TabId = "extension";

interface Shot {
  file: string;
  label: string;
  alt: string;
}

interface PreviewTab {
  id: TabId;
  label: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  width: number;
  height: number;
  shots: Shot[];
}

const TABS: PreviewTab[] = [
  {
    id: "extension",
    label: "Böngésző",
    icon: CONCEPT_ICONS.extension,
    width: 760,
    height: 1160,
    shots: [
      { file: "popup-jegyek", label: "Jegyek", alt: "A Pala böngészőbővítmény felugró ablaka a jegyekkel" },
      { file: "popup-feladatok", label: "Feladatok", alt: "A Pala böngészőbővítmény felugró ablaka a feladatokkal" },
    ],
  },
];

const FRAME: Record<TabId, string> = {
  extension: "w-full max-w-[380px] rounded-xl",
};

export function HeroPreview() {
  const [active, setActive] = useState<TabId>("extension");
  // Selected screenshot per tab, kept when switching tabs or themes.
  const [shotIndex, setShotIndex] = useState<Record<TabId, number>>({ extension: 0 });

  const onTabKeyDown = (e: React.KeyboardEvent) => {
    const i = TABS.findIndex((t) => t.id === active);
    const n = TABS.length;
    const next = { ArrowRight: (i + 1) % n, ArrowLeft: (i + n - 1) % n, Home: 0, End: n - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setActive(TABS[next].id);
    document.getElementById(`preview-tab-${TABS[next].id}`)?.focus();
  };

  return (
    <div className="w-full flex flex-col items-center">
      {TABS.length > 1 && (
        <div
          role="tablist"
          aria-label="Előnézet kiválasztása"
          onKeyDown={onTabKeyDown}
          className="flex items-center gap-1 sm:gap-1.5 mb-5 p-1 sm:p-1.5 rounded-xl bg-sidebar border border-border max-w-full overflow-x-auto no-scrollbar"
        >
          {TABS.map((tab) => {
            const selected = tab.id === active;
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                role="tab"
                id={`preview-tab-${tab.id}`}
                aria-selected={selected}
                aria-controls={`preview-panel-${tab.id}`}
                tabIndex={selected ? 0 : -1}
                onClick={() => setActive(tab.id)}
                className={`flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-2 rounded-lg text-sm font-bold transition-colors duration-150 cursor-pointer whitespace-nowrap ${
                  selected ? "bg-primary-fill text-on-primary" : "text-muted hover:text-fg hover:bg-card-hover"
                }`}
              >
                <Icon size={15} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {TABS.map((tab) => {
        const index = shotIndex[tab.id];
        const shot = tab.shots[index];
        return (
          <div
            key={tab.id}
            role="tabpanel"
            id={`preview-panel-${tab.id}`}
            aria-labelledby={`preview-tab-${tab.id}`}
            hidden={tab.id !== active}
            className="w-full flex flex-col items-center"
          >
            <div className={`bg-card border border-border overflow-hidden ${FRAME[tab.id]}`}>
              <div
                className="relative w-full overflow-hidden bg-bg"
                style={{ aspectRatio: `${tab.width} / ${tab.height}` }}
              >
                {(["dark", "light"] as const).map((theme) => (
                  <Image
                    key={`${shot.file}-${theme}`}
                    src={`/previews/${shot.file}-${theme}.webp`}
                    alt={shot.alt}
                    width={tab.width}
                    height={tab.height}
                    preload={index === 0}
                    className={`absolute inset-0 w-full h-full object-cover only-${theme}`}
                  />
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2 mt-4" role="group" aria-label={`${tab.label} képernyők`}>
              {tab.shots.map((s, i) => (
                <button
                  key={s.file}
                  type="button"
                  aria-pressed={i === index}
                  onClick={() => setShotIndex((prev) => ({ ...prev, [tab.id]: i }))}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors duration-150 cursor-pointer ${
                    i === index ? "border-primary text-primary bg-primary/10" : "border-border text-muted hover:text-fg"
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        );
      })}

      <p className="mt-5 text-xs text-muted">
        Haladóknak:{" "}
        <Link href="/docs?page=tui" className="text-fg font-bold hover:underline">parancssori változat</Link>
        {" és "}
        <Link href="/docs?page=webui" className="text-fg font-bold hover:underline">helyi webes felület</Link>
      </p>
    </div>
  );
}
