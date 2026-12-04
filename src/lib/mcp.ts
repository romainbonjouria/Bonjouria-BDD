import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { sql } from "./db";
import { ensureSchema } from "./schema";
import { groupQuota } from "./quotas";
import { facetValues, parseFilters, searchPeopleAt, viewerOf } from "./people";
import {
  FACET_FIELDS, FILTER_COLUMNS, FILTER_OPERATORS, PERSON_KEYS, describeFilters,
  type FacetField, type FilterItem, type FilterTree, type Filters, type Person,
} from "./fields";
import type { Role } from "./session";

// ---------- Jetons ----------
// Chaque admin / super admin a au plus un jeton ; seule son empreinte SHA-256 est stockée.
// Le jeton figure dans l'URL du serveur MCP (https://…/api/mcp/<jeton>) : cette URL est un secret.

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** Crée (ou remplace) le jeton MCP d'un utilisateur et renvoie le jeton en clair, affiché une seule fois. */
export async function issueMcpToken(userId: number) {
  const token = "mcp_" + randomBytes(24).toString("base64url");
  await sql`
    INSERT INTO mcp_tokens (user_id, token_hash) VALUES (${userId}, ${hashToken(token)})
    ON CONFLICT (user_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, created_at = now(), last_used_at = NULL`;
  return token;
}

export async function revokeMcpToken(userId: number) {
  await sql`DELETE FROM mcp_tokens WHERE user_id = ${userId}`;
}

/** Retire l'URL MCP de tous les simples utilisateurs d'un groupe (le groupe n'autorise plus le MCP). */
export async function revokeGroupUserTokens(groupId: number) {
  await sql`DELETE FROM mcp_tokens t USING app_users u WHERE u.id = t.user_id AND u.group_id = ${groupId} AND u.role = 'user'`;
}

export async function mcpTokenInfo(userId: number) {
  const [row] = await sql<{ created_at: Date; last_used_at: Date | null }[]>`
    SELECT created_at, last_used_at FROM mcp_tokens WHERE user_id = ${userId}`;
  return row ?? null;
}

type McpUser = { id: number; username: string; role: Role; hide_emails: boolean; group_id: number | null; shared_access: boolean };

/**
 * Compte associé au jeton : actif, et toujours autorisé (admin, super admin, ou utilisateur d'un groupe qui autorise le MCP).
 * Un rôle rétrogradé ou un groupe qui retire l'autorisation coupe l'accès immédiatement.
 */
