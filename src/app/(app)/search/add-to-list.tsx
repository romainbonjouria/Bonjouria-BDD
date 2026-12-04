"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { addToList, type Selection } from "../lists/actions";

export type ListOption = { id: number; name: string; items: number; shared: boolean };

type Props = {
  lists: ListOption[];
  /** Contacts à ajouter (calculés au clic : la sélection peut changer). */
  selection: () => Selection;
  /** Liste affichée en ce moment : on ne la propose pas. */
  excludeId?: number;
  label?: string;
  className?: string;
  /** Menu calé à droite du bouton, et/ou ouvert vers le haut (bas d'écran). */
  align?: "left" | "right";
  up?: boolean;
};

/** Bouton « Ajouter à une liste » : listes existantes, ou création d'une nouvelle liste. */
export default function AddToList({ lists, selection, excludeId, label = "Ajouter à une liste", className = "btn-secondary btn-sm", align = "left", up = false }: Props) {
  const router = useRouter();
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [result, setResult] = useState<{ ok?: string; error?: string; listId?: number } | null>(null);
  const [pending, startTransition] = useTransition();
  const options = lists.filter((l) => l.id !== excludeId);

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

  function add(target: { listId: number } | { name: string }) {
    startTransition(async () => {
      const res = await addToList(target, selection());
      if ("error" in res) return setResult({ error: res.error });
      const already = res.added === 0 ? " (déjà présents)" : "";
      setResult({
        ok:
          `${res.added.toLocaleString("fr-FR")} contact${res.added > 1 ? "s" : ""} ajouté${res.added > 1 ? "s" : ""} à « ${res.listName} »${already}` +
          (res.truncated ? " — limite de taille de la liste atteinte" : ""),
        listId: res.listId,
      });
      setName("");
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <div ref={rootRef} className="relative inline-flex flex-wrap items-center gap-2">
      <button type="button" className={`${className} shrink-0 whitespace-nowrap`} onClick={() => { setOpen(!open); setResult(null); }} aria-expanded={open} disabled={pending}>
        {pending ? "Ajout…" : label} ▾
      </button>
      {result?.ok && (
        <span className="text-xs text-green-700">
          {result.ok} ·{" "}
          <Link href={`/search?list=${result.listId}`} className="underline">voir la liste</Link>
        </span>
      )}
      {result?.error && <span className="text-xs text-red-600">{result.error}</span>}

      {open && (
        <div className={`absolute z-40 w-72 ${up ? "bottom-full mb-1" : "top-full mt-1"} rounded-xl border border-soft bg-white p-2 text-sm shadow-soft ${align === "right" ? "right-0" : "left-0"}`}>
          {options.length > 0 && (
            <>
              <p className="px-2 pb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Mes listes</p>
              <ul className="max-h-60 overflow-auto">
                {options.map((l) => (
                  <li key={l.id}>
                    <button
                      type="button"
                      onClick={() => add({ listId: l.id })}
                      className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-soft/40"
                    >
                      <span className="min-w-0 flex-1 truncate" title={l.name}>{l.name}</span>
                      {l.shared && <span className="text-[10px] uppercase text-emerald-700" title="Partagée avec le groupe">groupe</span>}
                      <span className="text-xs tabular-nums text-slate-400">{l.items.toLocaleString("fr-FR")}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          <form
            className={`flex gap-2 px-1 ${options.length > 0 ? "mt-2 border-t border-slate-100 pt-2" : ""}`}
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim()) add({ name });
            }}
          >
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
              placeholder="Nouvelle liste…"
              className="input py-1.5"
              aria-label="Nom de la nouvelle liste"
              autoFocus={options.length === 0}
            />
            <button className="btn-primary btn-sm shrink-0" disabled={pending || !name.trim()}>Créer</button>
          </form>
        </div>
      )}
    </div>
  );
}
