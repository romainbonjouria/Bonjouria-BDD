"use server";

import { revalidatePath } from "next/cache";
import { canUseMcp, requireManager, requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { issueMcpToken, revokeGroupUserTokens, revokeMcpToken } from "@/lib/mcp";

/** Génère (ou régénère) le jeton MCP du compte connecté ; l'ancienne URL cesse aussitôt de fonctionner. */
export async function generateMcpToken(): Promise<{ token: string } | { error: string }> {
  const user = await requireUser();
  if (!canUseMcp(user)) return { error: "Votre groupe n'autorise pas encore le MCP : demandez à votre administrateur." };
  const token = await issueMcpToken(user.id);
  revalidatePath("/mcp");
  return { token };
}

export async function revokeOwnMcpToken() {
  const user = await requireUser();
  await revokeMcpToken(user.id);
  revalidatePath("/mcp");
}

/** Autorise ou non les simples utilisateurs d'un groupe à utiliser le MCP (admin : son groupe ; super admin : tous). */
export async function setGroupMcpForUsers(groupId: number, enabled: boolean) {
  const me = await requireManager();
  if (me.role !== "super_admin" && me.group_id !== groupId) return;
  await sql`UPDATE groups SET mcp_for_users = ${enabled} WHERE id = ${groupId}`;
  // Autorisation retirée : les URL déjà créées par les utilisateurs du groupe sont supprimées
  if (!enabled) await revokeGroupUserTokens(groupId);
  revalidatePath("/mcp");
}

/** Coupe l'URL MCP d'un compte (admin : comptes de son groupe ; super admin : tous). */
export async function revokeUserMcpToken(userId: number) {
  const me = await requireManager();
  const [target] = await sql<{ group_id: number | null; role: string }[]>`SELECT group_id, role FROM app_users WHERE id = ${userId}`;
  if (!target) return;
  if (me.role !== "super_admin" && (target.group_id !== me.group_id || target.role === "super_admin")) return;
  await revokeMcpToken(userId);
  revalidatePath("/mcp");
}
