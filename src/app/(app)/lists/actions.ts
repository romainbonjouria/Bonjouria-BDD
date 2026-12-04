"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import {
  MAX_LIST_ITEMS, addToContactList, cleanListName, createContactList, getContactList, removeFromContactList,
} from "@/lib/lists";
import { matchingIds, parseFilters, viewerOf, visibleIds } from "@/lib/people";

/** Contacts visés : une sélection d'identifiants, ou toute une recherche (query string des filtres). */
export type Selection = { ids: (number | string)[] } | { query: string };

const cleanIds = (ids: (number | string)[]) => ids.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, MAX_LIST_ITEMS);

function refresh() {
  revalidatePath("/lists");
  revalidatePath("/search");
}

export async function createList(name: string): Promise<{ id: number } | { error: string }> {
  const user = await requireUser();
  const clean = cleanListName(name);
  if (!clean) return { error: "Donnez un nom à la liste." };
  const res = await createContactList(user, clean);
  refresh();
  return res;
}

/**
 * Ajoute des contacts à une liste existante (listId) ou à une nouvelle liste (name).
 * Seules les fiches que l'utilisateur peut voir sont ajoutées.
 */
export async function addToList(
  target: { listId: number } | { name: string },
  selection: Selection,
): Promise<{ added: number; listId: number; listName: string; truncated: boolean } | { error: string }> {
  const user = await requireUser();
  const viewer = viewerOf(user);

  const ids =
    "ids" in selection
      ? await visibleIds(cleanIds(selection.ids), viewer)
      : await matchingIds(parseFilters(new URLSearchParams(String(selection.query ?? ""))), viewer, MAX_LIST_ITEMS + 1);
  if (!ids.length) return { error: "Aucun contact à ajouter." };

  let listId: number;
  if ("listId" in target) {
    const list = await getContactList(user, Number(target.listId));
    if (!list) return { error: "Liste introuvable." };
    listId = list.id;
  } else {
    const name = cleanListName(target.name);
    if (!name) return { error: "Donnez un nom à la liste." };
    const created = await createContactList(user, name);
    if ("error" in created) return created;
    listId = created.id;
  }

  const res = await addToContactList(user, listId, ids.slice(0, MAX_LIST_ITEMS));
  if ("error" in res) return res;
  const [{ name }] = await sql<{ name: string }[]>`SELECT name FROM contact_lists WHERE id = ${listId}`;
  refresh();
  return { added: res.added, listId, listName: name, truncated: res.truncated || ids.length > MAX_LIST_ITEMS };
}

/** Retire des contacts d'une liste (tout membre de la liste peut le faire). */
export async function removeFromList(listId: number, selection: Selection): Promise<{ removed: number } | { error: string }> {
  const user = await requireUser();
  const list = await getContactList(user, Number(listId));
  if (!list) return { error: "Liste introuvable." };
  const ids =
    "ids" in selection
      ? cleanIds(selection.ids)
      : await matchingIds(parseFilters(new URLSearchParams(String(selection.query ?? ""))), viewerOf(user), MAX_LIST_ITEMS);
  const removed = await removeFromContactList(list.id, ids);
  refresh();
  return { removed };
}

/** Renommer, partager ou supprimer : réservé à qui peut gérer la liste. */
async function manageable(listId: number) {
  const user = await requireUser();
  const list = await getContactList(user, Number(listId));
  return list?.can_manage ? { user, list } : null;
}

export async function renameList(listId: number, name: string): Promise<{ ok: true } | { error: string }> {
  const ctx = await manageable(listId);
  if (!ctx) return { error: "Vous ne pouvez pas modifier cette liste." };
  const clean = cleanListName(name);
  if (!clean) return { error: "Donnez un nom à la liste." };
  await sql`UPDATE contact_lists SET name = ${clean}, updated_at = now() WHERE id = ${ctx.list.id}`;
  refresh();
  return { ok: true };
}

export async function setListShared(listId: number, shared: boolean): Promise<{ ok: true } | { error: string }> {
  const ctx = await manageable(listId);
  if (!ctx) return { error: "Vous ne pouvez pas modifier cette liste." };
  if (shared && ctx.list.group_id === null) return { error: "Cette liste n'est rattachée à aucun groupe : elle ne peut pas être partagée." };
  await sql`UPDATE contact_lists SET shared = ${Boolean(shared)}, updated_at = now() WHERE id = ${ctx.list.id}`;
  refresh();
  return { ok: true };
}

export async function deleteList(listId: number): Promise<{ ok: true } | { error: string }> {
  const ctx = await manageable(listId);
  if (!ctx) return { error: "Vous ne pouvez pas supprimer cette liste." };
  await sql`DELETE FROM contact_lists WHERE id = ${ctx.list.id}`;
  refresh();
  return { ok: true };
}
