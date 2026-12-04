import { getCurrentUser, type CurrentUser } from "@/lib/auth";
import { PERSON_FIELDS, describeFilters, parseSort, type Filters } from "@/lib/fields";
import { getContactList } from "@/lib/lists";
import { sql } from "@/lib/db";
import { groupQuota } from "@/lib/quotas";
import { exportPeople, parseFilters, viewerOf } from "@/lib/people";
import { savedFilterFor } from "@/lib/saved-filters";

export const dynamic = "force-dynamic";

function cell(v: string | null) {
  if (v == null) return "";
  // Neutralise les formules (injection CSV dans Excel)
  const s = /^[=@\t\r]|^[+-][^\d\s(]/.test(v) ? "'" + v : v;
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Nom du fichier : nom du filtre enregistré correspondant à la recherche, sinon description des filtres
 * (ex. « Email n'est pas vide et Poste contient Directeur - 2026-12-03.csv »), précédée du nom de la liste exportée.
 */
async function fileName(user: CurrentUser, filters: Filters) {
  const list = filters.list ? await getContactList(user, Number(filters.list)) : null;
  const label =
    (await savedFilterFor(user.id, filters))?.name ??
    [list?.name, describeFilters(filters)].filter(Boolean).join(" - ");
  const date = new Date().toISOString().slice(0, 10);
  const safe = label
    .replace(/[\x5c/:*?"<>|\x00-\x1f]+/g, " ") // caractères interdits dans un nom de fichier (Windows)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120)
    .replace(/[ .]+$/, "");
  return `${safe || "export-personnes"} - ${date}.csv`;
}

/** En-tête Content-Disposition : nom accentué (RFC 5987) et repli ASCII pour les vieux navigateurs. */
function disposition(name: string) {
  const ascii = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20\x21\x23-\x5b\x5d-\x7e]/g, "_");
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Non authentifié" }, { status: 401 });

  const params = new URL(req.url).searchParams;
  const filters = parseFilters(params);
  // Même ordre que le tableau à l'écran
  const rows = await exportPeople(filters, viewerOf(user), parseSort(params));
  // Quota mensuel d'exports du groupe (le super admin n'est pas concerné)
  if (user.role !== "super_admin" && user.group_id) {
    const quota = await groupQuota(user.group_id);
    if (quota?.maxExportsMonth != null && quota.exportedThisMonth + rows.length > quota.maxExportsMonth) {
      const left = Math.max(0, quota.maxExportsMonth - quota.exportedThisMonth);
      return Response.json(
        { error: `Quota d'exports du groupe dépassé : ${left} personne(s) exportable(s) ce mois-ci, ${rows.length} demandées.` },
        { status: 403 },
      );
    }
  }
  // Historique des téléchargements (consultable par les admins sur la fiche utilisateur)
  await sql`
    INSERT INTO export_log (user_id, row_count, filters)
    VALUES (${user.id}, ${rows.length}, ${new URL(req.url).searchParams.toString() || null})`;

  // Séparateur ";" + BOM UTF-8 : ouverture directe et correcte dans Excel (version française)
  const lines = [
    PERSON_FIELDS.map((f) => cell(f.label)).join(";"),
    ...rows.map((r) => PERSON_FIELDS.map((f) => cell(r[f.key])).join(";")),
  ];
  const csv = "﻿" + lines.join("\r\n");

  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": disposition(await fileName(user, filters)),
      "Cache-Control": "no-store",
    },
  });
}
