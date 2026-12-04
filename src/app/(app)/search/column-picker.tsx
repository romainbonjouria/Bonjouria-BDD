"use client";

import { useEffect, useRef, useState } from "react";

export { useHiddenColumns } from "./table-prefs";

type Props = {
  columns: { key: string; label: string }[];
  hidden: Set<string>;
  onChange: (next: Set<string>) => void;
  /** Des colonnes ont une largeur choisie à la main : propose de revenir aux largeurs par défaut. */
  onResetWidths?: () => void;
};

/** Bouton « Colonnes » : cases à cocher pour afficher ou masquer les colonnes facultatives. */
export default function ColumnPicker({ columns, hidden, onChange, onResetWidths }: Props) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const shown = columns.filter((c) => !hidden.has(c.key)).length;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !rootRef.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function toggle(key: string) {
    const next = new Set(hidden);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    onChange(next);
  }

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        className="btn-secondary btn-sm"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-haspopup="true"
      >
        Colonnes{shown < columns.length && ` (${shown}/${columns.length})`}
      </button>
      {open && (
        <div className="absolute right-0 z-40 mt-1 w-60 rounded-xl border border-soft bg-white p-2 text-sm shadow-soft">
          <p className="px-2 pb-1 text-xs text-slate-500">Prénom, Nom et Email restent toujours affichés. Glissez le bord d&apos;un en-tête pour changer sa largeur.</p>
          <ul className="max-h-80 overflow-auto">
            {columns.map((c) => (
              <li key={c.key}>
                <label className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-soft/40">
                  <input type="checkbox" checked={!hidden.has(c.key)} onChange={() => toggle(c.key)} />
                  {c.label}
                </label>
              </li>
            ))}
          </ul>
          <div className="mt-1 flex justify-between border-t border-slate-100 px-2 pt-2 text-xs">
            <button type="button" className="text-indigo-700 hover:underline" onClick={() => onChange(new Set())}>
              Tout afficher
            </button>
            <button
              type="button"
              className="text-slate-600 hover:underline"
              onClick={() => onChange(new Set(columns.map((c) => c.key)))}
            >
              Tout masquer
            </button>
          </div>
          {onResetWidths && (
            <button
              type="button"
              className="mt-1 block w-full rounded-lg px-2 py-1.5 text-left text-xs text-slate-600 hover:bg-soft/40"
              onClick={onResetWidths}
            >
              Remettre les largeurs par défaut
            </button>
          )}
        </div>
      )}
    </div>
  );
}
