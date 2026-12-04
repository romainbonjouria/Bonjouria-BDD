"use client";

import { useEffect, useRef, useState } from "react";
import {
  FILTER_COLUMNS, FILTER_OPERATORS, LIST_OPERATORS, NO_VALUE_OPERATORS, countActive, isGroup,
  type Conjunction, type FilterColumn, type FilterOperator, type FilterRule, type FilterTree,
} from "@/lib/fields";
import ValueInput from "./value-input";

type Props = {
  initial?: FilterTree;
  /**
   * Reste de la recherche affichée (query string sans les filtres : recherche libre, liste, espace).
   * Les nombres suggérés à côté des valeurs en tiennent compte.
   */
  baseQuery: string;
  /** Utilisateur sans accès aux emails : seulement « est vide » / « n'est pas vide » sur l'email */
  emailPresenceOnly: boolean;
};

const EMPTY: FilterTree = { conj: "and", items: [] };
const newRule = (): FilterRule => ({ field: "job_title", op: "contains", value: "" });
const PRESENCE_OPS: readonly FilterOperator[] = NO_VALUE_OPERATORS;

/** Chemin d'une condition : [index dans la liste] ou [index du groupe, index dans le groupe]. */
type Path = [number] | [number, number];

/**
 * Bouton « Filtres » qui ouvre un panneau de conditions : champ, opérateur (égal à, contient…), valeur,
 * reliées par ET ou OU, avec des groupes de conditions. La recherche se relance à la fermeture du panneau.
 */
