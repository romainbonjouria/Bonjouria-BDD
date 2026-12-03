"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { deleteSavedFilter, saveFilter } from "./actions";

type Props = {
  saved: { id: number; name: string; query: string }[];
  /** Filtres courants (query string sans pagination) */
  currentQuery: string;
  /** Recherche enregistrée qui correspond aux filtres courants */
  activeId: number | null;
  /** Nom proposé par défaut : description des filtres courants */
  suggestedName: string;
};

/** Menu des recherches enregistrées : les retrouver en un clic, enregistrer la recherche courante, en supprimer. */
export default function SavedFilters({ saved, currentQuery, activeId, suggestedName }: Props) {
  const router = useRouter();
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const active = saved.find((s) => s.id === activeId);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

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

  function toggle() {
    if (!open) {
      setName(active?.name ?? "");
      setError(null);
    }
    setOpen(!open);
  }

  function save() {
    const value = name.trim() || suggestedName.slice(0, 80);
    startTransition(async () => {
      const res = await saveFilter(value, currentQuery);
      if ("error" in res) return setError(res.error);
      setOpen(false);
      router.refresh();
    });
  }

  function remove(id: number, label: string) {
    if (!confirm(`Supprimer le filtre enregistré « ${label} » ?`)) return;
    startTransition(async () => {
      await deleteSavedFilter(id);
      router.refresh();
    });
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className={`btn-secondary max-w-72 gap-2 ${active ? "border-brand bg-indigo-50 text-brand" : ""}`}
        title={active ? `Filtre enregistré : ${active.name}` : "Filtres enregistrés"}
      >
        <span aria-hidden>★</span>
        <span className="truncate">{active ? active.name : "Filtres enregistrés"}</span>
        {!active && saved.length > 0 && <span className="text-xs text-slate-400">{saved.length}</span>}
      </button>

      {open && (
        <div className="absolute left-0 z-30 mt-2 w-[min(26rem,calc(100vw-3rem))] rounded-2xl border border-soft bg-white p-3 shadow-soft">
          <p className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Mes filtres enregistrés</p>
          {saved.length === 0 ? (
            <p className="px-1 pb-2 text-sm text-slate-500">Aucun pour l&apos;instant. Composez une recherche, puis enregistrez-la ci-dessous.</p>
          ) : (
            <ul className="max-h-64 overflow-y-auto text-sm">
              {saved.map((s) => (
                <li key={s.id} className={`flex items-center gap-1 rounded-lg ${s.id === activeId ? "bg-indigo-50" : "hover:bg-soft/40"}`}>
                  <Link href={`/search?${s.query}`} onClick={() => setOpen(false)} className="min-w-0 flex-1 truncate px-2 py-1.5" title={s.name}>
                    {s.id === activeId && <span className="mr-1 text-brand">✓</span>}
                    {s.name}
                  </Link>
                  <button
                    type="button"
                    onClick={() => remove(s.id, s.name)}
                    disabled={pending}
                    className="rounded-md px-2 py-1 text-slate-400 hover:text-red-600"
                    aria-label={`Supprimer ${s.name}`}
                    title="Supprimer"
                  >
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-2 border-t border-soft/60 pt-3">
            {currentQuery ? (
              <>
                <label className="label" htmlFor="saved-filter-name">
                  {active ? "Enregistrer sous un autre nom" : "Enregistrer la recherche actuelle"}
                </label>
                <div className="flex gap-2">
                  <input
                    id="saved-filter-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        save();
                      }
                    }}
                    maxLength={80}
                    placeholder={suggestedName || "ex. DRH Occitanie"}
                    className="input py-2"
                  />
                  <button type="button" onClick={save} disabled={pending} className="btn-primary btn-sm shrink-0">
                    Enregistrer
                  </button>
                </div>
                {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
              </>
            ) : (
              <p className="px-1 text-sm text-slate-500">Ajoutez des filtres pour pouvoir enregistrer la recherche.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
