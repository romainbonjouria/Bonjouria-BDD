import "server-only";
import { sql } from "./db";
import type { PendingQuery, Row } from "postgres";
import { titleKey } from "./job-families";
import { canonicalKey, groupFacet } from "./canonical";
import { normalizeCompanyIds } from "./idcc-detect";
import { listVisibility } from "./lists";
import {
  FACET_FIELDS, FILTER_COLUMNS, FILTER_OPERATORS, LIST_OPERATORS, NO_VALUE_OPERATORS, PERSON_KEYS, isGroup, ruleActive, splitList,
  type Conjunction, type FacetField, type FilterColumn, type FilterGroup, type FilterRule, type FilterTree, type Filters, type Person, type PersonField,
  type Sort, type SuggestField,
} from "./fields";

type SearchParams = Record<string, string | string[] | undefined> | URLSearchParams;

const COLUMN_KEYS = new Set<string>(FILTER_COLUMNS.map((c) => c.key));
const OPERATOR_KEYS = new Set<string>(FILTER_OPERATORS.map((o) => o.key));
const MAX_RULES = 40;

/** Filtres avancés transmis en JSON dans l'URL (paramètre « f »), vérifiés champ par champ. */
function parseTree(raw: string | undefined): FilterTree | undefined {
  if (!raw) return undefined;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return undefined;
  }
  let budget = MAX_RULES;
  const conjOf = (c: unknown): Conjunction => (c === "or" ? "or" : "and");
  const ruleOf = (r: unknown): FilterRule | null => {
    if (!r || typeof r !== "object" || budget <= 0) return null;
    const { field, op, value, off } = r as Record<string, unknown>;
    if (typeof field !== "string" || !COLUMN_KEYS.has(field) || typeof op !== "string" || !OPERATOR_KEYS.has(op)) return null;
    budget--;
    return {
      field: field as FilterColumn,
      op: op as FilterRule["op"],
      value: typeof value === "string" ? value.slice(0, 1000) : "",
      ...(off === true ? { off: true } : {}),
    };
  };
  if (!data || typeof data !== "object" || !Array.isArray((data as FilterTree).items)) return undefined;
  const items: FilterTree["items"] = [];
  for (const it of (data as FilterTree).items.slice(0, MAX_RULES)) {
    if (it && typeof it === "object" && Array.isArray((it as FilterGroup).rules)) {
      const g = it as FilterGroup;
      const rules = g.rules.map(ruleOf).filter((r): r is FilterRule => r !== null);
      if (rules.length) items.push({ conj: conjOf(g.conj), rules, ...(g.off === true ? { off: true } : {}) });
    } else {
      const r = ruleOf(it);
      if (r) items.push(r);
    }
  }
  return items.length ? { conj: conjOf((data as FilterTree).conj), items } : undefined;
}

export function parseFilters(params: SearchParams): Filters {
  const first = (k: string) => {
    const v = params instanceof URLSearchParams ? params.get(k) : params[k];
    return (Array.isArray(v) ? v[0] : v ?? undefined)?.trim() || undefined;
  };
  const filters: Filters = {};
  const q = first("q")?.slice(0, 500);
  if (q) filters.q = q;
  // Espace de données (réservé au super admin, ignoré pour les autres) : "shared" ou id de groupe
  const space = first("space");
  if (space && (space === "shared" || /^\d+$/.test(space))) filters.space = space;
  // Liste de contacts (l'accès à la liste est vérifié dans la requête)
  const list = first("list");
  if (list && /^\d{1,9}$/.test(list)) filters.list = list;
  const tree = parseTree(first("f")?.slice(0, 20_000));
  if (tree) filters.f = tree;
  return filters;
}

/** Motif "contient" pour ILIKE, en échappant les jokers saisis par l'utilisateur. */
function contains(v: string) {
  return "%" + v.replace(/[\\%_]/g, (m) => "\\" + m) + "%";
}

/**
 * Qui regarde l'annuaire : détermine les fiches visibles (base commune et/ou espace privé du groupe)
 * et si les emails sont masqués.
 */
