"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import type { Person, PersonField } from "@/lib/fields";
import { bulkDeletePeople } from "../admin/people/actions";
import ColumnPicker, { useHiddenColumns } from "./column-picker";

const CONFIRM_WORD_THRESHOLD = 100;

/** Colonnes qui défilent vers la droite (Prénom, Nom et Email restent fixes à gauche). */
const COLUMNS: { key: PersonField; label: string; width: string }[] = [
  { key: "phone", label: "Téléphone", width: "max-w-44" },
  { key: "job_title", label: "Poste", width: "max-w-72" },
  { key: "company", label: "Société", width: "max-w-60" },
  { key: "sector", label: "Secteur", width: "max-w-64" },
  { key: "city", label: "Ville", width: "max-w-48" },
  { key: "postal_code", label: "Code postal", width: "max-w-32" },
  { key: "region", label: "Région", width: "max-w-52" },
  { key: "country", label: "Pays", width: "max-w-40" },
  { key: "idcc", label: "IDCC", width: "max-w-32" },
  { key: "siren", label: "SIREN", width: "max-w-32" },
  { key: "siret", label: "SIRET", width: "max-w-40" },
];

/** Colonnes que l'utilisateur peut masquer (bouton « Colonnes »). */
const OPTIONAL_COLUMNS = [...COLUMNS.map(({ key, label }) => ({ key, label })), { key: "linkedin", label: "LinkedIn" }];

/** Bord ombré à droite de la dernière colonne fixe. */
const EDGE = "shadow-[6px_0_6px_-6px_rgba(15,23,42,0.25)]";
const W = { first: "w-26 truncate", last: "w-30 truncate", email: "w-52 truncate" };

type Props = {
  rows: Person[];
  total: number;
  isAdmin: boolean;
  /** Filtres courants sous forme de query string (sans pagination). */
  filterQuery: string;
  hasFilters: boolean;
  /** Emails masqués pour cet utilisateur. */
  hideEmails?: boolean;
  /** Nombre de fiches des pages précédentes (numérotation des lignes). */
  offset?: number;
};

