import "server-only";
import { sql } from "./db";
import { filtersToQuery, type Filters } from "./fields";
import { parseFilters } from "./people";

export type SavedFilter = { id: number; name: string; query: string };

export const MAX_SAVED_FILTERS = 100;

/** Query string canonique : deux écritures d'une même recherche donnent la même chaîne. */
export const canonicalQuery = (query: string) => filtersToQuery(parseFilters(new URLSearchParams(query)));

export async function listSavedFilters(userId: number) {
  return sql<SavedFilter[]>`SELECT id, name, query FROM saved_filters WHERE user_id = ${userId} ORDER BY lower(name)`;
}

/** Recherche enregistrée correspondant exactement aux filtres courants (ou null). */
export async function savedFilterFor(userId: number, filters: Filters) {
  const query = filtersToQuery(filters);
  if (!query) return null;
  const list = await listSavedFilters(userId);
  return list.find((s) => canonicalQuery(s.query) === query) ?? null;
}