export type Viewer = { userId: number; noEmail: boolean; superAdmin: boolean; groupId: number | null; sharedAccess: boolean };

export const viewerOf = (u: {
  id: number; role: string; hide_emails: boolean; group_id: number | null; shared_access: boolean;
}): Viewer => ({
  userId: u.id,
  noEmail: u.hide_emails,
  superAdmin: u.role === "super_admin",
  groupId: u.group_id,
  sharedAccess: u.shared_access,
});

/** Fiches de la base commune : owner_group_id NULL ; fiches privées : owner_group_id = id du groupe. */
function spaceCondition(f: Filters, v: Viewer) {
  if (v.superAdmin) {
    if (f.space === "shared") return sql`owner_group_id IS NULL`;
    if (f.space) return sql`owner_group_id = ${Number(f.space)}`;
    return null;
  }
  if (v.groupId === null) return sql`owner_group_id IS NULL`;
  return v.sharedAccess
    ? sql`(owner_group_id IS NULL OR owner_group_id = ${v.groupId})`
    : sql`owner_group_id = ${v.groupId}`;
}

/** Champs dont les valeurs sont regroupées (« Greater Lyon Area » et « Lyon » = « Lyon »). */
const GROUPED: readonly FacetField[] = ["city", "sector"];
const isGrouped = (k: string): k is "city" | "sector" => (GROUPED as readonly string[]).includes(k);

/** Valeurs brutes de la base correspondant aux entrées choisies dans un filtre. */
async function rawValues(k: FacetField, chosen: string[]) {
  if (!GROUPED.includes(k)) return chosen;
  const keys = new Set(chosen.map((v) => canonicalKey(k, v)));
  const all = await sql<{ v: string }[]>`SELECT DISTINCT ${sql(k)} AS v FROM people WHERE ${sql(k)} IS NOT NULL AND ${sql(k)} <> ''`;
  const raw = all.map((r) => r.v).filter((v) => keys.has(canonicalKey(k, v)));
  return [...new Set([...raw, ...chosen])];
}

type Fragment = PendingQuery<Row[]>;

/** Une condition en SQL (null si elle ne filtre rien). `raw` : variantes en base des villes / secteurs choisis. */
function ruleSql(r: FilterRule, raw: Map<FilterRule, string[]>, viewer: Viewer): Fragment | null {
  if (!ruleActive(r)) return null;
  // Sans accès aux emails, on peut seulement savoir si l'email est renseigné ou non
  if (viewer.noEmail && r.field === "email" && !NO_VALUE_OPERATORS.includes(r.op)) return null;
  const txt = sql`coalesce(${sql(r.field)}, '')`;
  switch (r.op) {
    // Une valeur faite d'espaces compte comme vide
    case "empty":
      return sql`trim(${txt}) = ''`;
    case "not_empty":
      return sql`trim(${txt}) <> ''`;
    case "eq":
    case "neq": {
      const v = r.value.trim();
      let match: Fragment;
      if (r.field === "idcc") {
        // Une fiche peut avoir plusieurs IDCC (« 1486, 2216 ») ; « 44 » vaut « 0044 »
        const codes = [...new Set(v.split(/\D+/).filter(Boolean).map((c) => c.slice(0, 4).padStart(4, "0")))];
        if (!codes.length) return null;
        match = sql`string_to_array(replace(${txt}, ' ', ''), ',') && ${codes}::text[]`;
      } else if (raw.has(r)) {
        match = sql`${txt} IN ${sql(raw.get(r)!)}`;
      } else {
        match = sql`lower(unaccent(trim(${txt}))) = lower(unaccent(${v}))`;
      }
      return r.op === "neq" ? sql`NOT (${match})` : match;
    }
    default: {
      const values = LIST_OPERATORS.includes(r.op) ? splitList(r.value) : [r.value.trim()];
      const match = sql`EXISTS (SELECT 1 FROM unnest(${values.map(contains)}::text[]) AS p(x) WHERE unaccent(${txt}) ILIKE unaccent(p.x))`;
      return r.op.startsWith("not_") ? sql`NOT ${match}` : match;
    }
  }
}

