import "server-only";
import { sql } from "./db";
import type { CurrentUser } from "./auth";

// Listes de contacts, rangées dans des dossiers (un niveau).
//  - Liste figée : contacts choisis (contact_list_items), qu'on peut ajouter ou retirer à la main.
//  - Liste à jour : filtres de recherche (query) rejoués à chaque ouverture.
// Visibilité : le créateur, et tout son groupe si la liste OU son dossier est partagé.
// Gestion (renommer, déplacer, partager, supprimer) : le créateur, un admin du groupe, le super admin.

export const MAX_LISTS_PER_USER = 200;
export const MAX_FOLDERS_PER_USER = 100;
export const MAX_LIST_ITEMS = 20_000;

type ListUser = Pick<CurrentUser, "id" | "role" | "group_id">;

/** Condition « la liste l (dossier f en LEFT JOIN) est visible », hors super admin. */
export function listVisibility(userId: number, groupId: number | null) {
  return groupId === null
    ? sql`l.owner_id = ${userId}`
    : sql`(l.owner_id = ${userId} OR (l.group_id = ${groupId} AND (l.shared OR coalesce(f.shared, false))))`;
}

/** Condition « le dossier f est visible ». */
const folderVisibility = (u: ListUser) =>
  u.group_id === null ? sql`f.owner_id = ${u.id}` : sql`(f.owner_id = ${u.id} OR (f.shared AND f.group_id = ${u.group_id}))`;

/** Condition « peut gérer l'objet d'alias a » (liste ou dossier). */
const manageable = (u: ListUser, a: "l" | "f") => {
  // Alias fixes (jamais saisis par l'utilisateur)
  const owner = sql.unsafe(`${a}.owner_id`);
  const group = sql.unsafe(`${a}.group_id`);
  return u.role === "super_admin"
    ? sql`true`
    : u.role === "admin" && u.group_id !== null
      ? sql`(${owner} = ${u.id} OR ${group} = ${u.group_id})`
      : sql`${owner} = ${u.id}`;
};

export type ContactList = {
  id: number;
  name: string;
  owner_id: number | null;
  owner_name: string | null;
  group_id: number | null;
  folder_id: number | null;
  folder_name: string | null;
  shared: boolean;
  /** Visible par le groupe parce que son dossier est partagé. */
  folder_shared: boolean;
  /** Filtres d'une liste à jour (null : liste figée). */
  query: string | null;
  /** Nombre de contacts d'une liste figée (0 pour une liste à jour : calculé à l'ouverture). */
  items: number;
  updated_at: Date;
  can_manage: boolean;
  /** Masquée par l'utilisateur (liste d'un collègue qu'il ne veut plus voir dans sa colonne). */
  hidden: boolean;
};

export type ListFolder = { id: number; name: string; owner_id: number | null; shared: boolean; can_manage: boolean; hidden: boolean };

/** Dossier f masqué par l'utilisateur. */
const folderHidden = (u: ListUser) => sql`EXISTS (SELECT 1 FROM folder_hidden h WHERE h.user_id = ${u.id} AND h.folder_id = f.id) AS hidden`;

const LIST_COLUMNS = (u: ListUser) => sql`
  l.id, l.name, l.owner_id, o.username AS owner_name, l.group_id, l.folder_id, f.name AS folder_name,
  l.shared, coalesce(f.shared, false) AS folder_shared, l.query, l.updated_at,
  CASE WHEN l.query IS NULL THEN (SELECT count(*)::int FROM contact_list_items i WHERE i.list_id = l.id) ELSE 0 END AS items,
  ${manageable(u, "l")} AS can_manage,
  EXISTS (SELECT 1 FROM list_hidden h WHERE h.user_id = ${u.id} AND h.list_id = l.id) AS hidden`;

/** Listes visibles par l'utilisateur : les siennes et celles que son groupe partage. */
export async function listContactLists(u: ListUser) {
  return sql<ContactList[]>`
    SELECT ${LIST_COLUMNS(u)}
    FROM contact_lists l LEFT JOIN list_folders f ON f.id = l.folder_id LEFT JOIN app_users o ON o.id = l.owner_id
    WHERE ${listVisibility(u.id, u.group_id)}
    ORDER BY lower(l.name), l.id`;
}

/** Une liste accessible à l'utilisateur (le super admin y accède toujours), ou null. */
export async function getContactList(u: ListUser, id: number) {
  if (!Number.isInteger(id) || id <= 0) return null;
  const access = u.role === "super_admin" ? sql`true` : listVisibility(u.id, u.group_id);
  const [list] = await sql<ContactList[]>`
    SELECT ${LIST_COLUMNS(u)}
    FROM contact_lists l LEFT JOIN list_folders f ON f.id = l.folder_id LEFT JOIN app_users o ON o.id = l.owner_id
    WHERE l.id = ${id} AND ${access}`;
  return list ?? null;
}

