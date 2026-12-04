"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

// Colonnes masquées du tableau de recherche, mémorisées dans le navigateur de chaque utilisateur.
const STORAGE_KEY = "bonjouria.search.hiddenColumns";
const CHANGE_EVENT = "bonjouria:hidden-columns";

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

function readStorage() {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? "[]";
  } catch {
    return "[]";
  }
}

/** Ensemble des colonnes masquées, et fonction pour le remplacer. */
export function useHiddenColumns() {
  const raw = useSyncExternalStore(subscribe, readStorage, () => "[]");
  const hidden = useMemo(() => {
    try {
      const list = JSON.parse(raw);
      return new Set<string>(Array.isArray(list) ? list.filter((k) => typeof k === "string") : []);
    } catch {
      return new Set<string>();
    }
  }, [raw]);
  const setHidden = (next: Set<string>) => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify([...next]));
    } catch {
      // Stockage indisponible (navigation privée stricte) : le choix ne sera pas conservé
    }
    window.dispatchEvent(new Event(CHANGE_EVENT));
  };
  return [hidden, setHidden] as const;
}

type Props = {
  columns: { key: string; label: string }[];
  hidden: Set<string>;
  onChange: (next: Set<string>) => void;
};

/** Bouton « Colonnes » : cases à cocher pour afficher ou masquer les colonnes facultatives. */
export default function ColumnPicker({ columns, hidden, onChange }: Props) {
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
          <p className="px-2 pb-1 text-xs text-slate-500">Prénom, Nom et Email restent toujours affichés.</p>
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
        </div>
      )}
    </div>
  );
}