function joinSql(parts: Fragment[], conj: Conjunction): Fragment | null {
  if (!parts.length) return null;
  return sql`(${parts.reduce((acc, c) => (conj === "or" ? sql`${acc} OR ${c}` : sql`${acc} AND ${c}`))})`;
}

/** Les filtres avancés en une condition SQL (null si aucune condition active). Renvoie un tableau : un fragment n'est pas « await-able ». */
async function treeSql(tree: FilterTree | undefined, viewer: Viewer): Promise<Fragment[]> {
  if (!tree) return [];
  const rules = tree.items.flatMap((i) => (isGroup(i) ? (i.off ? [] : i.rules) : [i])).filter(ruleActive);
  // « Ville égale à Lyon » retrouve aussi « Greater Lyon Area » : variantes cherchées avant de construire le SQL
  const raw = new Map<FilterRule, string[]>();
  for (const r of rules) {
    if ((r.op === "eq" || r.op === "neq") && isGrouped(r.field)) raw.set(r, await rawValues(r.field, [r.value.trim()]));
  }
  const parts: Fragment[] = [];
  for (const i of tree.items) {
    const part = isGroup(i)
      ? i.off ? null : joinSql(i.rules.map((r) => ruleSql(r, raw, viewer)).filter((p): p is Fragment => p !== null), i.conj)
      : ruleSql(i, raw, viewer);
    if (part) parts.push(part);
  }
  const all = joinSql(parts, tree.conj);
  return all ? [all] : [];
}

/**
 * Condition « fiche de la liste » (tableau d'un fragment : un fragment n'est pas « await-able »).
 * Liste figée : ses contacts. Liste à jour : ses filtres, rejoués (une liste à jour peut viser une autre liste, 3 niveaux au plus).
 * Liste inaccessible : aucune fiche.
 */
async function listCondition(listId: number, viewer: Viewer, depth: number): Promise<Fragment[]> {
  const access = viewer.superAdmin ? sql`true` : listVisibility(viewer.userId, viewer.groupId);
  const [list] = await sql<{ query: string | null }[]>`
    SELECT l.query FROM contact_lists l LEFT JOIN list_folders f ON f.id = l.folder_id WHERE l.id = ${listId} AND ${access}`;
  if (!list) return [sql`false`];
  if (list.query === null) return [sql`id IN (SELECT person_id FROM contact_list_items WHERE list_id = ${listId})`];
  if (depth >= 3) return [sql`false`];
  const inner = await conditions(parseFilters(new URLSearchParams(list.query)), viewer, depth + 1);
  return inner.length ? [sql`(${inner.reduce((acc, c) => sql`${acc} AND ${c}`)})`] : [];
}

/** Conditions SQL des filtres. */
async function conditions(f: Filters, viewer: Viewer, depth = 0): Promise<Fragment[]> {
  const conds: Fragment[] = [];
  const space = spaceCondition(f, viewer);
  if (space) conds.push(space);
  if (f.q) {
    const p = contains(f.q);
    // Un utilisateur sans accès aux emails ne peut pas non plus les retrouver par la recherche libre
    const text = viewer.noEmail
      ? sql`concat_ws(' ', first_name, last_name, company, last_name, first_name)`
      : sql`concat_ws(' ', first_name, last_name, email, company, last_name, first_name)`;
    conds.push(sql`unaccent(${text}) ILIKE unaccent(${p})`);
  }
  if (f.list) conds.push(...(await listCondition(Number(f.list), viewer, depth)));
  conds.push(...(await treeSql(f.f, viewer)));
  return conds;
}

function whereOf(conds: Awaited<ReturnType<typeof conditions>>) {
  if (conds.length === 0) return sql``;
  return sql`WHERE ${conds.reduce((acc, c) => sql`${acc} AND ${c}`)}`;
}

