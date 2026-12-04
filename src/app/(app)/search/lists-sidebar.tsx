"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type DragEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  deleteFolder, deleteList, moveList, newFolder, renameFolder, renameList, setFolderShared, setHidden, setListShared,
} from "../lists/actions";

export type SidebarFolder = {
  id: number;
  name: string;
  shared: boolean;
  canManage: boolean;
  mine: boolean;
  /** Dossier d'un collègue masqué par l'utilisateur. */
  hidden: boolean;
};
export type SidebarList = {
  id: number;
  name: string;
  folderId: number | null;
  shared: boolean;
  /** Liste à jour automatiquement (filtres rejoués). */
  dynamic: boolean;
  items: number;
  canManage: boolean;
  mine: boolean;
  ownerName: string | null;
  /** Liste d'un collègue masquée par l'utilisateur. */
  hidden: boolean;
};

type Props = {
  folders: SidebarFolder[];
  lists: SidebarList[];
  activeListId: number | null;
  /** L'utilisateur appartient à un groupe : il peut partager. */
  canShare: boolean;
};

const DRAG_TYPE = "application/x-bonjouria-list";

/** Colonne de gauche : dossiers et listes de contacts. */
export default function ListsSidebar({ folders, lists, activeListId, canShare }: Props) {
  const router = useRouter();
  const rootRef = useRef<HTMLDivElement>(null);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  // Le menu s'affiche par-dessus la page (position fixe, rendu dans <body>) : la colonne, qui défile et reste
  // collée en haut, le couperait ou le ferait passer sous l'en-tête du tableau
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const [moving, setMoving] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [showHidden, setShowHidden] = useState(false);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => !(e.target as HTMLElement).closest("[data-menu]") && setMenu(null);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenu(null);
    // Fermé si la page ou la colonne défile (il resterait à l'ancienne position), pas si on fait défiler le menu lui-même
    const close = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest?.("[data-menu]")) return;
      setMenu(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [menu]);

  const item = "block w-full rounded-lg px-3 py-1.5 text-left hover:bg-soft/40 disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent";
  const folderIds = new Set(folders.map((f) => f.id));
  // Masqués par l'utilisateur : rangés dans « Masquées », en bas (une liste d'un dossier masqué suit son dossier)
  const hiddenFolders = folders.filter((f) => f.hidden);
  const hiddenFolderIds = new Set(hiddenFolders.map((f) => f.id));
  const shownFolders = folders.filter((f) => !f.hidden);
  const shown = lists.filter((l) => !l.hidden && !(l.folderId !== null && hiddenFolderIds.has(l.folderId)));
  const hiddenLists = lists.filter((l) => l.hidden && !(l.folderId !== null && hiddenFolderIds.has(l.folderId)));
  const hiddenCount = hiddenFolders.length + hiddenLists.length;
  const inFolder = (id: number) => shown.filter((l) => l.folderId === id);
  // Hors dossier : les siennes ; les listes d'un collègue dont le dossier n'est pas visible vont dans « Partagées avec moi »
  const loose = shown.filter((l) => (l.folderId === null || !folderIds.has(l.folderId)) && l.mine);
  const sharedWithMe = shown.filter((l) => (l.folderId === null || !folderIds.has(l.folderId)) && !l.mine);
  const hideButton = (kind: "list" | "folder", id: number, hidden: boolean) => (
    <button type="button" className={item} onClick={() => run(() => setHidden(kind, id, !hidden))}>
      {hidden ? "Réafficher dans ma colonne" : "Masquer de ma colonne"}
    </button>
  );

  function run(fn: () => Promise<{ error: string } | object>, after?: () => void) {
    setError(null);
    setMenu(null);
    setMoving(false);
    startTransition(async () => {
      const res = await fn();
      if ("error" in res) return setError(res.error);
      after?.();
      router.refresh();
    });
  }

  function addFolder() {
    const name = prompt("Nom du nouveau dossier :")?.trim();
    if (name) run(() => newFolder(name));
  }

  // ---------- Glisser-déposer une liste dans un dossier ----------
  const dropProps = (key: string, folderId: number | null) => ({
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
      e.preventDefault();
      setDropTarget(key);
    },
    onDragLeave: () => setDropTarget((cur) => (cur === key ? null : cur)),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      setDropTarget(null);
      const id = Number(e.dataTransfer.getData(DRAG_TYPE));
      const list = lists.find((l) => l.id === id);
      if (list && list.folderId !== folderId) run(() => moveList(id, folderId));
    },
  });

  function menuButton(key: string, label: string, children: ReactNode) {
    const open = menu === key;
    return (
      <div className="relative" data-menu>
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setMoving(false);
            const r = e.currentTarget.getBoundingClientRect();
            const width = 224;
            setMenuPos({ top: r.bottom + 4, left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)) });
            setMenu(open ? null : key);
          }}
          className={`rounded-md px-1.5 text-slate-400 hover:bg-white hover:text-slate-700 ${open ? "bg-white text-slate-700" : "lg:opacity-0 lg:group-hover:opacity-100 lg:focus:opacity-100"}`}
          aria-label={label}
          aria-expanded={open}
        >
          ···
        </button>
        {open && menuPos && createPortal(
          <div
            data-menu
            className="fixed z-50 max-h-[60vh] w-56 overflow-y-auto rounded-xl border border-soft bg-white p-1 text-sm font-normal shadow-soft"
            style={{ top: menuPos.top, left: menuPos.left }}
          >
            {children}
          </div>,
          document.body,
        )}
      </div>
    );
  }

  function listRow(l: SidebarList, indent: boolean) {
    const active = l.id === activeListId;
    return (
      <li
        key={l.id}
        draggable={l.canManage}
        onDragStart={(e) => {
          e.dataTransfer.setData(DRAG_TYPE, String(l.id));
          e.dataTransfer.effectAllowed = "move";
        }}
        className={`group flex items-center gap-1 rounded-lg pr-1 ${indent ? "ml-3" : ""} ${active ? "bg-soft/70" : "hover:bg-soft/30"}`}
      >
        <Link
          href={`/search?list=${l.id}`}
          onClick={() => setMobileOpen(false)}
          className={`flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 ${active ? "font-semibold text-brand-dark" : "text-slate-700"}`}
          title={`${l.name}${l.dynamic ? " — à jour automatiquement" : ""}${!l.mine && l.ownerName ? ` — créée par ${l.ownerName}` : ""}`}
        >
          <span aria-hidden className={`shrink-0 text-xs ${l.dynamic ? "text-brand" : "text-slate-400"}`}>{l.dynamic ? "⟳" : "≡"}</span>
          <span className="min-w-0 flex-1 truncate">{l.name}</span>
          {l.shared && <span aria-label="Partagée avec le groupe" title="Partagée avec le groupe" className="shrink-0 text-xs">👥</span>}
          {!l.dynamic && <span className="shrink-0 text-xs tabular-nums text-slate-400">{l.items.toLocaleString("fr-FR")}</span>}
        </Link>
        {menuButton(`l${l.id}`, `Actions sur ${l.name}`, (
          moving ? (
            <>
              <p className="px-3 pb-1 pt-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">Déplacer vers</p>
              <button type="button" className={item} disabled={l.folderId === null} onClick={() => run(() => moveList(l.id, null))}>
                Hors dossier
              </button>
              {shownFolders.map((f) => (
                <button key={f.id} type="button" className={`${item} truncate`} disabled={l.folderId === f.id} onClick={() => run(() => moveList(l.id, f.id))}>
                  📁 {f.name}
                </button>
              ))}
            </>
          ) : (
            <>
              <a href={`/api/export?list=${l.id}`} className={item} onClick={() => setMenu(null)}>Exporter en CSV</a>
              {l.canManage && (
                <>
                  <button type="button" className={item} onClick={() => {
                    const name = prompt("Nouveau nom de la liste :", l.name)?.trim();
                    if (name && name !== l.name) run(() => renameList(l.id, name));
                    else setMenu(null);
                  }}>Renommer</button>
                  <button type="button" className={item} onClick={() => setMoving(true)}>Déplacer vers un dossier…</button>
                  {canShare && (
                    <button type="button" className={item} onClick={() => run(() => setListShared(l.id, !l.shared))}>
                      {l.shared ? "Ne plus partager avec le groupe" : "Partager avec le groupe"}
                    </button>
                  )}
                  <button type="button" className={`${item} text-red-600`} onClick={() => {
                    if (!confirm(`Supprimer la liste « ${l.name} » ?${l.shared ? " Elle disparaîtra pour tout le groupe." : ""} Les fiches sont conservées.`)) return setMenu(null);
                    run(() => deleteList(l.id), () => active && router.push("/search"));
                  }}>Supprimer</button>
                </>
              )}
              {!l.mine && hideButton("list", l.id, l.hidden)}
              {!l.mine && <p className="px-3 py-1.5 text-xs text-slate-400">Créée par {l.ownerName ?? "un collègue"}</p>}
            </>
          )
        ))}
      </li>
    );
  }

  return (
    <div ref={rootRef} className="rounded-2xl bg-white p-3 text-sm shadow-soft">
      <div className="flex items-center gap-2 px-1">
        <button type="button" onClick={() => setMobileOpen(!mobileOpen)} className="flex flex-1 items-center gap-2 text-left lg:pointer-events-none" aria-expanded={mobileOpen}>
          <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Listes</span>
          <span className="text-xs text-slate-400 lg:hidden">{mobileOpen ? "▴" : "▾"}</span>
        </button>
        <button type="button" onClick={addFolder} disabled={pending} className="rounded-lg px-2 py-1 text-xs text-slate-500 hover:bg-soft/40 hover:text-brand" title="Nouveau dossier">
          + Dossier
        </button>
      </div>

      <div className={`${mobileOpen ? "" : "hidden"} mt-2 lg:block`}>
        {error && <p className="mb-2 rounded-lg bg-indigo-50 px-2 py-1.5 text-xs text-brand-dark">{error}</p>}

        <Link
          href="/search"
          onClick={() => setMobileOpen(false)}
          className={`mb-2 flex items-center gap-2 rounded-lg px-2 py-1.5 ${activeListId === null ? "bg-soft/70 font-semibold text-brand-dark" : "text-slate-700 hover:bg-soft/30"}`}
        >
          <span aria-hidden className="text-xs text-slate-400">◎</span>
          Toutes les fiches
        </Link>

        {folders.length === 0 && lists.length === 0 && (
          <p className="px-2 py-2 text-xs leading-relaxed text-slate-500">
            Faites une recherche puis « Enregistrer cette liste », ou cochez des contacts et « Ajouter à une liste ».
            Rangez vos listes dans des dossiers avec « + Dossier ».
          </p>
        )}

        <ul className="space-y-0.5">
          {shownFolders.map((f) => {
            const open = !collapsed.has(f.id);
            const children = inFolder(f.id);
            return (
              <li key={f.id}>
                <div
                  {...dropProps(`f${f.id}`, f.id)}
                  className={`group flex items-center gap-1 rounded-lg pr-1 ${dropTarget === `f${f.id}` ? "bg-soft ring-2 ring-brand/40" : "hover:bg-soft/30"}`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      const next = new Set(collapsed);
                      if (open) next.add(f.id);
                      else next.delete(f.id);
                      setCollapsed(next);
                    }}
                    className="flex min-w-0 flex-1 items-center gap-1.5 px-2 py-1.5 text-left font-medium text-slate-800"
                    aria-expanded={open}
                  >
                    <span aria-hidden className="w-3 shrink-0 text-[10px] text-slate-400">{open ? "▾" : "▸"}</span>
                    <span aria-hidden className="shrink-0">📁</span>
                    <span className="min-w-0 flex-1 truncate" title={f.name}>{f.name}</span>
                    {f.shared && <span aria-label="Dossier partagé" title="Dossier partagé : toutes ses listes sont visibles par le groupe" className="shrink-0 text-xs">👥</span>}
                    <span className="shrink-0 text-xs font-normal text-slate-400">{children.length}</span>
                  </button>
                  {(f.canManage || !f.mine) && menuButton(`f${f.id}`, `Actions sur le dossier ${f.name}`, (
                    <>
                      {f.canManage && (
                      <>
                      <button type="button" className={item} onClick={() => {
                        const name = prompt("Nouveau nom du dossier :", f.name)?.trim();
                        if (name && name !== f.name) run(() => renameFolder(f.id, name));
                        else setMenu(null);
                      }}>Renommer</button>
                      {canShare && (
                        <button type="button" className={item} onClick={() => run(() => setFolderShared(f.id, !f.shared))}>
                          {f.shared ? "Ne plus partager avec le groupe" : "Partager avec le groupe (toutes ses listes)"}
                        </button>
                      )}
                      <button type="button" className={`${item} text-red-600`} onClick={() => {
                        if (!confirm(`Supprimer le dossier « ${f.name} » ? Ses ${children.length} liste(s) sont conservées, hors dossier.`)) return setMenu(null);
                        run(() => deleteFolder(f.id));
                      }}>Supprimer le dossier</button>
                      </>
                      )}
                      {!f.mine && hideButton("folder", f.id, false)}
                    </>
                  ))}
                </div>
                {open && (
                  <ul className="space-y-0.5">
                    {children.map((l) => listRow(l, true))}
                    {children.length === 0 && <li className="ml-9 py-1 text-xs text-slate-400">Vide — glissez une liste ici</li>}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>

        {(loose.length > 0 || shownFolders.length > 0) && (
          <div {...dropProps("root", null)} className={`mt-1 rounded-lg ${dropTarget === "root" ? "bg-soft ring-2 ring-brand/40" : ""}`}>
            {shownFolders.length > 0 && (
              <p className="px-2 pb-0.5 pt-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Hors dossier</p>
            )}
            <ul className="space-y-0.5">{loose.map((l) => listRow(l, false))}</ul>
          </div>
        )}

        {sharedWithMe.length > 0 && (
          <>
            <p className="mt-3 px-2 pb-0.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Partagées avec moi</p>
            <ul className="space-y-0.5">{sharedWithMe.map((l) => listRow(l, false))}</ul>
          </>
        )}

        {hiddenCount > 0 && (
          <div className="mt-3 border-t border-soft/70 pt-2">
            <button
              type="button"
              onClick={() => setShowHidden(!showHidden)}
              className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-400 hover:text-slate-600"
              aria-expanded={showHidden}
            >
              <span aria-hidden className="w-3 text-[10px]">{showHidden ? "▾" : "▸"}</span>
              Masquées ({hiddenCount})
            </button>
            {showHidden && (
              <ul className="space-y-0.5 opacity-80">
                {hiddenFolders.map((f) => (
                  <li key={`hf${f.id}`} className="group flex items-center gap-1 rounded-lg pr-1 hover:bg-soft/30">
                    <span className="flex min-w-0 flex-1 items-center gap-1.5 px-2 py-1.5 text-slate-600">
                      <span aria-hidden className="shrink-0">📁</span>
                      <span className="min-w-0 flex-1 truncate" title={f.name}>{f.name}</span>
                      <span className="shrink-0 text-xs text-slate-400">{lists.filter((l) => l.folderId === f.id).length}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => run(() => setHidden("folder", f.id, false))}
                      className="shrink-0 rounded-md px-1.5 py-0.5 text-xs text-slate-500 hover:bg-white hover:text-brand"
                    >
                      Réafficher
                    </button>
                  </li>
                ))}
                {hiddenLists.map((l) => listRow(l, false))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