/** Dossiers visibles : les siens et ceux que son groupe partage. */
export async function listFolders(u: ListUser) {
  return sql<ListFolder[]>`
    SELECT f.id, f.name, f.owner_id, f.shared, ${manageable(u, "f")} AS can_manage, ${folderHidden(u)}
    FROM list_folders f WHERE ${folderVisibility(u)} ORDER BY lower(f.name), f.id`;
}

export async function getFolder(u: ListUser, id: number) {
  if (!Number.isInteger(id) || id <= 0) return null;
  const access = u.role === "super_admin" ? sql`true` : folderVisibility(u);
  const [folder] = await sql<(ListFolder & { group_id: number | null })[]>`
    SELECT f.id, f.name, f.owner_id, f.group_id, f.shared, ${manageable(u, "f")} AS can_manage, ${folderHidden(u)}
    FROM list_folders f WHERE f.id = ${id} AND ${access}`;
  return folder ?? null;
}

export function cleanListName(name: unknown) {
  return String(name ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
}

export async function createFolder(u: ListUser, name: string, shared = false): Promise<{ id: number } | { error: string }> {
  const [{ n }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM list_folders WHERE owner_id = ${u.id}`;
  if (n >= MAX_FOLDERS_PER_USER) return { error: `Limite de ${MAX_FOLDERS_PER_USER} dossiers atteinte.` };
  const [row] = await sql<{ id: number }[]>`
    INSERT INTO list_folders (name, owner_id, group_id, shared) VALUES (${name}, ${u.id}, ${u.group_id}, ${shared && u.group_id !== null})
    RETURNING id`;
  return { id: row.id };
}

export async function createContactList(
  u: ListUser,
  name: string,
  opts: { query?: string | null; folderId?: number | null; shared?: boolean } = {},
): Promise<{ id: number } | { error: string }> {
  const [{ n }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM contact_lists WHERE owner_id = ${u.id}`;
  if (n >= MAX_LISTS_PER_USER) return { error: `Limite de ${MAX_LISTS_PER_USER} listes atteinte : supprimez-en une.` };
  const [row] = await sql<{ id: number }[]>`
    INSERT INTO contact_lists (name, owner_id, group_id, query, folder_id, shared)
    VALUES (${name}, ${u.id}, ${u.group_id}, ${opts.query ?? null}, ${opts.folderId ?? null}, ${Boolean(opts.shared) && u.group_id !== null})
    RETURNING id`;
  return { id: row.id };
}

/** Ajoute des fiches à une liste figée (sans doublon), dans la limite de taille. */
export async function addToContactList(
  u: ListUser, listId: number, personIds: number[],
): Promise<{ added: number; truncated: boolean } | { error: string }> {
  const ids = [...new Set(personIds.filter((n) => Number.isInteger(n) && n > 0))];
  if (!ids.length) return { added: 0, truncated: false };
  const [{ n }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM contact_list_items WHERE list_id = ${listId}`;
  const room = MAX_LIST_ITEMS - n;
  if (room <= 0) return { error: `La liste a atteint ${MAX_LIST_ITEMS.toLocaleString("fr-FR")} contacts.` };
  let added = 0;
  // Par paquets : une requête ne peut pas porter des dizaines de milliers de paramètres
  for (let i = 0; i < ids.length && added < room; i += 5000) {
    const chunk = ids.slice(i, i + 5000);
    const res = await sql`
      INSERT INTO contact_list_items (list_id, person_id, added_by)
      SELECT ${listId}, p.id, ${u.id} FROM people p WHERE p.id IN ${sql(chunk)}
      ORDER BY p.id LIMIT ${room - added}
      ON CONFLICT DO NOTHING`;
    added += res.count;
  }
  await sql`UPDATE contact_lists SET updated_at = now() WHERE id = ${listId}`;
  return { added, truncated: ids.length > room };
}

export async function removeFromContactList(listId: number, personIds: number[]) {
  let removed = 0;
  for (let i = 0; i < personIds.length; i += 5000) {
    const res = await sql`DELETE FROM contact_list_items WHERE list_id = ${listId} AND person_id IN ${sql(personIds.slice(i, i + 5000))}`;
    removed += res.count;
  }
  await sql`UPDATE contact_lists SET updated_at = now() WHERE id = ${listId}`;
  return removed;
}