// Fragment SQL (thenable) : à ne pas renvoyer depuis une fonction async, il serait exécuté par le await
async function whereParts(f: Filters, viewer: Viewer) {
  return await conditions(f, viewer);
}

/** Retire les emails des fiches pour un utilisateur sans droit de les voir. */
function maskEmails<T extends { email: string | null }>(rows: T[], hide: boolean) {
  if (hide) for (const r of rows) r.email = null;
  return rows;
}

const SUGGEST_LIMIT = 15;

/**
 * Valeurs existantes d'un champ contenant le texte saisi (accents et casse ignorés), avec leur nombre de fiches,
 * dans l'espace visible. Celles qui commencent par le texte d'abord, puis les plus fréquentes.
 * Texte vide : les valeurs les plus fréquentes (utile pour les champs à peu de valeurs, comme la famille de poste).
 */
export async function suggestValues(field: SuggestField, text: string, viewer: Viewer, f: Filters = {}) {
  // Sans accès aux emails, aucune suggestion d'email
  if (field === "email" && viewer.noEmail) return [];
  const q = text.trim().slice(0, 100);
  const col = sql(field);
  const space = spaceCondition(f, viewer);
  const conds = [...(space ? [space] : []), sql`${col} IS NOT NULL`, sql`trim(${col}) <> ''`];
  if (q) conds.push(sql`unaccent(${col}) ILIKE unaccent(${contains(q)})`);
  const starts = q ? sql`(unaccent(lower(${col})) LIKE unaccent(lower(${q.replace(/[\\%_]/g, (m) => "\\" + m) + "%"})))` : sql`false`;
  // Villes et secteurs : on lit plus de variantes, regroupées ensuite (« Greater Lyon Area » compte pour « Lyon »)
  const grouped = isGrouped(field);
  const rows = await sql<{ value: string; count: number; starts: boolean }[]>`
    SELECT ${col} AS value, count(*)::int AS count, ${starts} AS starts
    FROM people ${whereOf(conds)}
    GROUP BY 1 ORDER BY 3 DESC, 2 DESC, 1 LIMIT ${grouped ? 300 : SUGGEST_LIMIT}`;
  if (!grouped) return rows.map((r) => ({ value: r.value, count: r.count }));
  const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return groupFacet(field, rows)
    .sort((a, b) => Number(fold(b.value).startsWith(fold(q))) - Number(fold(a.value).startsWith(fold(q))) || b.count - a.count)
    .slice(0, SUGGEST_LIMIT);
}

export type Facets = Record<FacetField, { value: string; count: number }[]>;
const FACET_LIMIT = 2000;

/** Valeurs existantes des champs proposés à la saisie (dans l'espace visible), avec leur nombre de fiches. */
export async function facetValues(f: Filters, viewer: Viewer): Promise<Facets> {
  const lists = await Promise.all(
    FACET_FIELDS.map(async (k) => {
      const space = spaceCondition(f, viewer);
      const conds = [...(space ? [space] : []), sql`${sql(k)} IS NOT NULL`, sql`${sql(k)} <> ''`];
      const rows = await sql<{ value: string; count: number }[]>`
        SELECT ${sql(k)} AS value, count(*)::int AS count FROM people ${whereOf(conds)}
        GROUP BY 1 ORDER BY 1`;
      // Variantes d'une même valeur regroupées en une entrée, puis copie en tableaux simples (sérialisables)
      const list = GROUPED.includes(k) ? groupFacet(k, rows) : rows.map((r) => ({ value: r.value, count: r.count }));
      return list.slice(0, FACET_LIMIT);
    }),
  );
  return Object.fromEntries(FACET_FIELDS.map((k, i) => [k, lists[i]])) as Facets;
}

const ORDER = sql`ORDER BY last_name NULLS LAST, first_name NULLS LAST, id`;

