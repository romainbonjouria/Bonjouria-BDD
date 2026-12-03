"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { MAX_SAVED_FILTERS, canonicalQuery } from "@/lib/saved-filters";

export type SaveFilterResult = { ok: true } | { error: string };

/** Enregistre la recherche courante sous un nom ; un nom déjà utilisé est mis à jour. */
export async function saveFilter(name: string, query: string): Promise<SaveFilterResult> {
  const user = await requireUser();
  const clean = String(name ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (!clean) return { error: "Donnez un nom au filtre." };
  const canonical = canonicalQuery(String(query ?? ""));
  if (!canonical) return { error: "Aucun filtre à enregistrer." };
  const [{ n }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM saved_filters WHERE user_id = ${user.id} AND name <> ${clean}`;
  if (n >= MAX_SAVED_FILTERS) return { error: `Limite de ${MAX_SAVED_FILTERS} filtres enregistrés atteinte : supprimez-en un.` };
  await sql`
    INSERT INTO saved_filters (user_id, name, query) VALUES (${user.id}, ${clean}, ${canonical})
    ON CONFLICT (user_id, name) DO UPDATE SET query = EXCLUDED.query, created_at = now()`;
  revalidatePath("/search");
  return { ok: true };
}

export async function deleteSavedFilter(id: number) {
  const user = await requireUser();
  await sql`DELETE FROM saved_filters WHERE id = ${Number(id)} AND user_id = ${user.id}`;
  revalidatePath("/search");
}
