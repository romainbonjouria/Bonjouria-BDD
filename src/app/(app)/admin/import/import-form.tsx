"use client";

import Papa from "papaparse";
import { useState } from "react";
import { BATCH_FIELDS, FIELD_LABEL, matchHeader, PERSON_FIELDS, type BatchField, type PersonField } from "@/lib/fields";
import { SECTORS } from "@/lib/sectors";

const CHUNK_SIZE = 500;
// Lots plus petits quand la détection de secteur est active (appels au registre + IA) :
// chaque lot doit tenir dans la limite de 60 s du serveur
const CHUNK_SIZE_DETECT = 25;
// Nouvelles tentatives pour un lot en échec (délai dépassé, erreur réseau…) : l'import ne crée pas de doublon
const MAX_ATTEMPTS = 3;

async function sendChunk(body: string) {
  let lastError: Error | null = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const res = await fetch("/api/import", { method: "POST", headers: { "Content-Type": "application/json" }, body });
      const data = await res.json().catch(() => ({}));
      if (res.ok) return data;
      lastError = new Error(data.error ?? `Erreur ${res.status}`);
      // Lot refusé (droits, format) : inutile de réessayer
      if (res.status === 400 || res.status === 403) break;
    } catch (e) {
      lastError = e as Error;
    }
    if (attempt < MAX_ATTEMPTS) await new Promise((r) => setTimeout(r, 2000 * attempt));
  }
  throw lastError ?? new Error("Erreur inconnue");
}

type Parsed = { fileName: string; headers: string[]; rows: Record<string, string>[] };
type Detected = { registre: number; ia: number; cache: number; introuvable: number };
type Report = { created: number; updated: number; skipped: number; duplicates: number; errors: string[]; detected: Detected | null; idcc: { trouve: number; introuvable: number } | null };

/** Excel (Windows) enregistre souvent en Windows-1252 : on essaie UTF-8 puis on bascule. */
async function readText(file: File) {
  const buf = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder("windows-1252").decode(buf);
  }
}