/** Ordre des résultats : tri choisi (cellules vides en dernier, accents et casse ignorés), puis nom, prénom. */
function orderSql(sort: Sort | null | undefined, viewer: Viewer) {
  // Sans accès aux emails, trier dessus révélerait leur ordre
  if (!sort || (sort.key === "email" && viewer.noEmail)) return ORDER;
  const col = sql(sort.key);
  const dir = sort.dir === "desc" ? sql`DESC` : sql`ASC`;
  return sql`ORDER BY (nullif(trim(${col}), '') IS NULL), lower(unaccent(${col})) ${dir}, last_name NULLS LAST, first_name NULLS LAST, id`;
}

export async function searchPeople(f: Filters, page: number, pageSize: number, viewer: Viewer, sort?: Sort | null) {
  return searchPeopleAt(f, (page - 1) * pageSize, pageSize, viewer, sort);
}

/** Recherche à partir d'une position quelconque (pagination libre, ex. serveur MCP). */
export async function searchPeopleAt(f: Filters, offset: number, limit: number, viewer: Viewer, sort?: Sort | null) {
  const where = whereOf(await whereParts(f, viewer));
  const [[{ total }], rows] = await Promise.all([
    sql<{ total: number }[]>`SELECT count(*)::int AS total FROM people ${where}`,
    limit > 0
      ? sql<Person[]>`SELECT id, ${sql(PERSON_KEYS)} FROM people ${where} ${orderSql(sort, viewer)} LIMIT ${limit} OFFSET ${offset}`
      : Promise.resolve([] as Person[]),
  ]);
  return { total, rows: maskEmails(rows, viewer.noEmail) };
}

export const EXPORT_LIMIT = 100_000;

export async function exportPeople(f: Filters, viewer: Viewer, sort?: Sort | null) {
  const where = whereOf(await whereParts(f, viewer));
  const rows = await sql<Person[]>`
    SELECT id, ${sql(PERSON_KEYS)} FROM people ${where} ${orderSql(sort, viewer)} LIMIT ${EXPORT_LIMIT}`;
  return maskEmails(rows, viewer.noEmail);
}

/** Identifiants des fiches visibles correspondant aux filtres (ex. ajouter toute une recherche à une liste). */
export async function matchingIds(f: Filters, viewer: Viewer, limit: number) {
  const where = whereOf(await whereParts(f, viewer));
  const rows = await sql<{ id: string }[]>`SELECT id FROM people ${where} ${ORDER} LIMIT ${limit}`;
  return rows.map((r) => Number(r.id));
}

/** Parmi ces identifiants, ceux des fiches que l'utilisateur peut voir (espace de données). */
export async function visibleIds(ids: number[], viewer: Viewer) {
  if (!ids.length) return [];
  const space = spaceCondition({}, viewer);
  const rows = await sql<{ id: string }[]>`SELECT id FROM people WHERE id IN ${sql(ids)} ${space ? sql`AND ${space}` : sql``}`;
  return rows.map((r) => Number(r.id));
}

export async function deletePeopleByIds(ids: number[]) {
  if (ids.length === 0) return 0;
  const res = await sql`DELETE FROM people WHERE id IN ${sql(ids)}`;
  return res.count;
}

/** Supprime toutes les fiches correspondant aux filtres (sans filtre : toute la table). Super admin uniquement. */
export async function deletePeopleMatching(f: Filters) {
  const where = whereOf(await whereParts(f, { userId: 0, noEmail: false, superAdmin: true, groupId: null, sharedAccess: true }));
  const res = await sql`DELETE FROM people ${where}`;
  return res.count;
}

/** Valeurs distinctes pour l'autocomplétion des filtres. */
export async function distinctValues(fields: readonly PersonField[]) {
  const lists = await Promise.all(
    fields.map(
      (k) => sql<{ v: string }[]>`
        SELECT DISTINCT ${sql(k)} AS v FROM people
        WHERE ${sql(k)} IS NOT NULL AND ${sql(k)} <> '' ORDER BY 1 LIMIT 500`,
    ),
  );
  return Object.fromEntries(fields.map((k, i) => [k, lists[i].map((r) => r.v)])) as Record<PersonField, string[]>;
}

