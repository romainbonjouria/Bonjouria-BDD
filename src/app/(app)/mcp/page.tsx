import Link from "next/link";
import { redirect } from "next/navigation";
import { canUseMcp, requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { mcpTokenInfo } from "@/lib/mcp";
import { isSuperAdmin, ROLE_LABEL } from "@/lib/roles";
import type { Role } from "@/lib/session";
import { revokeUserMcpToken, setGroupMcpForUsers } from "./actions";
import McpAccess from "./mcp-access";

const fmtDateTime = (d: Date) => d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "medium", timeStyle: "short" });
const TOOL_LABEL: Record<string, string> = { search_people: "Extraction", count_people: "Comptage", list_values: "Valeurs d'un champ" };
const monthStart = () => sql`date_trunc('month', now() AT TIME ZONE 'Europe/Paris') AT TIME ZONE 'Europe/Paris'`;

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="card">
      <p className="label">{label}</p>
      <p className="text-2xl font-bold text-brand">{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

export default async function McpPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireUser();
  if (!canUseMcp(me)) redirect("/search");
  const superAdmin = isSuperAdmin(me.role);
  const manager = me.role !== "user";
  const params = await searchParams;

  const token = await mcpTokenInfo(me.id);
  const access = (
    <McpAccess
      hasToken={Boolean(token)}
      createdAt={token ? fmtDateTime(token.created_at) : null}
      lastUsedAt={token?.last_used_at ? fmtDateTime(token.last_used_at) : null}
    />
  );
  // Simple utilisateur : seulement son URL (les statistiques sont réservées aux admins)
  if (!manager) {
    return (
      <div className="space-y-5">
        <div>
          <h1 className="text-xl">Serveur MCP</h1>
          <p className="mt-1 text-sm text-slate-500">Interroger la base BONJOUR IA depuis un assistant IA.</p>
        </div>
        {access}
      </div>
    );
  }

  // Périmètre des statistiques : son groupe pour un admin ; tout (ou un groupe choisi) pour le super admin
  const groups = superAdmin ? await sql<{ id: number; name: string }[]>`SELECT id, name FROM groups ORDER BY name` : [];
  const requested = Number(Array.isArray(params.group) ? params.group[0] : params.group);
  const groupId = superAdmin ? (groups.some((g) => g.id === requested) ? requested : null) : me.group_id;
  const scope = groupId ? sql`u.group_id = ${groupId}` : superAdmin ? sql`true` : sql`false`;

  const [groupAccess, [kpi], accounts, recent] = await Promise.all([
    // Groupes dont on règle l'accès des simples utilisateurs : le sien (admin) ou tous (super admin)
    sql<{ id: number; name: string; mcp_for_users: boolean; users: number; tokens: number }[]>`
      SELECT g.id, g.name, g.mcp_for_users,
             (SELECT count(*)::int FROM app_users u WHERE u.group_id = g.id AND u.role = 'user' AND u.active) AS users,
             (SELECT count(*)::int FROM mcp_tokens t JOIN app_users u ON u.id = t.user_id WHERE u.group_id = g.id AND u.role = 'user') AS tokens
      FROM groups g ${superAdmin ? sql`` : sql`WHERE g.id = ${me.group_id ?? 0}`} ORDER BY g.name`,
    sql<{ calls30: number; rows_month: number; users30: number; last_call: Date | null }[]>`
      SELECT count(*) FILTER (WHERE l.called_at >= now() - interval '30 days')::int AS calls30,
             coalesce(sum(l.row_count) FILTER (WHERE l.called_at >= ${monthStart()}), 0)::int AS rows_month,
             count(DISTINCT l.user_id) FILTER (WHERE l.called_at >= now() - interval '30 days')::int AS users30,
             max(l.called_at) AS last_call
      FROM mcp_log l JOIN app_users u ON u.id = l.user_id WHERE ${scope}`,
    // Comptes ayant une URL MCP ou ayant déjà appelé le MCP
    sql<{
      id: number; username: string; role: Role; group_name: string | null; has_token: boolean; token_used: Date | null;
      calls30: number; rows_month: number; last_call: Date | null;
    }[]>`
      SELECT u.id, u.username, u.role, g.name AS group_name,
             t.user_id IS NOT NULL AS has_token, t.last_used_at AS token_used,
             (SELECT count(*)::int FROM mcp_log l WHERE l.user_id = u.id AND l.called_at >= now() - interval '30 days') AS calls30,
             (SELECT coalesce(sum(l.row_count), 0)::int FROM mcp_log l WHERE l.user_id = u.id AND l.called_at >= ${monthStart()}) AS rows_month,
             (SELECT max(l.called_at) FROM mcp_log l WHERE l.user_id = u.id) AS last_call
      FROM app_users u
      LEFT JOIN groups g ON g.id = u.group_id
      LEFT JOIN mcp_tokens t ON t.user_id = u.id
      WHERE ${scope} AND (t.user_id IS NOT NULL OR EXISTS (SELECT 1 FROM mcp_log l WHERE l.user_id = u.id))
      ORDER BY last_call DESC NULLS LAST, u.username`,
    sql<{ id: number; called_at: Date; username: string; tool: string; summary: string | null; row_count: number; ok: boolean }[]>`
      SELECT l.id, l.called_at, u.username, l.tool, l.summary, l.row_count, l.ok
      FROM mcp_log l JOIN app_users u ON u.id = l.user_id
      WHERE ${scope} ORDER BY l.called_at DESC LIMIT 50`,
  ]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl">Serveur MCP</h1>
          <p className="mt-1 text-sm text-slate-500">Interroger la base BONJOUR IA depuis un assistant IA, et suivre son utilisation.</p>
        </div>
        {superAdmin && (
          <form method="get" className="flex items-end gap-2">
            <div>
              <label className="label" htmlFor="group">Statistiques du groupe</label>
              <select id="group" name="group" defaultValue={groupId ?? ""} className="input py-2">
                <option value="">Tous les groupes</option>
                {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </div>
            <button className="btn-secondary">Afficher</button>
          </form>
        )}
      </div>

      {access}

      <div className="card">
        <h2 className="mb-1 font-medium">Accès des utilisateurs</h2>
        <p className="mb-3 text-sm text-slate-500">
          Autorisez les simples utilisateurs d&apos;un groupe à créer leur propre URL MCP. Chacun l&apos;utilise avec ses propres droits
          (emails masqués respectés) et ses demandes apparaissent ci-dessous. Retirer l&apos;autorisation supprime leurs URL.
        </p>
        {groupAccess.length === 0 ? (
          <p className="text-sm text-slate-500">Aucun groupe.</p>
        ) : (
          <ul className="divide-y divide-slate-100 text-sm">
            {groupAccess.map((g) => (
              <li key={g.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2">
                <span className="font-medium">{g.name}</span>
                <span className={g.mcp_for_users ? "rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700" : "rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-500"}>
                  {g.mcp_for_users ? "Utilisateurs autorisés" : "Réservé aux admins"}
                </span>
                <span className="text-slate-500">
                  {g.users} utilisateur{g.users > 1 ? "s" : ""}
                  {g.mcp_for_users && ` · ${g.tokens} URL créée${g.tokens > 1 ? "s" : ""}`}
                </span>
                <form action={setGroupMcpForUsers.bind(null, g.id, !g.mcp_for_users)} className="ml-auto">
                  <button className={g.mcp_for_users ? "btn-secondary btn-sm" : "btn-primary btn-sm"}>
                    {g.mcp_for_users ? "Retirer l'accès" : "Autoriser les utilisateurs"}
                  </button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Appels (30 jours)" value={kpi.calls30.toLocaleString("fr-FR")} />
        <Kpi label="Fiches extraites (ce mois)" value={kpi.rows_month.toLocaleString("fr-FR")} hint="Comptées dans le quota d'exports" />
        <Kpi label="Comptes actifs sur le MCP (30 jours)" value={kpi.users30.toLocaleString("fr-FR")} />
        <Kpi label="Dernier appel" value={kpi.last_call ? fmtDateTime(kpi.last_call) : "—"} />
      </div>

      <div className="card">
        <h2 className="mb-3 font-medium">Utilisation par compte</h2>
        {accounts.length === 0 ? (
          <p className="text-sm text-slate-500">Aucun compte n&apos;a encore d&apos;URL MCP.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[44rem] text-sm">
              <thead className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr className="border-b border-slate-100">
                  <th className="py-2 pr-3">Compte</th>
                  {!groupId && <th className="py-2 pr-3">Groupe</th>}
                  <th className="py-2 pr-3">URL MCP</th>
                  <th className="py-2 pr-3 text-right">Appels (30 j)</th>
                  <th className="py-2 pr-3 text-right">Fiches (mois)</th>
                  <th className="py-2 pr-3">Dernier appel</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {accounts.map((a) => (
                  <tr key={a.id}>
                    <td className="py-2 pr-3">
                      <Link href={`/admin/users/${a.id}`} className="break-all font-medium text-brand hover:underline">{a.username}</Link>
                      <span className="ml-2 text-xs text-slate-400">{ROLE_LABEL[a.role]}</span>
                    </td>
                    {!groupId && <td className="py-2 pr-3 text-slate-500">{a.group_name ?? "—"}</td>}
                    <td className="py-2 pr-3">{a.has_token ? "Active" : <span className="text-slate-400">Aucune</span>}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{a.calls30.toLocaleString("fr-FR")}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{a.rows_month.toLocaleString("fr-FR")}</td>
                    <td className="py-2 pr-3">{a.last_call ? fmtDateTime(a.last_call) : <span className="text-slate-400">jamais</span>}</td>
                    <td className="py-2 text-right">
                      {a.has_token && a.id !== me.id && (superAdmin || a.role !== "super_admin") && (
                        <form action={revokeUserMcpToken.bind(null, a.id)}>
                          <button className="text-xs text-red-600 hover:underline" title="Supprime l'URL MCP de ce compte">Couper l&apos;accès</button>
                        </form>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <h2 className="mb-3 font-medium">Derniers appels</h2>
        {recent.length === 0 ? (
          <p className="text-sm text-slate-500">Aucun appel pour l&apos;instant.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[44rem] text-sm">
              <thead className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr className="border-b border-slate-100">
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Compte</th>
                  <th className="py-2 pr-3">Action</th>
                  <th className="py-2 pr-3">Demande</th>
                  <th className="py-2 text-right">Fiches</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 align-top">
                {recent.map((r) => (
                  <tr key={r.id} className={r.ok ? "" : "text-red-600"}>
                    <td className="whitespace-nowrap py-2 pr-3">{fmtDateTime(r.called_at)}</td>
                    <td className="py-2 pr-3 break-all">{r.username}</td>
                    <td className="whitespace-nowrap py-2 pr-3">{TOOL_LABEL[r.tool] ?? r.tool}{!r.ok && " (échec)"}</td>
                    <td className="py-2 pr-3 text-slate-600">{r.summary || <span className="text-slate-400">aucun filtre</span>}</td>
                    <td className="py-2 text-right tabular-nums">{r.row_count.toLocaleString("fr-FR")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
