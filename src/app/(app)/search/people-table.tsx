"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useEffect, useState, useTransition, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { DEFAULT_PAGE_SIZE, PAGE_SIZES, SORT_KEYS, type Person, type PersonField, type Sort } from "@/lib/fields";
import { bulkDeletePeople } from "../admin/people/actions";
import { removeFromList } from "../lists/actions";
import AddToList, { type ListOption } from "./add-to-list";
import ColumnPicker from "./column-picker";
import PersonDrawer from "./person-drawer";
import { clampWidth, useColumnWidths, useHiddenColumns } from "./table-prefs";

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
/** Marges horizontales d'une cellule (px-3 de chaque côté), en px. */
const PAD = 24;
/** Largeurs par défaut (contenu hors marges, en px) des colonnes fixes ; les autres s'ajustent au contenu jusqu'à leur max-w. */
const FIXED_DEFAULT: Record<string, number> = { first_name: 104, last_name: 120, email: 208 };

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
  /** Tri courant (null : nom, prénom) et nombre de lignes par page. */
  sort: Sort | null;
  pageSize: number;
  /** Listes où l'utilisateur peut ajouter des contacts. */
  lists: ListOption[];
  /** Liste affichée en ce moment (recherche limitée à ses contacts). dynamic : liste à jour, sans retrait à la main. */
  currentList?: { id: number; name: string; dynamic?: boolean } | null;
};

const SORTABLE = new Set<string>(SORT_KEYS);