export async function getPerson(id: number) {
  const [p] = await sql<Person[]>`SELECT id, ${sql(PERSON_KEYS)} FROM people WHERE id = ${id}`;
  return p ?? null;
}

// ---------- Import ----------

export type ImportRow = Partial<Record<PersonField, unknown>>;
type CleanRow = Record<PersonField, string | null>;

function clean(raw: ImportRow): CleanRow | null {
  const row = {} as CleanRow;
  for (const k of PERSON_KEYS) {
    const v = raw[k] == null ? "" : String(raw[k]).trim().slice(0, 2000);
    row[k] = v === "" ? null : v;
  }
  if (row.email) row.email = row.email.toLowerCase();
  // SIREN / SIRET sans espaces ni points (une valeur non reconnue est gardée telle quelle)
  const ids = normalizeCompanyIds(row);
  if (ids.siret) row.siret = ids.siret;
  if (ids.siren) row.siren = ids.siren;
  // Une ligne sans nom, prénom, email ni société est inexploitable
  if (!row.first_name && !row.last_name && !row.email && !row.company) return null;
  return row;
}

/** Identité d'une personne sans se fier à l'email : prénom + nom + société, normalisés (accents, casse, ponctuation). */
const identityKey = (r: CleanRow) => [r.first_name, r.last_name, r.company].map((v) => titleKey(v ?? "")).join("|");

/** Fusionne `from` dans `into` : `into` garde ses valeurs, `from` ne comble que les vides. */
function fillGaps(into: CleanRow, from: CleanRow) {
  for (const k of PERSON_KEYS) if (into[k] == null) into[k] = from[k];
}

// Même normalisation que titleKey(), côté SQL
const norm = (col: string) => `trim(regexp_replace(lower(unaccent(coalesce(${col}, ''))), '[^a-z0-9]+', ' ', 'g'))`;
const IDENTITY_SQL = sql.unsafe(`${norm("first_name")} || '|' || ${norm("last_name")} || '|' || ${norm("company")}`);

/**
 * Importe sans créer de doublons, dans l'espace de destination (base commune ou espace privé d'un groupe) :
 *  - même email → mise à jour de la fiche existante ;
 *  - sans email : même prénom + nom + société → mise à jour de la fiche existante (qui reçoit aussi l'email du CSV si elle n'en avait pas) ;
 *  - doublons à l'intérieur du fichier → fusionnés en une seule fiche.
 * En cas de mise à jour, une cellule vide du CSV n'efface jamais une valeur existante.
 */
