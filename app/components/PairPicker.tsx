'use client';

import { CORRIDORS, type CurrencyCode } from '../lib/fx';

interface PairPickerProps {
  selected: CurrencyCode;
  onSelect: (code: CurrencyCode) => void;
}

/** Horizontal currency chips used on the chart / trade pages. */
export default function PairPicker({ selected, onSelect }: PairPickerProps) {
  return (
    <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-1" role="group" aria-label="Devise">
      {CORRIDORS.map((c) => {
        const active = c.code === selected;
        return (
          <button
            key={c.code}
            type="button"
            onClick={() => onSelect(c.code)}
            aria-pressed={active}
            className={`flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-2 text-[12px] font-semibold transition ${
              active
                ? 'border-transparent bg-[color:var(--accent)] text-[color:var(--accent-ink)]'
                : 'border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] text-[color:var(--text-secondary)] hover:border-[color:var(--border-strong)] hover:text-[color:var(--text-primary)]'
            }`}
          >
            <span className="text-[13px] leading-none">{c.flag}</span>
            {c.code}
          </button>
        );
      })}
    </div>
  );
}
