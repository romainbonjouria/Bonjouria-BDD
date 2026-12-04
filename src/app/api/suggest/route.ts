import { getCurrentUser } from "@/lib/auth";
import { SUGGEST_FIELDS, SUGGEST_MIN_CHARS, type SuggestField } from "@/lib/fields";
import { parseFilters, suggestValues, viewerOf } from "@/lib/people";

export const dynamic = "force-dynamic";

/**
 * Suggestions pendant la saisie d'un filtre : GET /api/suggest?field=city&text=cle&f=…&q=…&list=…&space=…
 * → [{ value: "Clermont-Ferrand", count: 42 }, …]. Le nombre compte les fiches qui répondent aussi au reste
 * de la recherche (recherche libre, liste ouverte, espace, autres filtres), parmi celles que l'utilisateur peut voir.
 * Rien avant 3 caractères.
 */
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Non authentifié" }, { status: 401 });

  const params = new URL(req.url).searchParams;
  const field = params.get("field") as SuggestField;
  if (!(SUGGEST_FIELDS as readonly string[]).includes(field)) return Response.json([]);
  const text = (params.get("text") ?? "").trim();
  if (text.length < SUGGEST_MIN_CHARS) return Response.json([]);

  const values = await suggestValues(field, text, viewerOf(user), parseFilters(params));
  return Response.json(values, { headers: { "Cache-Control": "private, max-age=30" } });
}
