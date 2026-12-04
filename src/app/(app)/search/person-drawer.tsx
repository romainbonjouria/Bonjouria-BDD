"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { FIELD_LABEL, type Person, type PersonField } from "@/lib/fields";
import AddToList, { type ListOption } from "./add-to-list";

type Props = {
  person: Person;
  hideEmails?: boolean;
  isAdmin: boolean;
  lists: ListOption[];
  /** Position dans la page (« 3 / 50 ») et navigation vers la fiche voisine. */
  position: { index: number; count: number };
  onPrev?: () => void;
  onNext?: () => void;
  onClose: () => void;
};

/** Champs affichés par rubrique (le nom est dans le titre). */
const SECTIONS: { title: string; fields: PersonField[] }[] = [
  { title: "Contact", fields: ["email", "phone", "linkedin"] },
  { title: "Poste", fields: ["job_title", "company", "sector"] },
  { title: "Localisation", fields: ["city", "postal_code", "region", "country"] },
  { title: "Entreprise", fields: ["siren", "siret", "idcc"] },
];
const COPYABLE = new Set<PersonField>(["email", "phone", "linkedin", "siren", "siret"]);

function CopyButton({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      prompt("Copiez (Ctrl+C) :", value);
      return;
    }
    setDone(true);
    setTimeout(() => setDone(false), 1500);
  }
  return (
    <button
      type="button"
      onClick={copy}
      title={`Copier ${label.toLowerCase()}`}
      aria-label={`Copier ${label.toLowerCase()}`}
      className="shrink-0 rounded-md border border-slate-200 px-2 py-0.5 text-[11px] text-slate-500 transition hover:border-soft hover:bg-soft/40 hover:text-brand"
    >
      {done ? "Copié ✓" : "Copier"}
    </button>
  );
}

/** Fiche détaillée d'une personne, en panneau à droite du tableau. */
export default function PersonDrawer({ person: p, hideEmails, isAdmin, lists, position, onPrev, onNext, onClose }: Props) {
  const panelRef = useRef<HTMLDivElement>(null);
  const name = [p.first_name, p.last_name].filter(Boolean).join(" ") || p.company || "Sans nom";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, select")) return;
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowDown" || e.key === "ArrowRight") onNext?.();
      else if (e.key === "ArrowUp" || e.key === "ArrowLeft") onPrev?.();
      else return;
      e.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, onNext, onPrev]);

  useEffect(() => {
    panelRef.current?.focus();
  }, [p.id]);

  function value(k: PersonField) {
    const v = p[k];
    if (k === "email" && hideEmails) return <span className="text-slate-400">Masqué</span>;
    if (!v) return <span className="text-slate-300">—</span>;
    if (k === "email") return <a href={`mailto:${v}`} className="break-all text-indigo-600 hover:underline">{v}</a>;
    if (k === "phone") return <a href={`tel:${v.replace(/[^\d+]/g, "")}`} className="text-indigo-600 hover:underline">{v}</a>;
    if (k === "linkedin" && /^https?:\/\//i.test(v)) {
      return <a href={v} target="_blank" rel="noopener noreferrer" className="break-all text-indigo-600 hover:underline">{v.replace(/^https?:\/\/(www\.)?/i, "")}</a>;
    }
    return <span className="break-words">{v}</span>;
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label={`Fiche de ${name}`}>
      <div className="absolute inset-0 bg-ink/20" onClick={onClose} />
      <div ref={panelRef} tabIndex={-1} className="relative flex h-full w-full max-w-md flex-col bg-white shadow-2xl outline-none">
        <div className="flex items-start gap-3 border-b border-soft/70 bg-[#f9eae8] px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-lg leading-tight text-ink">{name}</h2>
            {(p.job_title || p.company) && (
              <p className="mt-0.5 text-sm text-slate-600">{[p.job_title, p.company].filter(Boolean).join(" · ")}</p>
            )}
          </div>
          <button type="button" onClick={onClose} className="rounded-lg px-2 py-1 text-slate-500 hover:bg-white/60 hover:text-ink" aria-label="Fermer">
            ✕
          </button>
        </div>

        <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-2 text-xs text-slate-500">
          <button type="button" onClick={onPrev} disabled={!onPrev} className="rounded-md px-2 py-1 hover:bg-soft/40 disabled:opacity-30" aria-label="Fiche précédente">
            ↑ Précédente
          </button>
          <button type="button" onClick={onNext} disabled={!onNext} className="rounded-md px-2 py-1 hover:bg-soft/40 disabled:opacity-30" aria-label="Fiche suivante">
            ↓ Suivante
          </button>
          <span className="ml-auto tabular-nums">{position.index + 1} / {position.count}</span>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {SECTIONS.map((s) => (
            <section key={s.title}>
              <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">{s.title}</h3>
              <dl className="divide-y divide-slate-100 rounded-xl border border-slate-100">
                {s.fields.map((k) => (
                  <div key={k} className="flex items-start gap-3 px-3 py-2 text-sm">
                    <dt className="w-28 shrink-0 text-slate-500">{FIELD_LABEL[k]}</dt>
                    <dd className="min-w-0 flex-1">{value(k)}</dd>
                    {COPYABLE.has(k) && p[k] && !(k === "email" && hideEmails) && <CopyButton value={p[k]!} label={FIELD_LABEL[k]} />}
                  </div>
                ))}
              </dl>
            </section>
          ))}
          <section>
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">Notes</h3>
            <p className="whitespace-pre-wrap rounded-xl border border-slate-100 px-3 py-2 text-sm">
              {p.notes || <span className="text-slate-300">Aucune note</span>}
            </p>
          </section>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 px-5 py-3">
          <AddToList lists={lists} selection={() => ({ ids: [p.id] })} up />
          {isAdmin && (
            <Link href={`/admin/people/${p.id}`} className="btn-secondary btn-sm ml-auto">Modifier la fiche</Link>
          )}
        </div>
      </div>
    </div>
  );
}