export default function PeopleTable({ rows, total, isAdmin, filterQuery, hasFilters, hideEmails, offset = 0 }: Props) {
  // Colonnes fixes empilées à gauche. Largeurs (marges comprises) : n° (+ case à cocher) 6rem ou 4.5rem, prénom 8rem, nom 9rem, email 16rem.
  // Les largeurs sont portées par un bloc intérieur (W) : une cellule de tableau ignore max-width.
  const left = isAdmin
    ? { num: "left-0", first: "left-24", last: "left-56", email: "left-92" }
    : { num: "left-0", first: "left-18", last: "left-50", email: "left-86" };
  const numWidth = isAdmin ? "w-18" : "w-12";
  // En-tête collé en haut de la zone qui défile ; les cellules d'angle passent au-dessus de tout
  const head = (k?: keyof typeof left) => (k ? `sticky top-0 ${left[k]} z-30 bg-inherit` : "sticky top-0 z-20 bg-inherit");
  const cell = (k: keyof typeof left) => `sticky ${left[k]} z-10 bg-inherit`;
  const router = useRouter();
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [allMatching, setAllMatching] = useState(false);
  const [message, setMessage] = useState<{ ok?: string; error?: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [hidden, setHidden] = useHiddenColumns();
  const columns = COLUMNS.filter((c) => !hidden.has(c.key));
  const showLinkedin = !hidden.has("linkedin");

  async function copyLink(id: number, url: string) {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      // Presse-papiers indisponible (contexte non sécurisé) : on laisse l'utilisateur copier à la main
      prompt("Copiez le lien (Ctrl+C) :", url);
      return;
    }
    setCopiedId(id);
    setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
  }

  // Nouvelle page / nouvelle recherche : on repart d'une sélection vide
  const rowsKey = rows.map((r) => r.id).join(",");
  useEffect(() => {
    setSelected(new Set());
    setAllMatching(false);
  }, [rowsKey, filterQuery]);

  const pageAllSelected = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const count = allMatching ? total : selected.size;

  function toggle(id: number) {
    setAllMatching(false);
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  }

  function togglePage() {
    setAllMatching(false);
    setSelected(pageAllSelected ? new Set() : new Set(rows.map((r) => r.id)));
  }

  function clear() {
    setSelected(new Set());
    setAllMatching(false);
  }

  function onDelete() {
    const scope = allMatching
      ? hasFilters
        ? `les ${total} personnes correspondant à cette recherche`
        : `TOUTE la base (${total} personnes)`
      : `${count} personne${count > 1 ? "s" : ""}`;
    if (count >= CONFIRM_WORD_THRESHOLD || (allMatching && !hasFilters)) {
      const typed = prompt(`Vous allez supprimer définitivement ${scope}.\n\nTapez SUPPRIMER pour confirmer :`);
      if (typed?.trim().toUpperCase() !== "SUPPRIMER") return;
    } else if (!confirm(`Supprimer définitivement ${scope} ?`)) {
      return;
    }

    startTransition(async () => {
      const res = await bulkDeletePeople(allMatching ? { query: filterQuery } : { ids: [...selected] });
      if ("error" in res) {
        setMessage({ error: res.error });
        return;
      }
      setMessage({ ok: `${res.deleted} fiche${res.deleted > 1 ? "s" : ""} supprimée${res.deleted > 1 ? "s" : ""}.` });
      clear();
      router.push(`/search${filterQuery ? "?" + filterQuery : ""}`);
      router.refresh();
    });
  }

  return (
    <div className="space-y-3">
      {message?.ok && <p className="alert-ok">{message.ok}</p>}
      {message?.error && <p className="alert-error">{message.error}</p>}

      <div className="flex justify-end">
        <ColumnPicker columns={OPTIONAL_COLUMNS} hidden={hidden} onChange={setHidden} />
      </div>

      {isAdmin && count > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-soft bg-indigo-50 px-3 py-2 text-sm">
          <span>
            <strong>{count.toLocaleString("fr-FR")}</strong> sélectionnée{count > 1 ? "s" : ""}
            {allMatching && (hasFilters ? " (toute la recherche)" : " (toute la base)")}
          </span>
          {pageAllSelected && !allMatching && total > rows.length && (
            <button type="button" className="text-indigo-700 underline" onClick={() => setAllMatching(true)}>
              Sélectionner les {total.toLocaleString("fr-FR")} résultats{hasFilters ? " de la recherche" : " (toute la base)"}
            </button>
          )}
          <button type="button" className="text-slate-600 underline" onClick={clear}>
            Désélectionner
          </button>
          <button type="button" className="btn-danger btn-sm ml-auto" onClick={onDelete} disabled={pending}>
            {pending ? "Suppression…" : `Supprimer (${count.toLocaleString("fr-FR")})`}
          </button>
        </div>
      )}

      <div className="isolate max-h-[65vh] overflow-auto rounded-2xl bg-white shadow-soft">
        <table className="w-max min-w-full text-sm">
          <thead className="text-left text-xs font-semibold uppercase tracking-wide text-brand-dark">
            <tr className="bg-[#f9eae8]">
              <th className={`${head("num")} px-3 py-3`}>
                <div className={`${numWidth} flex items-center gap-2`}>
                  {isAdmin && (
                    <input
                      type="checkbox"
                      aria-label="Tout sélectionner sur la page"
                      checked={pageAllSelected}
                      onChange={togglePage}
                      disabled={rows.length === 0}
                    />
                  )}
                  <span>N°</span>
                </div>
              </th>
              <th className={`${head("first")} px-3 py-3`}><div className={W.first}>Prénom</div></th>
              <th className={`${head("last")} px-3 py-3`}><div className={W.last}>Nom</div></th>
              <th className={`${head("email")} ${EDGE} px-3 py-3`}><div className={W.email}>Email</div></th>
              {columns.map((c) => (
                <th key={c.label} className={`${head()} whitespace-nowrap px-3 py-3`}>{c.label}</th>
              ))}
              {showLinkedin && <th className={`${head()} whitespace-nowrap px-3 py-3`}>LinkedIn</th>}
              {isAdmin && <th className={`${head()} px-3 py-3`} />}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 align-top">
            {rows.map((p, i) => (
              <tr key={p.id} className={selected.has(p.id) || allMatching ? "bg-indigo-50" : "bg-white hover:bg-slate-50"}>
                <td className={`${cell("num")} px-3 py-3`}>
                  <div className={`${numWidth} flex items-center gap-2`}>
                    {isAdmin && (
                      <input
                        type="checkbox"
                        aria-label="Sélectionner"
                        checked={allMatching || selected.has(p.id)}
                        onChange={() => toggle(p.id)}
                      />
                    )}
                    <span className="text-xs tabular-nums text-slate-400">{(offset + i + 1).toLocaleString("fr-FR")}</span>
                  </div>
                </td>
                <td className={`${cell("first")} px-3 py-3 font-medium`}><div className={W.first} title={p.first_name ?? undefined}>{p.first_name}</div></td>
                <td className={`${cell("last")} px-3 py-3 font-medium`}><div className={W.last} title={p.last_name ?? undefined}>{p.last_name}</div></td>
                <td className={`${cell("email")} ${EDGE} px-3 py-3`}>
                  <div className={W.email} title={hideEmails ? undefined : p.email ?? undefined}>
                    {hideEmails ? <span className="text-slate-400">Masqué</span> : p.email && <a href={`mailto:${p.email}`} className="text-indigo-600 hover:underline">{p.email}</a>}
                  </div>
                </td>
                {columns.map((c) => (
                  <td key={c.label} className="whitespace-nowrap px-3 py-3">
                    <div className={`${c.width} truncate`} title={p[c.key] ?? undefined}>{p[c.key]}</div>
                  </td>
                ))}
                {showLinkedin && (
                  <td className="whitespace-nowrap px-3 py-3 text-xs leading-6">
                    {p.linkedin && /^https?:\/\//i.test(p.linkedin) && (
                      <span className="flex items-center gap-2">
                        <a href={p.linkedin} target="_blank" rel="noopener noreferrer" className="text-indigo-600 hover:underline">
                          LinkedIn
                        </a>
                        <button
                          type="button"
                          onClick={() => copyLink(p.id, p.linkedin!)}
                          title="Copier le lien LinkedIn"
                          aria-label="Copier le lien LinkedIn"
                          className="rounded-md border border-slate-200 px-1.5 py-0.5 text-[11px] text-slate-500 transition hover:border-soft hover:bg-soft/40 hover:text-brand"
                        >
                          {copiedId === p.id ? "Copié ✓" : "Copier"}
                        </button>
                      </span>
                    )}
                  </td>
                )}
                {isAdmin && (
                  <td className="whitespace-nowrap px-3 py-3 text-xs leading-6">
                    <Link href={`/admin/people/${p.id}`} className="text-slate-500 hover:text-slate-900">Modifier</Link>
                  </td>
                )}
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={columns.length + (showLinkedin ? 1 : 0) + (isAdmin ? 5 : 4)} className="px-3 py-10 text-left text-slate-500">
                  <span className="sticky left-3">Aucun résultat.</span>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
