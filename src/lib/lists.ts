import "server-only";
import { sql } from "./db";
import type { CurrentUser } from "./auth";

// Listes de contacts : sélections faites à la main (« Prospects salon Toulouse »).
// Une liste appartient à son créateur ; partagée, elle est visible et modifiable par tout son groupe.
// Le créateur, un admin du groupe ou le super admin peuvent la renommer, la partager ou la supprimer.

export const MAX_LISTS_PER_USER = 200;
export const MAX_LIST_ITEMS = 20_000;

type ListUser = Pick<CurrentUser, "id" | "role" | "group_id">;

export type ContactList = {
  id: number;
  name: string;
  owner_id: number | null;
  owner_name: string | null;
  group_id: number | null;
  shared: boolean;
  items: number;
  updated_at: Date;
  /** Peut renommer, partager, supprimer. */
  can_manage: boolean;
};

/** Listes que l'utilisateur voit : les siennes et celles partagées dans son groupe. */
const visibleTo = (u: ListUser) =>
  u.group_id === null
    ? sql`l.owner_id = ${u.id}`
    : sql`(l.owner_id = ${u.id} OR (l.shared AND l.group_id = ${u.group_id}))`;

/** Condition SQL « peut gérer la liste l ». */
const manageable = (u: ListUser) =>
  u.role === "super_admin"
    ? sql`true`
    : u.role === "admin" && u.group_id !== null
      ? sql`(l.owner_id = ${u.id} OR l.group_id = ${u.group_id})`
      : sql`l.owner_id = ${u.id}`;

export async function listContactLists(u: ListUser) {
  return sql<ContactList[]>`
    SELECT l.id, l.name, l.owner_id, o.username AS owner_name, l.group_id, l.shared, l.updated_at,
           (SELECT count(*)::int FROM contact_list_items i WHERE i.list_id = l.id) AS items,
           ${manageable(u)} AS can_manage
    FROM contact_lists l LEFT JOIN app_users o ON o.id = l.owner_id
    WHERE ${visibleTo(u)}
    ORDER BY lower(l.name), l.id`;
}

/** Une liste accessible à l'utilisateur (le super admin y accède toujours), ou null. */
export async function getContactList(u: ListUser, id: number) {
  if (!Number.isInteger(id) || id <= 0) return null;
  const access = u.role === "super_admin" ? sql`true` : visibleTo(u);
  const [list] = await sql<ContactList[]>`
    SELECT l.id, l.name, l.owner_id, o.username AS owner_name, l.group_id, l.shared, l.updated_at,
           (SELECT count(*)::int FROM contact_list_items i WHERE i.list_id = l.id) AS items,
           ${manageable(u)} AS can_manage
    FROM contact_lists l LEFT JOIN app_users o ON o.id = l.owner_id
    WHERE l.id = ${id} AND ${access}`;
  return list ?? null;
}

export function cleanListName(name: unknown) {
  return String(name ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
}

export async function createContactList(u: ListUser, name: string): Promise<{ id: number } | { error: string }> {
  const [{ n }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM contact_lists WHERE owner_id = ${u.id}`;
  if (n >= MAX_LISTS_PER_USER) return { error: `Limite de ${MAX_LISTS_PER_USER} listes atteinte : supprimez-en une.` };
  const [row] = await sql<{ id: number }[]>`
    INSERT INTO contact_lists (name, owner_id, group_id) VALUES (${name}, ${u.id}, ${u.group_id}) RETURNING id`;
  return { id: row.id };
}

/** Ajoute des fiches à une liste (sans doublon), dans la limite de taille. Renvoie le nombre de fiches ajoutées. */
export async function addToContactList(
  u: ListUser, listId: number, personIds: number[],
): Promise<{ added: number; truncated: boolean } | { error: string }> {
  const ids = [...new Set(personIds.filter((n) => Number.isInteger(n) && n > 0))];
  if (!ids.length) return { added: 0, truncated: false };
  const [{ n }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM contact_list_items WHERE list_id = ${listId}`;
  const room = MAX_LIST_ITEMS - n;
  if (room <= 0) return { error: `La liste a atteint ${MAX_LIST_ITEMS.toLocaleString("fr-FR")} contacts.` };
  const res = await sql`
    INSERT INTO contact_list_items (list_id, person_id, added_by)
    SELECT ${listId}, p.id, ${u.id} FROM people p WHERE p.id IN ${sql(ids)}
    ORDER BY p.id LIMIT ${room}
    ON CONFLICT DO NOTHING`;
  await sql`UPDATE contact_lists SET updated_at = now() WHERE id = ${listId}`;
  return { added: res.count, truncated: ids.length > room };
}

export async function removeFromContactList(listId: number, personIds: number[] | "all") {
  const res =
    personIds === "all"
      ? await sql`DELETE FROM contact_list_items WHERE list_id = ${listId}`
      : personIds.length
        ? await sql`DELETE FROM contact_list_items WHERE list_id = ${listId} AND person_id IN ${sql(personIds)}`
        : { count: 0 };
  await sql`UPDATE contact_lists SET updated_at = now() WHERE id = ${listId}`;
  return res.count;
}