async function userForToken(token: string): Promise<McpUser | null> {
  if (!/^mcp_[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  await ensureSchema();
  const [user] = await sql<McpUser[]>`
    SELECT u.id, u.username, u.role, u.hide_emails, u.group_id, coalesce(g.shared_access, true) AS shared_access
    FROM mcp_tokens t JOIN app_users u ON u.id = t.user_id LEFT JOIN groups g ON g.id = u.group_id
    WHERE t.token_hash = ${hashToken(token)} AND u.active
      AND (u.role IN ('admin', 'super_admin') OR coalesce(g.mcp_for_users, false))`;
  if (user) await sql`UPDATE mcp_tokens SET last_used_at = now() WHERE user_id = ${user.id}`;
  return user ?? null;
}

// ---------- Outils ----------

const MAX_ROWS = 500;
const FIELD_KEYS = FILTER_COLUMNS.map((c) => c.key);
const OPERATOR_KEYS = FILTER_OPERATORS.map((o) => o.key);

const conditionSchema = {
  type: "object",
  properties: {
    field: { type: "string", enum: FIELD_KEYS, description: "Champ filtré : " + FILTER_COLUMNS.map((c) => `${c.key} (${c.label})`).join(", ") },
    operator: {
      type: "string",
      enum: OPERATOR_KEYS,
      description:
        "eq = égal à, neq = différent de, contains = contient, contains_any = contient l'un de (valeurs séparées par des virgules), " +
        "not_contains = ne contient pas, not_contains_any = ne contient aucun de, empty = est vide, not_empty = n'est pas vide",
    },
    value: { type: "string", description: "Valeur (inutile pour empty / not_empty). Majuscules et accents ignorés." },
  },
  required: ["field", "operator"],
  additionalProperties: false,
};

const filterProperties = {
  text: { type: "string", description: "Recherche libre dans nom, prénom, email et société." },
  match: { type: "string", enum: ["all", "any"], description: "all : toutes les conditions (ET, par défaut) ; any : au moins une (OU)." },
  conditions: { type: "array", items: conditionSchema, maxItems: 30, description: "Conditions principales." },
  groups: {
    type: "array",
    maxItems: 10,
    description: "Groupes de conditions, chacun avec son propre ET / OU, combinés aux conditions principales selon `match`.",
    items: {
      type: "object",
      properties: { match: { type: "string", enum: ["all", "any"] }, conditions: { type: "array", items: conditionSchema, maxItems: 30 } },
      required: ["conditions"],
      additionalProperties: false,
    },
  },
};

const TOOLS = [
  {
    name: "search_people",
    title: "Rechercher des personnes",
    description:
      `Recherche des contacts dans la base BONJOUR IA et renvoie leurs fiches (${MAX_ROWS} au maximum par appel ; ` +
      "paginer avec offset). Chaque fiche renvoyée compte dans le quota mensuel d'exports du groupe : " +
      "utiliser count_people pour connaître le volume avant d'extraire.",
    inputSchema: {
      type: "object",
      properties: {
        ...filterProperties,
        limit: { type: "integer", minimum: 1, maximum: MAX_ROWS, description: "Nombre de fiches à renvoyer (100 par défaut)." },
        offset: { type: "integer", minimum: 0, description: "Position de départ, pour la page suivante (next_offset)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "count_people",
    title: "Compter des personnes",
    description: "Compte les contacts correspondant aux filtres, sans renvoyer de fiche (ne consomme pas le quota d'exports).",
    inputSchema: { type: "object", properties: filterProperties, additionalProperties: false },
  },
  {
    name: "list_values",
    title: "Valeurs existantes d'un champ",
    description:
      "Liste les valeurs présentes dans la base pour un champ (secteur, ville, région, famille de poste), avec leur nombre de fiches. " +
      "Utile pour trouver l'orthographe exacte à utiliser avec l'opérateur eq.",
    inputSchema: {
      type: "object",
      properties: {
        field: { type: "string", enum: [...FACET_FIELDS], description: "sector, city, region ou job_family" },
        contains: { type: "string", description: "Ne garder que les valeurs contenant ce texte." },
        limit: { type: "integer", minimum: 1, maximum: 500, description: "100 par défaut." },
      },
      required: ["field"],
      additionalProperties: false,
    },
  },
] as const;

const INSTRUCTIONS =
  "Serveur de la base de contacts BONJOUR IA (personnes en entreprise : nom, email, téléphone, poste, société, secteur, " +
  "ville, région, code postal, SIREN / SIRET, code IDCC de la convention collective, LinkedIn). " +
  "Les filtres ignorent majuscules et accents. Pour un métier, filtrer job_title avec contains / contains_any " +
  "(ex. « ingénieur, engineer ») ou job_family (voir list_values). Pour une ville, city eq « Paris » regroupe aussi " +
  "les variantes (« Paris 8e », « Greater Paris Area »…). Appeler count_people avant search_people pour estimer le volume ; " +
  "chaque fiche extraite par search_people compte dans le quota mensuel d'exports du groupe.";

type Condition = { field?: unknown; operator?: unknown; value?: unknown };
type FilterArgs = { text?: unknown; match?: unknown; conditions?: unknown; groups?: unknown };

const conjOf = (m: unknown) => (m === "any" ? "or" : "and");
const rulesOf = (list: unknown) =>
  (Array.isArray(list) ? list : []).map((c: Condition) => ({ field: c?.field, op: c?.operator, value: typeof c?.value === "string" ? c.value : "" }));

/** Arguments de l'outil → filtres de l'application (vérifiés par parseFilters, comme ceux de l'URL). */
function filtersOf(args: FilterArgs): Filters {
  const items = [
    ...rulesOf(args.conditions),
    ...(Array.isArray(args.groups) ? args.groups : []).map((g: { match?: unknown; conditions?: unknown }) => ({
      conj: conjOf(g?.match),
      rules: rulesOf(g?.conditions),
    })),
  ] as unknown as FilterItem[];
  const params = new URLSearchParams();
  if (typeof args.text === "string" && args.text.trim()) params.set("q", args.text);
  if (items.length) params.set("f", JSON.stringify({ conj: conjOf(args.match), items } satisfies FilterTree));
  return parseFilters(params);
}

/** Fiche sans les champs vides (réponses plus courtes pour l'assistant). */
function compact(p: Person) {
  const out: Record<string, unknown> = { id: p.id };
  for (const k of PERSON_KEYS) if (p[k]) out[k] = p[k];
  return out;
}

const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
const intIn = (v: unknown, min: number, max: number, dflt: number) =>
  Number.isInteger(v) ? Math.min(max, Math.max(min, v as number)) : dflt;

class ToolError extends Error {}

export async function callTool(user: McpUser, name: string, args: Record<string, unknown>) {
  const viewer = viewerOf(user);
  if (name === "count_people") {
    const filters = filtersOf(args);
    const { total } = await searchPeopleAt(filters, 0, 0, viewer);
    return { summary: describeFilters(filters), rows: 0, result: { total, filters: describeFilters(filters) || "aucun filtre" } };
  }
  if (name === "search_people") {
    const filters = filtersOf(args);
    const limit = intIn(args.limit, 1, MAX_ROWS, 100);
    const offset = intIn(args.offset, 0, 10_000_000, 0);
    const { total, rows } = await searchPeopleAt(filters, offset, limit, viewer);
    // Quota mensuel d'exports du groupe (le super admin n'est pas concerné)
    if (rows.length && user.role !== "super_admin" && user.group_id) {
      const quota = await groupQuota(user.group_id);
      if (quota?.maxExportsMonth != null && quota.exportedThisMonth + rows.length > quota.maxExportsMonth) {
        const left = Math.max(0, quota.maxExportsMonth - quota.exportedThisMonth);
        throw new ToolError(`Quota d'exports du groupe dépassé : ${left} fiche(s) encore extractible(s) ce mois-ci, ${rows.length} demandée(s). Réduisez limit ou affinez les filtres.`);
      }
    }
    const summary = describeFilters(filters);
    if (rows.length) {
      await sql`INSERT INTO export_log (user_id, row_count, filters) VALUES (${user.id}, ${rows.length}, ${"MCP : " + (summary || "aucun filtre")})`;
    }
    const next = offset + rows.length < total ? offset + rows.length : null;
    return {
      summary,
      rows: rows.length,
      result: { total, offset, returned: rows.length, next_offset: next, filters: summary || "aucun filtre", people: rows.map(compact) },
    };
  }
  if (name === "list_values") {
    const field = args.field as FacetField;
    if (!FACET_FIELDS.includes(field)) throw new ToolError(`Champ inconnu : utilisez ${FACET_FIELDS.join(", ")}.`);
    const needle = typeof args.contains === "string" ? fold(args.contains.trim()) : "";
    const all = (await facetValues({}, viewer))[field];
    const list = needle ? all.filter((v) => fold(v.value).includes(needle)) : all;
    const values = [...list].sort((a, b) => b.count - a.count).slice(0, intIn(args.limit, 1, 500, 100));
    return { summary: `${field}${needle ? ` contient ${args.contains}` : ""}`, rows: 0, result: { field, total_values: list.length, values } };
  }
  throw new ToolError(`Outil inconnu : ${name}`);
}

// ---------- Protocole MCP (JSON-RPC 2.0 sur HTTP, réponses JSON, sans session) ----------

const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

type RpcMessage = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Mcp-Session-Id, Mcp-Protocol-Version",
};

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: CORS });
const rpcError = (id: RpcMessage["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

async function handleMessage(user: McpUser, msg: RpcMessage) {
  const isRequest = msg.id !== undefined && msg.id !== null;
  if (msg?.jsonrpc !== "2.0" || typeof msg.method !== "string") return isRequest ? rpcError(msg.id, -32600, "Requête invalide") : null;
  // Notifications (initialized, cancelled…) : rien à répondre
  if (!isRequest) return null;
  const ok = (result: unknown) => ({ jsonrpc: "2.0", id: msg.id, result });

  switch (msg.method) {
    case "initialize": {
      const asked = String(msg.params?.protocolVersion ?? "");
      return ok({
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "bonjour-ia-bdd", title: "BONJOUR IA — Base de contacts", version: "1.0.0" },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: TOOLS });
    case "tools/call": {
      const name = String(msg.params?.name ?? "");
      const args = (msg.params?.arguments && typeof msg.params.arguments === "object" ? msg.params.arguments : {}) as Record<string, unknown>;
      if (!TOOLS.some((t) => t.name === name)) return rpcError(msg.id, -32602, `Outil inconnu : ${name}`);
      try {
        const { summary, rows, result } = await callTool(user, name, args);
        await sql`INSERT INTO mcp_log (user_id, tool, summary, row_count) VALUES (${user.id}, ${name}, ${summary || null}, ${rows})`;
        return ok({ content: [{ type: "text", text: JSON.stringify(result) }] });
      } catch (err) {
        const message = err instanceof ToolError ? err.message : "Erreur interne pendant la recherche.";
        if (!(err instanceof ToolError)) console.error("MCP : outil en échec", err);
        await sql`INSERT INTO mcp_log (user_id, tool, summary, row_count, ok) VALUES (${user.id}, ${name}, ${message.slice(0, 500)}, 0, false)`.catch(() => {});
        return ok({ content: [{ type: "text", text: message }], isError: true });
      }
    }
    default:
      return rpcError(msg.id, -32601, `Méthode non prise en charge : ${msg.method}`);
  }
}

/** Point d'entrée HTTP du serveur MCP. `token` : jeton de l'URL, sinon en-tête « Authorization: Bearer ». */
export async function handleMcpRequest(req: Request, token?: string) {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  // Pas de flux SSE côté serveur : uniquement des requêtes POST
  if (req.method !== "POST") return new Response("Méthode non autorisée", { status: 405, headers: { ...CORS, Allow: "POST, OPTIONS" } });

  const bearer = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  const user = await userForToken((token ?? bearer ?? "").trim());
  if (!user) return json(rpcError(null, -32001, "Jeton MCP invalide, révoqué ou accès MCP retiré : générez une nouvelle URL dans BONJOUR IA (menu MCP)."), 401);

  const body = await req.json().catch(() => undefined);
  if (body === undefined) return json(rpcError(null, -32700, "JSON invalide"), 400);
  if (Array.isArray(body)) {
    const replies = (await Promise.all(body.slice(0, 20).map((m) => handleMessage(user, m)))).filter(Boolean);
    return replies.length ? json(replies) : new Response(null, { status: 202, headers: CORS });
  }
  const reply = await handleMessage(user, body as RpcMessage);
  return reply ? json(reply) : new Response(null, { status: 202, headers: CORS });
}