export default function FilterBuilder({ initial, baseQuery, emailPresenceOnly }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const [tree, setTree] = useState<FilterTree>(initial ?? EMPTY);

  const json = JSON.stringify(tree);
  const changed = json !== JSON.stringify(initial ?? EMPTY);
  const applied = countActive(initial);

  function close() {
    setOpen(false);
    setMenu(null);
    if (changed) setTimeout(() => rootRef.current?.closest("form")?.requestSubmit());
  }

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) close();
      else if (!(e.target as HTMLElement).closest("[data-menu]")) setMenu(null);
    };
    // Une touche déjà traitée (ex. Échap qui ferme les suggestions d'une valeur) ne ferme pas le panneau
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && (menu ? setMenu(null) : close());
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  });

  /** Modifie une copie de l'arbre. */
  function edit(fn: (t: FilterTree) => void) {
    setTree((cur) => {
      const copy = structuredClone(cur);
      fn(copy);
      return copy;
    });
    setMenu(null);
  }

  function ruleAt(t: FilterTree, p: Path): FilterRule {
    const item = t.items[p[0]];
    return isGroup(item) ? item.rules[p[1]!] : item;
  }

  function changeRule(p: Path, patch: Partial<FilterRule>) {
    edit((t) => {
      const r = ruleAt(t, p);
      Object.assign(r, patch);
      if (emailPresenceOnly && r.field === "email" && !PRESENCE_OPS.includes(r.op)) r.op = "not_empty";
    });
  }

  function removeRule(p: Path) {
    edit((t) => {
      if (p.length === 1) t.items.splice(p[0], 1);
      else {
        const g = t.items[p[0]];
        if (isGroup(g)) {
          g.rules.splice(p[1], 1);
          if (g.rules.length === 0) t.items.splice(p[0], 1);
        }
      }
    });
  }

  function duplicateRule(p: Path) {
    edit((t) => {
      const copy = structuredClone(ruleAt(t, p));
      if (p.length === 1) t.items.splice(p[0] + 1, 0, copy);
      else {
        const g = t.items[p[0]];
        if (isGroup(g)) g.rules.splice(p[1] + 1, 0, copy);
      }
    });
  }

  /**
   * Contexte des suggestions d'une condition : le reste de la recherche et les autres conditions du panneau
   * (même pas encore appliquées), sans la condition en cours de saisie.
   */
  function contextFor(p: Path) {
    const t = structuredClone(tree);
    if (p.length === 1) t.items.splice(p[0], 1);
    else {
      const g = t.items[p[0]];
      if (isGroup(g)) {
        g.rules.splice(p[1], 1);
        if (!g.rules.length) t.items.splice(p[0], 1);
      }
    }
    const params = new URLSearchParams(baseQuery);
    if (t.items.length) params.set("f", JSON.stringify(t));
    return params.toString();
  }

  const opsFor = (field: FilterColumn) =>
    emailPresenceOnly && field === "email" ? FILTER_OPERATORS.filter((o) => PRESENCE_OPS.includes(o.key)) : FILTER_OPERATORS;

  /** Colonne de gauche : « Où », puis le choix ET / OU sur la 2e ligne, rappelé en texte sur les suivantes. */
  function prefix(index: number, conj: Conjunction, setConj: (c: Conjunction) => void) {
    if (index === 0) return <span className="block px-2 text-sm font-medium text-slate-700">Où</span>;
    if (index === 1)
      return (
        <select
          value={conj}
          onChange={(e) => setConj(e.target.value as Conjunction)}
          className="w-full cursor-pointer rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm font-medium text-slate-700 hover:border-brand focus:border-brand focus:outline-none"
          aria-label="Relier les conditions par"
        >
          <option value="and">Et</option>
          <option value="or">Ou</option>
        </select>
      );
    return <span className="block px-2 text-sm font-medium text-slate-700">{conj === "and" ? "Et" : "Ou"}</span>;
  }

  function actions(id: string, off: boolean | undefined, toggle: () => void, items: { label: string; run: () => void; danger?: boolean }[]) {
    return (
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          onClick={toggle}
          className="rounded-lg p-1.5 text-slate-400 hover:bg-soft/40 hover:text-slate-700"
          title={off ? "Réactiver" : "Désactiver sans supprimer"}
        >
          {off ? <EyeOffIcon /> : <EyeIcon />}
        </button>
        <div className="relative" data-menu>
          <button
            type="button"
            onClick={() => setMenu(menu === id ? null : id)}
            className="rounded-lg px-1.5 py-1 text-slate-400 hover:bg-soft/40 hover:text-slate-700"
            aria-label="Plus d'actions"
          >
            ···
          </button>
          {menu === id && (
            <div className="absolute right-0 z-40 mt-1 w-44 rounded-xl border border-soft bg-white p-1 text-sm shadow-soft">
              {items.map((it) => (
                <button
                  key={it.label}
                  type="button"
                  onClick={it.run}
                  className={`block w-full rounded-lg px-3 py-1.5 text-left hover:bg-soft/40 ${it.danger ? "text-red-600" : ""}`}
                >
                  {it.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  function ruleFields(r: FilterRule, p: Path) {
    const list = LIST_OPERATORS.includes(r.op);
    return (
      <>
        <select value={r.field} onChange={(e) => changeRule(p, { field: e.target.value as FilterColumn })} className="input py-2" aria-label="Champ">
          {FILTER_COLUMNS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
        </select>
        <select value={r.op} onChange={(e) => changeRule(p, { op: e.target.value as FilterOperator })} className="input py-2" aria-label="Opérateur">
          {opsFor(r.field).map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
        </select>
        {NO_VALUE_OPERATORS.includes(r.op) ? (
          <span />
        ) : (
          <ValueInput
            field={r.field}
            value={r.value}
            onChange={(value) => changeRule(p, { value })}
            multiple={list}
            onEnter={close}
            placeholder={list ? "valeur 1, valeur 2…" : r.field === "idcc" ? "ex. 1486" : "Valeur"}
            context={contextFor(p)}
          />
        )}
      </>
    );
  }

  const ROW = "grid grid-cols-[5rem_minmax(0,1fr)_minmax(0,11rem)_minmax(0,1fr)_auto] items-center gap-2";

  return (
    <div ref={rootRef} className="relative">
      {tree.items.length > 0 && <input type="hidden" name="f" value={json} />}
      <button
        type="button"
        onClick={() => (open ? close() : setOpen(true))}
        aria-expanded={open}
        className={`btn-secondary gap-2 ${applied ? "border-brand bg-indigo-50 text-brand" : ""}`}
      >
        <FunnelIcon />
        Filtres
        {applied > 0 && <span className="rounded-full bg-brand px-2 py-0.5 text-xs font-semibold text-white">{applied}</span>}
      </button>

      {open && (
        <div className="absolute left-0 z-30 mt-2 w-[min(58rem,calc(100vw-3rem))] rounded-2xl border border-soft bg-white p-4 shadow-soft">
          {tree.items.length === 0 && <p className="mb-3 text-sm text-slate-500">Aucun filtre. Ajoutez une condition pour affiner la recherche.</p>}

          <div className="space-y-2">
            {tree.items.map((item, i) => {
              const setTopConj = (c: Conjunction) => edit((t) => void (t.conj = c));
              if (!isGroup(item)) {
                return (
                  <div key={i} className={`${ROW} ${item.off ? "opacity-50" : ""}`}>
                    {prefix(i, tree.conj, setTopConj)}
                    {ruleFields(item, [i])}
                    {actions(`r${i}`, item.off, () => changeRule([i], { off: !item.off }), [
                      { label: "Dupliquer", run: () => duplicateRule([i]) },
                      { label: "Mettre dans un groupe", run: () => edit((t) => void (t.items[i] = { conj: "or", rules: [item] })) },
                      { label: "Supprimer", run: () => removeRule([i]), danger: true },
                    ])}
                  </div>
                );
              }
              return (
                <div key={i} className="grid grid-cols-[5rem_minmax(0,1fr)] items-start gap-2">
                  <div className="pt-2">{prefix(i, tree.conj, setTopConj)}</div>
                  <div className={`rounded-xl border border-slate-200 bg-slate-50 p-3 ${item.off ? "opacity-50" : ""}`}>
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-sm text-slate-600">Groupe de filtres</span>
                      {actions(`g${i}`, item.off, () => edit((t) => { const g = t.items[i]; if (isGroup(g)) g.off = !g.off; }), [
                        { label: "Dupliquer le groupe", run: () => edit((t) => void t.items.splice(i + 1, 0, structuredClone(t.items[i]))) },
                        { label: "Supprimer le groupe", run: () => edit((t) => void t.items.splice(i, 1)), danger: true },
                      ])}
                    </div>
                    <div className="space-y-2">
                      {item.rules.map((r, j) => {
                        const setGroupConj = (c: Conjunction) => edit((t) => { const g = t.items[i]; if (isGroup(g)) g.conj = c; });
                        return (
                          <div key={j} className={`${ROW} ${r.off ? "opacity-50" : ""}`}>
                            {prefix(j, item.conj, setGroupConj)}
                            {ruleFields(r, [i, j])}
                            {actions(`r${i}.${j}`, r.off, () => changeRule([i, j], { off: !r.off }), [
                              { label: "Dupliquer", run: () => duplicateRule([i, j]) },
                              { label: "Supprimer", run: () => removeRule([i, j]), danger: true },
                            ])}
                          </div>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      onClick={() => edit((t) => { const g = t.items[i]; if (isGroup(g)) g.rules.push(newRule()); })}
                      className="mt-2 text-sm text-slate-600 hover:text-brand"
                    >
                      + Ajouter un filtre
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-soft/60 pt-3 text-sm">
            <button type="button" onClick={() => edit((t) => void t.items.push(newRule()))} className="text-slate-700 hover:text-brand">
              + Ajouter un filtre
            </button>
            <button type="button" onClick={() => edit((t) => void t.items.push({ conj: "or", rules: [newRule()] }))} className="text-slate-700 hover:text-brand">
              + Ajouter un groupe de filtres
            </button>
            {tree.items.length > 0 && (
              <button type="button" onClick={() => edit((t) => void (t.items = []))} className="text-red-600 hover:text-red-700">
                ✕ Effacer les filtres
              </button>
            )}
            <button type="button" onClick={close} className="btn-primary btn-sm ml-auto">
              Appliquer
            </button>
          </div>

        </div>
      )}
    </div>
  );
}

function FunnelIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M3 4h18l-7 8.5V19l-4 2v-8.5L3 4z" />
    </svg>
  );
}

function EyeIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function EyeOffIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M3 3l18 18" />
      <path d="M10.6 5.1A10.5 10.5 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6C3.8 8.4 2 12 2 12s3.5 7 10 7c1.8 0 3.4-.5 4.8-1.3" />
      <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
    </svg>
  );
}
