"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { createList, deleteList, renameList, setListShared } from "./actions";

type ListItem = {
  id: number;
  name: string;
  items: number;
  shared: boolean;
  ownerName: string | null;
  /** Créée par l'utilisateur connecté. */
  mine: boolean;
  canManage: boolean;
  /** Rattachée à un groupe : peut être partagée. */
  shareable: boolean;
  updated: string;
};

type Props = { lists: ListItem[]; canShare: boolean };

export default function ListsManager({ lists, canShare }: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<{ id: number; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  function run(fn: () => Promise<{ error: string } | object>, after?: () => void) {
    setError(null);
    startTransition(async () => {
      const res = await fn();
      if ("error" in res) return setError(res.error);
      after?.();
      router.refresh();
    });
  }

  function create() {
    const value = name.trim();
    if (!value) return setError("Donnez un nom à la liste.");
    run(() => createList(value), () => setName(""));
  }

  function remove(l: ListItem) {
    const msg = l.shared
      ? `Supprimer la liste partagée « ${l.name} » ? Elle disparaîtra pour tout le groupe (les fiches, elles, sont conservées).`
      : `Supprimer la liste « ${l.name} » ? Les fiches, elles, sont conservées.`;
    if (confirm(msg)) run(() => deleteList(l.id));
  }

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-end gap-3">
        <div className="min-w-64 flex-1">
          <label className="label" htmlFor="new-list">Nouvelle liste</label>
          <input
            id="new-list"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && create()}
            maxLength={80}
            placeholder="ex. Prospects salon Toulouse"
            className="input"
          />
        </div>
        <button type="button" className="btn-primary" onClick={create} disabled={pending}>Créer la liste</button>
      </div>

      {error && <p className="alert-error">{error}</p>}

      <div className="card">
        {lists.length === 0 ? (
          <p className="text-sm text-slate-500">
            Aucune liste pour l&apos;instant. Créez-en une ci-dessus, ou cochez des contacts dans la{" "}
            <Link href="/search" className="text-brand hover:underline">recherche</Link> puis « Ajouter à une liste ».
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[44rem] text-sm">
              <thead className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr className="border-b border-slate-100">
                  <th className="py-2 pr-3">Liste</th>
                  <th className="py-2 pr-3 text-right">Contacts</th>
                  <th className="py-2 pr-3">Partage</th>
                  <th className="py-2 pr-3">Créée par</th>
                  <th className="py-2 pr-3">Modifiée</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {lists.map((l) => (
                  <tr key={l.id} className="align-middle">
                    <td className="py-2 pr-3">
                      {editing?.id === l.id ? (
                        <form
                          className="flex gap-2"
                          onSubmit={(e) => {
                            e.preventDefault();
                            run(() => renameList(l.id, editing.name), () => setEditing(null));
                          }}
                        >
                          <input
                            autoFocus
                            value={editing.name}
                            onChange={(e) => setEditing({ id: l.id, name: e.target.value })}
                            onKeyDown={(e) => e.key === "Escape" && setEditing(null)}
                            maxLength={80}
                            className="input py-1.5"
                            aria-label="Nouveau nom"
                          />
                          <button className="btn-primary btn-sm" disabled={pending}>OK</button>
                          <button type="button" className="btn-secondary btn-sm" onClick={() => setEditing(null)}>Annuler</button>
                        </form>
                      ) : (
                        <Link href={`/search?list=${l.id}`} className="font-medium text-brand hover:underline">{l.name}</Link>
                      )}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">{l.items.toLocaleString("fr-FR")}</td>
                    <td className="py-2 pr-3">
                      <span className={l.shared ? "rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700" : "rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-500"}>
                        {l.shared ? "Partagée avec le groupe" : "Privée"}
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-slate-600">{l.mine ? "Vous" : (l.ownerName ?? "—")}</td>
                    <td className="py-2 pr-3 text-slate-500">{l.updated}</td>
                    <td className="py-2 text-right">
                      <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-xs">
                        <Link href={`/search?list=${l.id}`} className="text-slate-600 hover:text-brand">Ouvrir</Link>
                        {l.items > 0 && (
                          <a href={`/api/export?list=${l.id}`} className="text-slate-600 hover:text-brand">Exporter</a>
                        )}
                        {l.canManage && (
                          <>
                            <button type="button" className="text-slate-600 hover:text-brand" onClick={() => setEditing({ id: l.id, name: l.name })}>
                              Renommer
                            </button>
                            {canShare && l.shareable && (
                              <button type="button" className="text-slate-600 hover:text-brand" disabled={pending} onClick={() => run(() => setListShared(l.id, !l.shared))}>
                                {l.shared ? "Ne plus partager" : "Partager"}
                              </button>
                            )}
                            <button type="button" className="text-red-600 hover:underline" disabled={pending} onClick={() => remove(l)}>
                              Supprimer
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
