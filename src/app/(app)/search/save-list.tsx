"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { saveSearchAsList } from "../lists/actions";

type Props = {
  /** Filtres courants (query string, sans tri ni pagination). */
  query: string;
  /** Nombre de contacts trouvés. */
  total: number;
  /** Nom proposé : filtre enregistré correspondant, ou description des filtres. */
  suggestedName: string;
  folders: { id: number; name: string }[];
  canShare: boolean;
  /** Taille maximale d'une liste figée. */
  maxStatic: number;
};

const NEW_FOLDER = "new";

/** Bouton « Enregistrer cette liste » (à côté d'Exporter) et sa fenêtre de réglages. */
export default function SaveList({ query, total, suggestedName, folders, canShare, maxStatic }: Props) {
  const router = useRouter();
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const tooBig = total > maxStatic;
  const [name, setName] = useState(suggestedName);
  const [mode, setMode] = useState<"static" | "dynamic">(tooBig ? "dynamic" : "static");
  const [folder, setFolder] = useState("");
  const [folderName, setFolderName] = useState("");
  const [shared, setShared] = useState(false);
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
      setName(suggestedName);
      setMode(tooBig ? "dynamic" : "static");
      setError(null);
    }
    setOpen(!open);
  }

  function save() {
    setError(null);
    if (folder === NEW_FOLDER && !folderName.trim()) return setError("Donnez un nom au nouveau dossier.");
    startTransition(async () => {
      const res = await saveSearchAsList({
        name: name.trim() || suggestedName,
        query,
        mode,
        folder: folder === NEW_FOLDER ? { name: folderName } : folder ? { id: Number(folder) } : null,
        shared,
      });
      if ("error" in res) return setError(res.error);
      setOpen(false);
      router.push(`/search?list=${res.listId}`);
      router.refresh();
    });
  }

  const choice = (value: "static" | "dynamic", title: string, text: string, disabled = false) => (
    <label
      className={`flex cursor-pointer gap-2.5 rounded-xl border p-3 transition ${mode === value ? "border-brand bg-indigo-50" : "border-slate-200 hover:border-soft"} ${disabled ? "cursor-not-allowed opacity-50" : ""}`}
    >
      <input type="radio" name="list-mode" className="mt-1" checked={mode === value} disabled={disabled} onChange={() => setMode(value)} />
      <span>
        <span className="block font-medium text-ink">{title}</span>
        <span className="block text-xs leading-relaxed text-slate-500">{text}</span>
      </span>
    </label>
  );

  return (
    <div ref={rootRef} className="relative">
      <button type="button" onClick={toggle} aria-expanded={open} className="btn-secondary">
        ＋ Enregistrer cette liste
      </button>
      {open && (
        <div className="absolute right-0 z-40 mt-2 w-[min(28rem,calc(100vw-2rem))] space-y-4 rounded-2xl border border-soft bg-white p-4 text-sm shadow-soft">
          <div>
            <label className="label" htmlFor="save-list-name">Nom de la liste</label>
            <input
              id="save-list-name"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && save()}
              maxLength={80}
              placeholder="ex. Ingénieurs Clermont"
              className="input"
            />
          </div>

          <div className="space-y-2">
            {choice(
              "static",
              `Figée — ${total.toLocaleString("fr-FR")} contact${total > 1 ? "s" : ""}`,
              tooBig
                ? `Trop de contacts pour une liste figée (${maxStatic.toLocaleString("fr-FR")} au plus) : affinez la recherche.`
                : "Les contacts trouvés maintenant. Vous pourrez en ajouter ou en retirer à la main ; les nouvelles fiches n'y entrent pas.",
              tooBig,
            )}
            {choice(
              "dynamic",
              "À jour automatiquement",
              "La recherche est rejouée à chaque ouverture : les nouvelles fiches qui correspondent y apparaissent seules.",
            )}
          </div>

          <div>
            <label className="label" htmlFor="save-list-folder">Dossier</label>
            <select id="save-list-folder" value={folder} onChange={(e) => setFolder(e.target.value)} className="input">
              <option value="">Aucun dossier</option>
              {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              <option value={NEW_FOLDER}>+ Nouveau dossier…</option>
            </select>
            {folder === NEW_FOLDER && (
              <input
                value={folderName}
                onChange={(e) => setFolderName(e.target.value)}
                maxLength={80}
                placeholder="Nom du dossier, ex. Salons 2027"
                className="input mt-2"
                aria-label="Nom du nouveau dossier"
              />
            )}
          </div>

          {canShare && (
            <label className="flex cursor-pointer items-start gap-2.5">
              <input type="checkbox" className="mt-0.5" checked={shared} onChange={(e) => setShared(e.target.checked)} />
              <span>
                <span className="block font-medium text-ink">Visible par mon groupe</span>
                <span className="block text-xs text-slate-500">Sinon, vous seul la voyez (sauf si son dossier est partagé).</span>
              </span>
            </label>
          )}

          {error && <p className="alert-error">{error}</p>}

          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary btn-sm" onClick={() => setOpen(false)}>Annuler</button>
            <button type="button" className="btn-primary btn-sm" onClick={save} disabled={pending}>
              {pending ? "Enregistrement…" : "Enregistrer"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
