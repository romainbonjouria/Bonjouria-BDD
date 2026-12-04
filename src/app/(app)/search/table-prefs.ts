"use client";

import { useMemo, useSyncExternalStore } from "react";

// Préférences d'affichage du tableau de recherche (colonnes masquées, largeurs),
// mémorisées dans le navigateur de chaque utilisateur.
const HIDDEN_KEY = "bonjouria.search.hiddenColumns";
const WIDTHS_KEY = "bonjouria.search.columnWidths";
const CHANGE_EVENT = "bonjouria:table-prefs";

export const MIN_COLUMN_WIDTH = 48;
export const MAX_COLUMN_WIDTH = 800;
export const clampWidth = (w: number) => Math.round(Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, w)));

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

function read(key: string, fallback: string) {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Stockage indisponible (navigation privée stricte) : le choix ne sera pas conservé
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function parse<T>(raw: string, check: (v: unknown) => T, fallback: T): T {
  try {
    return check(JSON.parse(raw));
  } catch {
    return fallback;
  }
}

/** Ensemble des colonnes masquées, et fonction pour le remplacer. */
export function useHiddenColumns() {
  const raw = useSyncExternalStore(subscribe, () => read(HIDDEN_KEY, "[]"), () => "[]");
  const hidden = useMemo(
    () => parse(raw, (v) => new Set<string>(Array.isArray(v) ? v.filter((k) => typeof k === "string") : []), new Set<string>()),
    [raw],
  );
  const setHidden = (next: Set<string>) => write(HIDDEN_KEY, [...next]);
  return [hidden, setHidden] as const;
}

const toWidths = (v: unknown): Record<string, number> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  return Object.fromEntries(
    Object.entries(v).filter(([, w]) => typeof w === "number" && Number.isFinite(w)).map(([k, w]) => [k, clampWidth(w as number)]),
  );
};

/** Largeurs choisies par l'utilisateur (en px, contenu de la cellule hors marges), par colonne. */
export function useColumnWidths() {
  const raw = useSyncExternalStore(subscribe, () => read(WIDTHS_KEY, "{}"), () => "{}");
  const widths = useMemo(() => parse(raw, toWidths, {}), [raw]);
  /** Fixe la largeur d'une colonne ; null la remet à sa largeur par défaut. */
  const setWidth = (key: string, width: number | null) => {
    const next = parse(read(WIDTHS_KEY, "{}"), toWidths, {});
    if (width === null) delete next[key];
    else next[key] = clampWidth(width);
    write(WIDTHS_KEY, next);
  };
  const resetWidths = () => write(WIDTHS_KEY, {});
  return { widths, setWidth, resetWidths };
}
