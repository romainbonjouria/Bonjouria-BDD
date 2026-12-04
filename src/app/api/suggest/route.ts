import { getCurrentUser } from "@/lib/auth";
import { SHORT_LIST_FIELDS, SUGGEST_FIELDS, SUGGEST_MIN_CHARS, type SuggestField } from "@/lib/fields";
import { suggestValues, viewerOf } from "@/lib/people";

export const dynamic = "force-dynamic";

/**
 * Suggestions pendant la saisie d'un filtre : GET /api/suggest?field=city&q=cle
 * → [{ value: "Clermont-Ferrand", count: 1234 }, …], dans l'espace visible par l'utilisateur.
 * Moins de 3 caractères : rien, sauf un champ vide pour les champs à peu de valeurs (famille de poste, région, pays).
 */
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Non authentifié" }, { status: 401 });

  const params = new URL(req.url).searchParams;
  const field = params.get("field") as SuggestField;
  if (!(SUGGEST_FIELDS as readonly string[]).includes(field)) return Response.json([]);
  const q = (params.get("q") ?? "").trim();
  if (q.length < SUGGEST_MIN_CHARS && !(q === "" && SHORT_LIST_FIELDS.includes(field))) return Response.json([]);
  // Espace de données choisi par le super admin (ignoré pour les autres)
  const space = params.get("space") ?? undefined;

  const values = await suggestValues(field, q, viewerOf(user), space && /^(shared|\d+)$/.test(space) ? { space } : {});
  return Response.json(values, { headers: { "Cache-Control": "private, max-age=30" } });
}