export default function ImportForm({
  suggestions,
  groups,
}: {
  suggestions: Record<BatchField, string[]>;
  groups: { id: number; name: string }[];
}) {
  // "" = base commune ; sinon id du groupe propriétaire de l'espace privé
  const [destination, setDestination] = useState("");
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [batch, setBatch] = useState<Record<BatchField, string>>({ sector: "", city: "" });
  const [mapping, setMapping] = useState<Record<string, PersonField | "">>({});
  const [parseError, setParseError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [detectSector, setDetectSector] = useState(true);
  const sectorSuggestions = [...new Set([...SECTORS, ...suggestions.sector])].sort((a, b) => a.localeCompare(b, "fr"));

  async function onFile(file: File | undefined) {
    setParsed(null);
    setReport(null);
    setParseError(null);
    if (!file) return;

    const text = await readText(file);
    const res = Papa.parse<Record<string, string>>(text, {
      header: true,
      skipEmptyLines: "greedy",
      transformHeader: (h) => h.trim(),
    });
    const headers = (res.meta.fields ?? []).filter(Boolean);
    if (headers.length === 0 || res.data.length === 0) {
      setParseError("Fichier vide ou illisible.");
      return;
    }
    const auto: Record<string, PersonField | ""> = {};
    const used = new Set<PersonField>();
    for (const h of headers) {
      const m = matchHeader(h);
      auto[h] = m && !used.has(m) ? m : "";
      if (m) used.add(m);
    }
    setMapping(auto);
    setParsed({ fileName: file.name, headers, rows: res.data });
  }

  const mappedFields = new Set(Object.values(mapping).filter(Boolean));
  const canImport = parsed && (mappedFields.size > 0 || BATCH_FIELDS.some((k) => batch[k].trim())) && !progress;

  async function runImport() {
    if (!parsed) return;
    const rows = parsed.rows.map((r) => {
      const out: Partial<Record<PersonField, string>> = {};
      for (const h of parsed.headers) {
        const f = mapping[h];
        if (f) out[f] = r[h];
      }
      for (const k of BATCH_FIELDS) {
        if (batch[k].trim() && !out[k]?.trim()) out[k] = batch[k].trim();
      }
      return out;
    });

    const detect = detectSector && !batch.sector.trim() && mappedFields.has("company");
    // L'IDCC est cherché dans l'annuaire officiel pour chaque SIRET / SIREN : lots réduits aussi
    const withIds = mappedFields.has("siren") || mappedFields.has("siret");
    const chunkSize = detect || withIds ? CHUNK_SIZE_DETECT : CHUNK_SIZE;
    const total: Report = {
      created: 0, updated: 0, skipped: 0, duplicates: 0, errors: [],
      detected: detect ? { registre: 0, ia: 0, cache: 0, introuvable: 0 } : null,
      idcc: withIds ? { trouve: 0, introuvable: 0 } : null,
    };
    setReport(null);
    setProgress({ done: 0, total: rows.length });

    for (let i = 0; i < rows.length; i += chunkSize) {
      const chunk = rows.slice(i, i + chunkSize);
      try {
        const data = await sendChunk(
          JSON.stringify({ rows: chunk, detectSector: detect, groupId: destination ? Number(destination) : null }),
        );
        total.created += data.created;
        total.updated += data.updated;
        total.skipped += data.skipped;
        total.duplicates += data.duplicates ?? 0;
        if (total.idcc && data.idcc) {
          total.idcc.trouve += data.idcc.trouve ?? 0;
          total.idcc.introuvable += data.idcc.introuvable ?? 0;
        }
        if (total.detected && data.detected) {
          for (const k of Object.keys(total.detected) as (keyof Detected)[]) total.detected[k] += data.detected[k] ?? 0;
        }
      } catch (e) {
        total.errors.push(`Lignes ${i + 2} à ${i + 1 + chunk.length} : ${(e as Error).message}`);
      }
      setProgress({ done: Math.min(i + chunkSize, rows.length), total: rows.length });
    }
    setProgress(null);
    setReport(total);
  }

  return (
    <div className="space-y-5">
      <div className="card">
        <div className="mb-5 border-b border-slate-100 pb-5">
          <label className="label" htmlFor="destination">Destination des fiches</label>
          <select
            id="destination"
            className="input max-w-md"
            value={destination}
            onChange={(e) => setDestination(e.target.value)}
            disabled={!!progress}
          >
            <option value="">Base commune (grosse base)</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>Espace privé — {g.name}</option>
            ))}
          </select>
          <p className="mt-1.5 text-xs text-slate-500">
            {destination
              ? "Ces fiches ne seront visibles que par cette société (et par vous). Un même email peut exister dans la base commune."
              : "Ces fiches rejoignent la base commune, visible par tous les groupes qui y ont accès."}
          </p>
        </div>
        <label className="label" htmlFor="file">Fichier CSV</label>
        <input
          id="file"
          type="file"
          accept=".csv,text/csv"
          onChange={(e) => onFile(e.target.files?.[0])}
          className="block text-sm file:mr-3 file:rounded-full file:border-0 file:bg-indigo-50 file:px-3 file:py-2 file:text-indigo-700 hover:file:bg-indigo-100"
        />
        {parseError && <p className="alert-error mt-3">{parseError}</p>}

        <div className="mt-5 border-t border-slate-100 pt-4">
          <p className="mb-3 text-sm text-slate-600">
            Valeurs appliquées à <strong>toutes les lignes</strong> de ce fichier (facultatif). Une valeur déjà présente
            dans une colonne du CSV reste prioritaire.
          </p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {BATCH_FIELDS.map((k) => (
              <div key={k}>
                <label className="label" htmlFor={`batch-${k}`}>{FIELD_LABEL[k]}</label>
                <input
                  id={`batch-${k}`}
                  className="input"
                  list={`batch-list-${k}`}
                  autoComplete="off"
                  placeholder="Laisser vide si non concerné"
                  value={batch[k]}
                  onChange={(e) => setBatch({ ...batch, [k]: e.target.value })}
                  disabled={!!progress}
                />
                <datalist id={`batch-list-${k}`}>
                  {(k === "sector" ? sectorSuggestions : suggestions[k]).map((v) => <option key={v} value={v} />)}
                </datalist>
              </div>
            ))}
          </div>

          <label className="mt-4 flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={detectSector}
              onChange={(e) => setDetectSector(e.target.checked)}
              disabled={!!progress || !!batch.sector.trim()}
            />
            <span>
              <strong>Détecter automatiquement le secteur</strong> à partir du nom de la société (registre officiel des
              entreprises, puis IA si besoin), pour les lignes sans secteur.
              <span className="block text-xs text-slate-500">
                {batch.sector.trim()
                  ? "Désactivé : le secteur saisi ci-dessus s’applique à tout le fichier."
                  : "Nécessite une colonne Société. L’import est plus long (quelques secondes par centaine de lignes)."}
              </span>
            </span>
          </label>
        </div>
      </div>

      {parsed && (
        <div className="card space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm">
              <strong>{parsed.fileName}</strong> — {parsed.rows.length.toLocaleString("fr-FR")} ligne(s).
              Vérifiez la correspondance des colonnes :
            </p>
            <button className="btn-primary" disabled={!canImport} onClick={runImport}>
              {progress ? `Import… ${progress.done}/${progress.total}` : "Lancer l’import"}
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="text-left">
                  {parsed.headers.map((h) => (
                    <th key={h} className="min-w-40 px-2 pb-2 align-bottom">
                      <div className="mb-1 truncate text-xs text-slate-500" title={h}>{h}</div>
                      <select
                        className={`input py-1 ${mapping[h] ? "" : "text-slate-400"}`}
                        value={mapping[h] ?? ""}
                        onChange={(e) => setMapping({ ...mapping, [h]: e.target.value as PersonField | "" })}
                      >
                        <option value="">— Ignorer —</option>
                        {PERSON_FIELDS.map((f) => (
                          <option key={f.key} value={f.key} disabled={mapping[h] !== f.key && mappedFields.has(f.key)}>
                            {f.label}
                          </option>
                        ))}
                      </select>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {parsed.rows.slice(0, 5).map((r, i) => (
                  <tr key={i}>
                    {parsed.headers.map((h) => (
                      <td key={h} className={`max-w-56 truncate px-2 py-1.5 ${mapping[h] ? "" : "text-slate-300"}`}>{r[h]}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!mappedFields.has("email") && (
            <p className="text-xs text-amber-700">
              ⚠ Aucune colonne Email : les doublons ne pourront pas être détectés, chaque ligne sera créée.
            </p>
          )}
        </div>
      )}

      {report && (
        <div className={report.errors.length ? "alert-error space-y-1" : "alert-ok"}>
          <p>
            Import terminé : <strong>{report.created}</strong> créée(s), <strong>{report.updated}</strong> mise(s) à jour,{" "}
            <strong>{report.skipped}</strong> ignorée(s) (ni nom, ni prénom, ni email, ni société).
          </p>
          <p>
            Aucun doublon créé : les personnes déjà présentes (même email, ou même prénom + nom + société) ont été mises à jour
            {report.duplicates > 0 && (
              <>
                {" "}et <strong>{report.duplicates}</strong> ligne(s) en double dans le fichier ont été fusionnées
              </>
            )}
            .
          </p>
          {report.detected && (
            <p>
              Secteurs détectés : <strong>{report.detected.registre + report.detected.ia + report.detected.cache}</strong>{" "}
              (registre : {report.detected.registre}, IA : {report.detected.ia}, déjà connus : {report.detected.cache}) —{" "}
              <strong>{report.detected.introuvable}</strong> ligne(s) sans secteur trouvé.
            </p>
          )}
          {report.idcc && (
            <p>
              Conventions collectives (IDCC) trouvées grâce au SIRET / SIREN : <strong>{report.idcc.trouve}</strong> —{" "}
              <strong>{report.idcc.introuvable}</strong> ligne(s) sans IDCC publié.
            </p>
          )}
          {report.errors.map((e) => <p key={e}>{e}</p>)}
        </div>
      )}
    </div>
  );
}
