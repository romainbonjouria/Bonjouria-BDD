"use server";

import { revalidatePath } from "next/cache";
import { requireManager } from "@/lib/auth";
import { issueMcpToken, revokeMcpToken } from "@/lib/mcp";

/** Génère (ou régénère) le jeton MCP de l'admin connecté ; l'ancienne URL cesse aussitôt de fonctionner. */
export async function generateMcpToken(): Promise<{ token: string }> {
  const user = await requireManager();
  const token = await issueMcpToken(user.id);
  revalidatePath("/admin/mcp");
  return { token };
}

export async function revokeOwnMcpToken() {
  const user = await requireManager();
  await revokeMcpToken(user.id);
  revalidatePath("/admin/mcp");
}
