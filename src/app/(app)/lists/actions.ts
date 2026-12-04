"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { filtersToQuery } from "@/lib/fields";
import {
  MAX_LIST_ITEMS, addToContactList, cleanListName, createContactList, createFolder, getContactList, getFolder,
  removeFromContactList,
} from "@/lib/lists";
import { matchingIds, parseFilters, viewerOf, visibleIds } from "@/lib/people";

/** Contacts visés : une sélection d'identifiants, ou toute une recherche (query string des filtres). */
export type Selection = { ids: (number | string)[] } | { query: string };
type Result<T = object> = (T & { ok: true }) | { error: string };

const cleanIds = (ids: (number | string)[]) =>
  ids.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, MAX_LIST_ITEMS);

const refresh = () => revalidatePath("/search");

/** Dossier de destination : existant (visible par l'utilisateur), nouveau, ou aucun. */
async function resolveFolder(
  user: Awaited<ReturnType<typeof requireUser>>,
  folder: { id: number } | { name: string } | null | undefined,
): Promise<{ folderId: number | null } | { error: string }> {
  if (!folder) return { folderId: null };
  if ("id" in folder) {
    const f = await getFolder(user, Number(folder.id));
    return f ? { folderId: f.id } : { error: "Dossier introuvable." };
  }
  const name = cleanListName(folder.name);
  if (!name) return { error: "Donnez un nom au dossier." };
  const created = await createFolder(user, name);
  return "error" in created ? created : { folderId: created.id };
}

/**
 * Enregistre la recherche courante comme liste :
 *  - « static » : les contacts trouvés maintenant (liste figée, modifiable à la main) ;
 *  - « dynamic » : les filtres, rejoués à chaque ouverture (liste à jour).
 */
export async function saveSearchAsList(input: {
  name: string;
  query: string;
  mode: "static" | "dynamic";
  folder?: { id: number } | { name: string } | null;
  shared?: boolean;
}): Promise<Result<{ listId: number; count: number | null }>> {
  const user = await requireUser();
  const name = cleanListName(input.name);
  if (!name) return { error: "Donnez un nom à la liste." };
  const filters = parseFilters(new URLSearchParams(String(input.query ?? "")));
  const query = filtersToQuery(filters);
  if (!query) return { error: "Ajoutez au moins un filtre avant d'enregistrer la recherche." };

  let ids: number[] = [];
  if (input.mode !== "dynamic") {
    ids = await matchingIds(filters, viewerOf(user), MAX_LIST_ITEMS + 1);
    if (!ids.length) return { error: "Aucun contact ne correspond à cette recherche." };
    if (ids.length > MAX_LIST_ITEMS) {
      return { error: `Plus de ${MAX_LIST_ITEMS.toLocaleString("fr-FR")} contacts : affinez la recherche, ou choisissez « À jour automatiquement ».` };
    }
  }

  const folder = await resolveFolder(user, input.folder);
  if ("error" in folder) return folder;
  const created = await createContactList(user, name, {
    query: input.mode === "dynamic" ? query : null,
    folderId: folder.folderId,
    shared: input.shared,
  });
  if ("error" in created) return created;
  if (ids.length) await addToContactList(user, created.id, ids);
  refresh();
  return { ok: true, listId: created.id, count: input.mode === "dynamic" ? null : ids.length };
}

/**
 * Ajoute des contacts à une liste figée existante (listId) ou à une nouvelle liste (name).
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
    if (list.query !== null) return { error: "Cette liste se met à jour toute seule d'après ses filtres : on ne peut pas y ajouter de contacts à la main." };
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

/** Retire des contacts d'une liste figée (tout membre de la liste peut le faire). */
export async function removeFromList(listId: number, selection: Selection): Promise<{ removed: number } | { error: string }> {
  const user = await requireUser();
  const list = await getContactList(user, Number(listId));
  if (!list) return { error: "Liste introuvable." };
  if (list.query !== null) return { error: "Cette liste se met à jour toute seule d'après ses filtres : modifiez plutôt ses filtres." };
  const ids =
    "ids" in selection
      ? cleanIds(selection.ids)
      : await matchingIds(parseFilters(new URLSearchParams(String(selection.query ?? ""))), viewerOf(user), MAX_LIST_ITEMS);
  const removed = await removeFromContactList(list.id, ids);
  refresh();
  return { removed };
}

// ---------- Gestion des listes : créateur, admin du groupe ou super admin ----------

async function manageableList(listId: number) {
  const user = await requireUser();
  const list = await getContactList(user, Number(listId));
  return list?.can_manage ? { user, list } : null;
}

export async function renameList(listId: number, name: string): Promise<Result> {
  const ctx = await manageableList(listId);
  if (!ctx) return { error: "Vous ne pouvez pas modifier cette liste." };
  const clean = cleanListName(name);
  if (!clean) return { error: "Donnez un nom à la liste." };
  await sql`UPDATE contact_lists SET name = ${clean}, updated_at = now() WHERE id = ${ctx.list.id}`;
  refresh();
  return { ok: true };
}

