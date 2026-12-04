"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { SUGGEST_FIELDS, SUGGEST_MIN_CHARS, type FilterColumn } from "@/lib/fields";

type Suggestion = { value: string; count: number };

type Props = {
  field: FilterColumn;
  value: string;
  onChange: (value: string) => void;
  /** Opérateur à plusieurs valeurs (« valeur 1, valeur 2 ») : la suggestion remplace la valeur en cours de saisie. */
  multiple: boolean;
  /** Entrée sans suggestion choisie (ex. appliquer les filtres). */
  onEnter: () => void;
  placeholder: string;
  /**
   * Reste de la recherche (query string : recherche libre, liste, espace, autres filtres) :
   * le nombre affiché à côté d'une valeur compte les fiches qui y répondent aussi.
   */
  context: string;
};

// Réponses déjà reçues (champ + contexte + texte), pour ne pas redemander en effaçant / retapant
const cache = new Map<string, Suggestion[]>();
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Texte saisi en ce moment : toute la valeur, ou le dernier élément d'une liste « a, b, c ». */
const currentToken = (value: string, multiple: boolean) => (multiple ? (value.split(/[,;]/).pop() ?? "") : value).trim();

/** Met en gras la partie qui correspond au texte saisi (accents et casse ignorés). */
function highlight(text: string, token: string): ReactNode {
  if (!token) return text;
  const i = fold(text).indexOf(fold(token));
  if (i < 0) return text;
  return (
    <>
      {text.slice(0, i)}
      <strong className="font-semibold text-ink">{text.slice(i, i + token.length)}</strong>
      {text.slice(i + token.length)}
    </>
  );
}

/** Champ « valeur » d'un filtre, avec les valeurs existantes et leur nombre de fiches dès 3 lettres. */
export default function ValueInput({ field, value, onChange, multiple, onEnter, placeholder, context }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  // Suggestions reçues, avec la demande à laquelle elles répondent (champ, contexte, texte)
  const [result, setResult] = useState<{ key: string; items: Suggestion[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(-1);
  const [dismissed, setDismissed] = useState(false);

  const enabled = (SUGGEST_FIELDS as readonly string[]).includes(field);
  const token = currentToken(value, multiple);
  // Rien avant 3 lettres
  const wanted = enabled && focused && !dismissed && token.length >= SUGGEST_MIN_CHARS;
  const key = `${field}|${context}|${fold(token)}`;
  // Jamais de suggestions d'une autre demande (ancien champ ou ancien texte) : on ne pourrait pas les distinguer
  const items = result?.key === key ? result.items : (cache.get(key) ?? null);

  useEffect(() => {
    if (!wanted || cache.has(key)) return;
    const ctrl = new AbortController();
    // Petite attente : une seule requête quand on tape vite
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams(context);
        params.set("field", field);
        params.set("text", token);
        const res = await fetch(`/api/suggest?${params}`, { signal: ctrl.signal });
        const data: Suggestion[] = res.ok ? await res.json() : [];
        cache.set(key, data);
        setResult({ key, items: data });
      } catch {
        // Requête annulée (nouvelle frappe) ou réseau indisponible : on garde l'affichage précédent
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
      setLoading(false);
    };
  }, [wanted, key, field, token, context]);

  // Nouvelle liste : aucune ligne présélectionnée
  useEffect(() => setActive(-1), [key]);

  const open = wanted && (items !== null || loading);
  const shown = wanted ? (items ?? []) : [];

  function choose(s: Suggestion) {
    if (multiple) {
      // Remplace l'élément en cours de saisie, garde les précédents, et prépare le suivant
      const parts = value.split(/[,;]/).map((p) => p.trim());
      parts[parts.length - 1] = s.value;
      onChange(parts.filter(Boolean).join(", ") + ", ");
    } else {
      onChange(s.value);
      setDismissed(true);
    }
    setActive(-1);
    inputRef.current?.focus();
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (open && shown.length > 0 && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      setActive((i) => (e.key === "ArrowDown" ? (i + 1) % shown.length : (i <= 0 ? shown.length - 1 : i - 1)));
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (open && active >= 0 && shown[active]) choose(shown[active]);
      else onEnter();
      return;
    }
    if (e.key === "Escape" && open) {
      // Ferme les suggestions sans fermer le panneau des filtres (qui ignore une touche déjà traitée)
      e.preventDefault();
      e.stopPropagation();
      setDismissed(true);
    }
  }

  return (
    <div className="relative">
      <input
        ref={inputRef}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setDismissed(false);
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        className="input py-2"
        aria-label="Valeur"
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        autoComplete="off"
      />
      {enabled && focused && !dismissed && token.length > 0 && token.length < SUGGEST_MIN_CHARS && (
        <p className="absolute left-0 top-full z-50 mt-1 rounded-lg bg-white px-3 py-1.5 text-xs text-slate-400 shadow-soft">
          Tapez au moins {SUGGEST_MIN_CHARS} lettres pour voir les valeurs existantes
        </p>
      )}
      {open && (
        <ul
          role="listbox"
          // Garder le focus dans le champ : le clic choisit sans fermer la liste avant
          onMouseDown={(e) => e.preventDefault()}
          className="absolute left-0 top-full z-50 mt-1 max-h-72 w-full min-w-64 overflow-y-auto rounded-xl border border-soft bg-white p-1 text-sm shadow-soft"
        >
          {shown.map((s, i) => (
            <li
              key={s.value}
              role="option"
              aria-selected={i === active}
              onMouseEnter={() => setActive(i)}
              onClick={() => choose(s)}
              className={`flex cursor-pointer items-center gap-3 rounded-lg px-3 py-1.5 ${i === active ? "bg-soft/60" : ""}`}
            >
              <span className="min-w-0 flex-1 truncate text-slate-700" title={s.value}>{highlight(s.value, token)}</span>
              <span className="shrink-0 text-xs tabular-nums text-slate-400">{s.count.toLocaleString("fr-FR")}</span>
            </li>
          ))}
          {!loading && items?.length === 0 && (
            <li className="px-3 py-1.5 text-xs text-slate-400">Aucune valeur existante ne contient « {token} »</li>
          )}
          {loading && shown.length === 0 && <li className="px-3 py-1.5 text-xs text-slate-400">Recherche…</li>}
        </ul>
      )}
    </div>
  );
}