export async function upsertPeople(raw: ImportRow[], ownerGroupId: number | null = null) {
  let skipped = 0;
  let duplicates = 0; // lignes du fichier fusionnées avec une autre ligne du même fichier

  // 1. Doublons dans le fichier : par email, puis les lignes sans email rattachées à une fiche de même identité
  const byEmail = new Map<string, CleanRow>();
  const noEmail = new Map<string, CleanRow>();
  for (const r of raw) {
    const row = clean(r);
    if (!row) {
      skipped++;
      continue;
    }
    if (row.email) {
      const prev = byEmail.get(row.email);
      if (prev) {
        // La dernière valeur non vide gagne
        fillGaps(row, prev);
        duplicates++;
      }
      byEmail.set(row.email, row);
    } else {
      const key = identityKey(row);
      const prev = noEmail.get(key);
      if (prev) {
        fillGaps(row, prev);
        duplicates++;
      }
      noEmail.set(key, row);
    }
  }
  const emailKeys = new Map<string, CleanRow>();
  for (const row of byEmail.values()) if (!emailKeys.has(identityKey(row))) emailKeys.set(identityKey(row), row);
  for (const [key, row] of [...noEmail]) {
    const owner = emailKeys.get(key);
    if (owner) {
      fillGaps(owner, row);
      noEmail.delete(key);
      duplicates++;
    }
  }

  const emailRows = [...byEmail.values()];
  const plainRows = [...noEmail.values()];
  if (emailRows.length + plainRows.length === 0) return { created: 0, updated: 0, skipped, duplicates };

  // 2. Fiches déjà présentes dans l'espace de destination
  const space = ownerGroupId === null ? sql`owner_group_id IS NULL` : sql`owner_group_id = ${ownerGroupId}`;
  const existingEmails = new Set<string>(
    emailRows.length
      ? (await sql<{ email: string }[]>`SELECT email FROM people WHERE ${space} AND email IN ${sql(emailRows.map((r) => r.email!))}`).map((r) => r.email)
      : [],
  );
  const keys = [...new Set([...emailRows, ...plainRows].map(identityKey))];
  const found = await sql<{ id: string; email: string | null; key: string }[]>`
    SELECT id, email, key FROM (SELECT id, email, ${IDENTITY_SQL} AS key FROM people WHERE ${space}) t
    WHERE key IN ${sql(keys)}`;
  const byKey = new Map<string, { id: string; email: string | null }[]>();
  for (const f of found) byKey.set(f.key, [...(byKey.get(f.key) ?? []), { id: f.id, email: f.email }]);

  const usedIds = new Set<string>();
  const matched: (CleanRow & { id: string })[] = []; // à mettre à jour par identifiant
  const fresh: CleanRow[] = []; // à insérer (ou mettre à jour par email)
  for (const row of emailRows) {
    // Email déjà connu : l'insertion avec conflit sur l'email s'en charge
    const candidate = existingEmails.has(row.email!) ? undefined : byKey.get(identityKey(row))?.find((c) => c.email === null && !usedIds.has(c.id));
    if (candidate) {
      usedIds.add(candidate.id);
      matched.push({ ...row, id: candidate.id });
    } else {
      fresh.push(row);
    }
  }
  for (const row of plainRows) {
    const candidate = byKey.get(identityKey(row))?.find((c) => !usedIds.has(c.id));
    if (candidate) {
      usedIds.add(candidate.id);
      matched.push({ ...row, id: candidate.id });
    } else {
      fresh.push(row);
    }
  }

  let created = 0;
  let updated = 0;

  // 3a. Fiches retrouvées par identité : mise à jour par identifiant (les cellules vides n'effacent rien)
  if (matched.length) {
    const cols: string[] = ["id", ...PERSON_KEYS, "owner_group_id"];
    const rows = matched.map((r) => ({ ...r, owner_group_id: ownerGroupId })) as Record<string, string | number | null>[];
    const set = PERSON_KEYS.map((k) => `${k} = COALESCE(EXCLUDED.${k}, people.${k})`).join(", ");
    const res = await sql`
      INSERT INTO people ${sql(rows, cols)}
      ON CONFLICT (id) DO UPDATE SET ${sql.unsafe(set)}, updated_at = now()`;
    updated += res.count;
  }

  // 3b. Nouvelles fiches, ou fiches de même email. Un même email peut exister dans la base commune et dans
  // l'espace privé d'un groupe : l'unicité se vérifie dans l'espace de destination (index uniques partiels).
  if (fresh.length) {
    const updates = PERSON_KEYS.filter((k) => k !== "email")
      .map((k) => `${k} = COALESCE(EXCLUDED.${k}, people.${k})`)
      .join(", ");
    const columns: (PersonField | "owner_group_id")[] = [...PERSON_KEYS, "owner_group_id"];
    const withOwner = fresh.map((r) => ({ ...r, owner_group_id: ownerGroupId }));
    const conflict =
      ownerGroupId === null
        ? sql`ON CONFLICT (email) WHERE owner_group_id IS NULL`
        : sql`ON CONFLICT (owner_group_id, email) WHERE owner_group_id IS NOT NULL`;
    const result = await sql<{ inserted: boolean }[]>`
      INSERT INTO people ${sql(withOwner, columns)}
      ${conflict} DO UPDATE SET ${sql.unsafe(updates)}, updated_at = now()
      RETURNING (xmax = 0) AS inserted`;
    created += result.filter((r) => r.inserted).length;
    updated += result.length - result.filter((r) => r.inserted).length;
  }

  return { created, updated, skipped, duplicates };
}