export default function PeopleTable({
  rows, total, isAdmin, filterQuery, hasFilters, hideEmails, offset = 0, sort, pageSize, lists, currentList,
}: Props) {
  const { widths, setWidth, resetWidths } = useColumnWidths();
  // Largeur en cours de glissement (appliquée tout de suite, enregistrée au relâchement)
  const [drag, setDrag] = useState<{ key: string; width: number } | null>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const widthOf = (key: string): number | undefined => (drag?.key === key ? drag.width : (widths[key] ?? FIXED_DEFAULT[key]));
  // Les largeurs sont portées par un bloc intérieur : une cellule de tableau ignore max-width.
  const box = (key: string): CSSProperties | undefined => {
    const w = widthOf(key);
    return w ? { width: w, maxWidth: w } : undefined;
  };

  // Colonnes fixes empilées à gauche : chacune commence où finit la précédente (marges comprises).
  const numWidth = 72;
  const firstLeft = numWidth + PAD;
  const lastLeft = firstLeft + widthOf("first_name")! + PAD;
  const left = { num: 0, first: firstLeft, last: lastLeft, email: lastLeft + widthOf("last_name")! + PAD };
  const at = (k: keyof typeof left): CSSProperties => ({ left: left[k] });
  // En-tête collé en haut de la zone qui défile ; les cellules d'angle passent au-dessus de tout
  const head = (corner?: boolean) => (corner ? "sticky top-0 z-30 bg-inherit" : "sticky top-0 z-20 bg-inherit");
  const cell = "sticky z-10 bg-inherit";

  /** Glisser le bord droit d'un en-tête change la largeur de la colonne. */
  function startResize(e: ReactPointerEvent<HTMLElement>, key: string) {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    const inner = handle.parentElement?.querySelector<HTMLElement>("[data-col]");
    const start = clampWidth(inner?.getBoundingClientRect().width ?? widthOf(key) ?? 120);
    const x0 = e.clientX;
    let width = start;
    handle.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      width = clampWidth(start + ev.clientX - x0);
      setDrag({ key, width });
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      if (width !== start) setWidth(key, width);
      setDrag(null);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  }

  /** Double-clic sur le bord : la colonne prend la largeur de son texte le plus long sur la page. */
  function fitToContent(key: string) {
    let max = 0;
    tableRef.current?.querySelectorAll<HTMLElement>(`[data-col="${key}"]`).forEach((el) => {
      max = Math.max(max, el.scrollWidth);
    });
    if (max > 0) setWidth(key, max + 2);
  }

  const resizer = (key: string, label: string) => (
    <span
      role="separator"
      aria-orientation="vertical"
      aria-label={`Largeur de la colonne ${label}`}
      title="Glisser pour changer la largeur · double-clic pour ajuster au texte"
      onPointerDown={(e) => startResize(e, key)}
      onDoubleClick={() => fitToContent(key)}
      className={`absolute right-0 top-0 z-10 h-full w-2 cursor-col-resize touch-none select-none border-r-2 transition-colors hover:border-brand/60 ${drag?.key === key ? "border-brand" : "border-transparent"}`}
    />
  );
  const router = useRouter();
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [allMatching, setAllMatching] = useState(false);
  const [message, setMessage] = useState<{ ok?: string; error?: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [hidden, setHidden] = useHiddenColumns();
  const columns = COLUMNS.filter((c) => !hidden.has(c.key));
  const showLinkedin = !hidden.has("linkedin");
  // Fiche ouverte dans le panneau latéral (position dans la page)
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  /** Lien vers la recherche courante avec d'autres paramètres d'affichage (retour en page 1). */
  function hrefWith(over: Record<string, string | null>) {
    const p = new URLSearchParams(filterQuery);
    const view: Record<string, string | null> = {
      sort: sort?.key ?? null,
      dir: sort?.dir ?? null,
      size: pageSize !== DEFAULT_PAGE_SIZE ? String(pageSize) : null,
      ...over,
    };
    for (const [k, v] of Object.entries(view)) if (v) p.set(k, v);
    const q = p.toString();
    return `/search${q ? "?" + q : ""}`;
  }

  /** En-tête cliquable : croissant, puis décroissant, puis retour à l'ordre par défaut. */
  function sortLabel(key: string, label: string) {
    if (!SORTABLE.has(key) || (key === "email" && hideEmails)) return label;
    const active = sort?.key === key ? sort.dir : null;
    const next = active === "asc" ? { sort: key, dir: "desc" } : active === "desc" ? { sort: null, dir: null } : { sort: key, dir: "asc" };
    return (
      <Link
        href={hrefWith(next)}
        scroll={false}
        className={`inline-flex items-center gap-1 hover:text-brand ${active ? "text-brand" : ""}`}
        title={active === "asc" ? "Trié de A à Z · cliquer pour Z à A" : active === "desc" ? "Trié de Z à A · cliquer pour revenir à l'ordre par défaut" : "Trier de A à Z"}
      >
        {label}
        <span aria-hidden className={active ? "" : "text-slate-300"}>{active === "asc" ? "▲" : active === "desc" ? "▼" : "↕"}</span>
      </Link>
    );
  }

  /** Clic sur une ligne (hors lien, bouton, case, poignée, sélection de texte) : ouvre la fiche. */
  function onRowClick(e: ReactMouseEvent, i: number) {
    if ((e.target as HTMLElement).closest("a, button, input, label, [role=separator]")) return;
    if (window.getSelection()?.toString()) return;
    setOpenIndex(i);
  }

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
    setOpenIndex(null);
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

  /** Contacts visés par une action groupée. */
  const selection = () => (allMatching ? { query: filterQuery } : { ids: [...selected] });

  function onRemoveFromList() {
    if (!currentList) return;
    if (!confirm(`Retirer ${count.toLocaleString("fr-FR")} contact${count > 1 ? "s" : ""} de la liste « ${currentList.name} » ? Les fiches sont conservées.`)) return;
    startTransition(async () => {
      const res = await removeFromList(currentList.id, selection());
      if ("error" in res) return setMessage({ error: res.error });
      setMessage({ ok: `${res.removed} contact${res.removed > 1 ? "s" : ""} retiré${res.removed > 1 ? "s" : ""} de la liste.` });
      clear();
      router.refresh();
    });
  }

  const opened = openIndex !== null ? rows[openIndex] : undefined;

  return (
    <div className="space-y-3">
      {message?.ok && <p className="alert-ok">{message.ok}</p>}
      {message?.error && <p className="alert-error">{message.error}</p>}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm text-slate-600">
          Afficher
          <select
            value={pageSize}
            onChange={(e) => router.push(hrefWith({ size: Number(e.target.value) === DEFAULT_PAGE_SIZE ? null : e.target.value }), { scroll: false })}
            className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm outline-none focus:border-brand"
          >
            {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
          lignes par page
        </label>
        <ColumnPicker
          columns={OPTIONAL_COLUMNS}
          hidden={hidden}
          onChange={setHidden}
          onResetWidths={Object.keys(widths).length > 0 ? resetWidths : undefined}
        />
      </div>

      {count > 0 && (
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
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <AddToList lists={lists} selection={selection} excludeId={currentList?.id} align="right" />
            {currentList && !currentList.dynamic && (
              <button type="button" className="btn-secondary btn-sm" onClick={onRemoveFromList} disabled={pending}>
                Retirer de la liste
              </button>
            )}
            {isAdmin && (
              <button type="button" className="btn-danger btn-sm" onClick={onDelete} disabled={pending}>
                {pending ? "Suppression…" : `Supprimer ${currentList ? "les fiches " : ""}(${count.toLocaleString("fr-FR")})`}
              </button>
            )}
          </div>
        </div>
      )}

      <div className="isolate max-h-[65vh] overflow-auto rounded-2xl bg-white shadow-soft">
        <table ref={tableRef} className={`w-max min-w-full text-sm ${drag ? "cursor-col-resize select-none" : ""}`}>
          <thead className="text-left text-xs font-semibold uppercase tracking-wide text-brand-dark">
            <tr className="bg-[#f9eae8]">
              <th className={`${head(true)} px-3 py-3`} style={at("num")}>
                <div className="flex items-center gap-2" style={{ width: numWidth }}>
                  <input
                    type="checkbox"
                    aria-label="Tout sélectionner sur la page"
                    checked={pageAllSelected}
                    onChange={togglePage}
                    disabled={rows.length === 0}
                  />
                  <span>N°</span>
                </div>
              </th>
              <th className={`${head(true)} px-3 py-3`} style={at("first")}>
                <div data-col="first_name" className="truncate" style={box("first_name")}>{sortLabel("first_name", "Prénom")}</div>
                {resizer("first_name", "Prénom")}
              </th>
              <th className={`${head(true)} px-3 py-3`} style={at("last")}>
                <div data-col="last_name" className="truncate" style={box("last_name")}>{sortLabel("last_name", "Nom")}</div>
                {resizer("last_name", "Nom")}
              </th>
              <th className={`${head(true)} ${EDGE} px-3 py-3`} style={at("email")}>
                <div data-col="email" className="truncate" style={box("email")}>{sortLabel("email", "Email")}</div>
                {resizer("email", "Email")}
              </th>
              {columns.map((c) => (
                <th key={c.label} className={`${head()} whitespace-nowrap px-3 py-3`}>
                  <div data-col={c.key} className="truncate" style={box(c.key)}>{sortLabel(c.key, c.label)}</div>
                  {resizer(c.key, c.label)}
                </th>
              ))}
              {showLinkedin && (
                <th className={`${head()} whitespace-nowrap px-3 py-3`}>
                  <div data-col="linkedin" className="truncate" style={box("linkedin")}>LinkedIn</div>
                  {resizer("linkedin", "LinkedIn")}
                </th>
              )}
              {isAdmin && <th className={`${head()} px-3 py-3`} />}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 align-top">
            {rows.map((p, i) => (
              <tr
                key={p.id}
                onClick={(e) => onRowClick(e, i)}
                className={`cursor-pointer ${openIndex === i ? "bg-soft/50" : selected.has(p.id) || allMatching ? "bg-indigo-50" : "bg-white hover:bg-slate-50"}`}
              >
                <td className={`${cell} px-3 py-3`} style={at("num")}>
                  <div className="flex items-center gap-2" style={{ width: numWidth }}>
                    <input
                      type="checkbox"
                      aria-label="Sélectionner"
                      checked={allMatching || selected.has(p.id)}
                      onChange={() => toggle(p.id)}
                    />
                    <span className="text-xs tabular-nums text-slate-400">{(offset + i + 1).toLocaleString("fr-FR")}</span>
                  </div>
                </td>
                <td className={`${cell} px-3 py-3 font-medium`} style={at("first")}>
                  <div data-col="first_name" className="truncate" style={box("first_name")} title={p.first_name ?? undefined}>{p.first_name}</div>
                </td>
                <td className={`${cell} px-3 py-3 font-medium`} style={at("last")}>
                  <div data-col="last_name" className="truncate" style={box("last_name")} title={p.last_name ?? undefined}>{p.last_name}</div>
                </td>
                <td className={`${cell} ${EDGE} px-3 py-3`} style={at("email")}>
                  <div data-col="email" className="truncate" style={box("email")} title={hideEmails ? undefined : p.email ?? undefined}>
                    {hideEmails ? <span className="text-slate-400">Masqué</span> : p.email && <a href={`mailto:${p.email}`} className="text-indigo-600 hover:underline">{p.email}</a>}
                  </div>
                </td>
                {columns.map((c) => (
                  <td key={c.label} className="whitespace-nowrap px-3 py-3">
                    <div data-col={c.key} className={`${c.width} truncate`} style={box(c.key)} title={p[c.key] ?? undefined}>{p[c.key]}</div>
                  </td>
                ))}
                {showLinkedin && (
                  <td className="whitespace-nowrap px-3 py-3 text-xs leading-6">
                    <div data-col="linkedin" className="w-max overflow-hidden" style={box("linkedin")}>
                      {p.linkedin && /^https?:\/\//i.test(p.linkedin) && (
                        <span className="flex w-max items-center gap-2">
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
                    </div>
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

      {opened && openIndex !== null && (
        <PersonDrawer
          key={opened.id}
          person={opened}
          hideEmails={hideEmails}
          isAdmin={isAdmin}
          lists={lists}
          position={{ index: openIndex, count: rows.length }}
          onPrev={openIndex > 0 ? () => setOpenIndex(openIndex - 1) : undefined}
          onNext={openIndex < rows.length - 1 ? () => setOpenIndex(openIndex + 1) : undefined}
          onClose={() => setOpenIndex(null)}
        />
      )}
    </div>
  );
}