export async function setListShared(listId: number, shared: boolean): Promise<Result> {
  const ctx = await manageableList(listId);
  if (!ctx) return { error: "Vous ne pouvez pas modifier cette liste." };
  if (shared && ctx.list.group_id === null) return { error: "Cette liste n'est rattachée à aucun groupe : elle ne peut pas être partagée." };
  await sql`UPDATE contact_lists SET shared = ${Boolean(shared)}, updated_at = now() WHERE id = ${ctx.list.id}`;
  refresh();
  return { ok: true };
}

/**
 * Masque (ou réaffiche) une liste ou un dossier partagé par un collègue, pour l'utilisateur seulement.
 * Ses propres listes et dossiers ne se masquent pas : il peut les supprimer.
 */
export async function setHidden(kind: "list" | "folder", id: number, hidden: boolean): Promise<Result> {
  const user = await requireUser();
  const target = kind === "list" ? await getContactList(user, Number(id)) : await getFolder(user, Number(id));
  if (!target) return { error: kind === "list" ? "Liste introuvable." : "Dossier introuvable." };
  if (target.owner_id === user.id) return { error: "Vous ne pouvez masquer que ce que vos collègues partagent." };
  if (kind === "list") {
    if (hidden) await sql`INSERT INTO list_hidden (user_id, list_id) VALUES (${user.id}, ${target.id}) ON CONFLICT DO NOTHING`;
    else await sql`DELETE FROM list_hidden WHERE user_id = ${user.id} AND list_id = ${target.id}`;
  } else if (hidden) {
    await sql`INSERT INTO folder_hidden (user_id, folder_id) VALUES (${user.id}, ${target.id}) ON CONFLICT DO NOTHING`;
  } else {
    await sql`DELETE FROM folder_hidden WHERE user_id = ${user.id} AND folder_id = ${target.id}`;
  }
  refresh();
  return { ok: true };
}

/** Range une liste dans un dossier visible (null : hors dossier). */
export async function moveList(listId: number, folderId: number | null): Promise<Result> {
  const ctx = await manageableList(listId);
  if (!ctx) return { error: "Vous ne pouvez pas déplacer cette liste." };
  let target: number | null = null;
  if (folderId !== null) {
    const folder = await getFolder(ctx.user, Number(folderId));
    if (!folder) return { error: "Dossier introuvable." };
    target = folder.id;
  }
  await sql`UPDATE contact_lists SET folder_id = ${target}, updated_at = now() WHERE id = ${ctx.list.id}`;
  refresh();
  return { ok: true };
}

export async function deleteList(listId: number): Promise<Result> {
  const ctx = await manageableList(listId);
  if (!ctx) return { error: "Vous ne pouvez pas supprimer cette liste." };
  await sql`DELETE FROM contact_lists WHERE id = ${ctx.list.id}`;
  refresh();
  return { ok: true };
}

// ---------- Dossiers ----------

export async function newFolder(name: string, shared = false): Promise<Result<{ id: number }>> {
  const user = await requireUser();
  const clean = cleanListName(name);
  if (!clean) return { error: "Donnez un nom au dossier." };
  const res = await createFolder(user, clean, shared);
  if ("error" in res) return res;
  refresh();
  return { ok: true, id: res.id };
}

async function manageableFolder(folderId: number) {
  const user = await requireUser();
  const folder = await getFolder(user, Number(folderId));
  return folder?.can_manage ? { user, folder } : null;
}

export async function renameFolder(folderId: number, name: string): Promise<Result> {
  const ctx = await manageableFolder(folderId);
  if (!ctx) return { error: "Vous ne pouvez pas modifier ce dossier." };
  const clean = cleanListName(name);
  if (!clean) return { error: "Donnez un nom au dossier." };
  await sql`UPDATE list_folders SET name = ${clean} WHERE id = ${ctx.folder.id}`;
  refresh();
  return { ok: true };
}

/** Un dossier partagé rend visibles par le groupe toutes les listes qu'il contient. */
export async function setFolderShared(folderId: number, shared: boolean): Promise<Result> {
  const ctx = await manageableFolder(folderId);
  if (!ctx) return { error: "Vous ne pouvez pas modifier ce dossier." };
  if (shared && ctx.folder.group_id === null) return { error: "Ce dossier n'est rattaché à aucun groupe : il ne peut pas être partagé." };
  await sql`UPDATE list_folders SET shared = ${Boolean(shared)} WHERE id = ${ctx.folder.id}`;
  refresh();
  return { ok: true };
}

/** Supprime le dossier ; ses listes sont conservées, hors dossier. */
export async function deleteFolder(folderId: number): Promise<Result> {
  const ctx = await manageableFolder(folderId);
  if (!ctx) return { error: "Vous ne pouvez pas supprimer ce dossier." };
  await sql`DELETE FROM list_folders WHERE id = ${ctx.folder.id}`;
  refresh();
  return { ok: true };
}
