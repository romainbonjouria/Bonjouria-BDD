import "server-only";
import { sql } from "./db";

/**
 * Code IDCC (convention collective) d'une entreprise, à partir de son SIRET ou de son SIREN.
 *
 * Source : l'annuaire officiel des entreprises (recherche-entreprises.api.gouv.fr), qui publie
 * les IDCC déclarés par les employeurs dans leurs DSN. Sans SIREN ni SIRET, on ne cherche rien.
 *  - SIRET : IDCC de l'établissement (le plus précis : une entreprise peut appliquer une convention par site) ;
 *  - SIREN seul : IDCC de l'entreprise (plusieurs codes possibles, séparés par des virgules).
 * Le code 9999 signifie « sans convention collective » : il n'est gardé que s'il est le seul.
 */

const REGISTRY_URL = "https://recherche-entreprises.api.gouv.fr/search";
const CONCURRENCY = 4; // limite de l'API : 7 requêtes / seconde
const CACHE_DAYS = 90;
const NO_CONVENTION = "9999";

const digits = (v: unknown) => (v == null ? "" : String(v).replace(/\D/g, ""));

/** SIREN / SIRET nettoyés (espaces, points…) ; le SIREN se déduit du SIRET s'il manque. */
export function normalizeCompanyIds(row: { siren?: unknown; siret?: unknown }) {
  const siretDigits = digits(row.siret);
  const sirenDigits = digits(row.siren);
  const siret = siretDigits.length === 14 ? siretDigits : null;
  const siren = sirenDigits.length === 9 ? sirenDigits : siret ? siret.slice(0, 9) : null;
  return { siren, siret };
}

let tableReady: Promise<unknown> | null = null;
function ensureTable() {
  tableReady ??= sql`
    CREATE TABLE IF NOT EXISTS company_idcc (
      lookup_key TEXT PRIMARY KEY,   -- siret:<14 chiffres> ou siren:<9 chiffres>
      idcc       TEXT,               -- NULL = aucun IDCC publié
      checked_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`.then(() => sql`ALTER TABLE company_idcc ENABLE ROW LEVEL SECURITY`);
  return tableReady;
}

type RegistryResult = {
  siren?: string;
  complements?: { liste_idcc?: string[] | null };
  siege?: { siret?: string; liste_idcc?: string[] | null };
  matching_etablissements?: { siret?: string; liste_idcc?: string[] | null }[];
};

function cleanList(list: (string | null | undefined)[] | null | undefined) {
  const codes = [...new Set((list ?? []).map((c) => digits(c).padStart(4, "0")).filter((c) => c !== "0000"))];
  const real = codes.filter((c) => c !== NO_CONVENTION);
  const kept = real.length ? real : codes;
  return kept.length ? kept.sort().join(", ") : null;
}

async function fetchIdcc(siren: string, siret: string | null): Promise<string | null> {
  const url = `${REGISTRY_URL}?per_page=1&q=${siret ?? siren}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (res.status === 429) {
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
        continue;
      }
      if (!res.ok) throw new Error(`Annuaire des entreprises : erreur ${res.status}`);
      const data = (await res.json()) as { results?: RegistryResult[] };
      // La recherche est plein texte : on n'accepte que l'entreprise exacte
      const r = (data.results ?? []).find((x) => x.siren === siren);
      if (!r) return null;
      if (siret) {
        const etab = r.siege?.siret === siret ? r.siege : r.matching_etablissements?.find((e) => e.siret === siret);
        const fromEtab = cleanList(etab?.liste_idcc);
        if (fromEtab) return fromEtab;
      }
      return cleanList(r.complements?.liste_idcc);
    } catch (err) {
      if (attempt === 2) throw err;
    }
  }
  throw new Error("Annuaire des entreprises indisponible");
}

/**
 * IDCC de chaque identifiant demandé (clé : SIRET s'il est connu, sinon SIREN).
 * Les résultats sont gardés en cache ; une erreur de l'annuaire laisse l'identifiant sans réponse.
 */
export async function detectIdcc(ids: { siren: string; siret: string | null }[]) {
  await ensureTable();
  const keyOf = (i: { siren: string; siret: string | null }) => (i.siret ? `siret:${i.siret}` : `siren:${i.siren}`);
  const unique = new Map(ids.map((i) => [keyOf(i), i]));
  const found = new Map<string, string | null>();
  if (unique.size === 0) return { get: (i: { siren: string; siret: string | null }) => found.get(keyOf(i)) };

  const cached = await sql<{ lookup_key: string; idcc: string | null }[]>`
    SELECT lookup_key, idcc FROM company_idcc
    WHERE lookup_key IN ${sql([...unique.keys()])} AND checked_at > now() - make_interval(days => ${CACHE_DAYS})`;
  for (const c of cached) found.set(c.lookup_key, c.idcc);

  const todo = [...unique].filter(([k]) => !found.has(k));
  const fresh: { lookup_key: string; idcc: string | null }[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, todo.length) }, async () => {
      while (next < todo.length) {
        const [key, i] = todo[next++];
        try {
          const idcc = await fetchIdcc(i.siren, i.siret);
          found.set(key, idcc);
          fresh.push({ lookup_key: key, idcc });
        } catch (err) {
          console.error("Recherche IDCC en échec", key, err);
        }
        await new Promise((r) => setTimeout(r, 150));
      }
    }),
  );
  if (fresh.length) {
    await sql`
      INSERT INTO company_idcc ${sql(fresh, ["lookup_key", "idcc"])}
      ON CONFLICT (lookup_key) DO UPDATE SET idcc = EXCLUDED.idcc, checked_at = now()`;
  }
  return { get: (i: { siren: string; siret: string | null }) => found.get(keyOf(i)) };
}
