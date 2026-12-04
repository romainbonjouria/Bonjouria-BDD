// Définition des champs d'une personne, partagée entre client et serveur.

export const PERSON_FIELDS = [
  { key: "first_name", label: "Prénom", aliases: ["prenom", "firstname", "first name", "given name", "first", "prenom du contact"] },
  { key: "last_name", label: "Nom", aliases: ["nom", "lastname", "last name", "nom de famille", "surname", "family name", "last", "nom du contact"] },
  { key: "email", label: "Email", aliases: ["email", "e mail", "mail", "courriel", "adresse email", "adresse mail", "adresse e mail", "work email", "business email", "professional email", "email address", "e mail address", "email professionnel", "mail professionnel", "email pro", "personal email", "primary email", "contact email"] },
  { key: "phone", label: "Téléphone", aliases: ["telephone", "tel", "phone", "mobile", "portable", "numero", "numero de telephone", "n de telephone", "n telephone", "numero tel", "num tel", "numero de tel", "n de tel", "tel portable", "telephone portable", "telephone mobile", "gsm", "phone number", "mobile phone", "work phone", "direct phone", "cell phone", "telephone professionnel", "tel pro"] },
  { key: "company", label: "Société", aliases: ["societe", "entreprise", "company", "organisation", "organization", "raison sociale", "nom de societe", "nom societe", "nom de la societe", "nom entreprise", "employeur", "company name", "organization name", "organisation name", "account name", "current company", "employer"] },
  { key: "siren", label: "SIREN", aliases: ["siren", "n siren", "no siren", "numero siren", "num siren", "siren entreprise", "siren societe", "code siren"] },
  { key: "siret", label: "SIRET", aliases: ["siret", "n siret", "no siret", "numero siret", "num siret", "siret etablissement", "code siret"] },
  // Rempli automatiquement depuis le SIRET / SIREN (voir idcc-detect) ; une valeur importée est conservée
  { key: "idcc", label: "IDCC", aliases: ["idcc", "code idcc", "n idcc", "numero idcc", "convention collective", "code convention collective", "ccn", "code ccn"] },
  { key: "job_title", label: "Poste", aliases: ["poste", "fonction", "titre", "job title", "title", "position", "intitule de poste", "job", "current title", "headline", "role"] },
  { key: "sector", label: "Secteur d'activité", aliases: ["secteur", "secteur d activite", "secteur activite", "activite", "industry", "industrie", "domaine", "domaine d activite", "sector", "company industry"] },
  { key: "city", label: "Ville", aliases: ["ville", "city", "commune", "localite", "town", "location city", "company city"] },
  { key: "region", label: "Région", aliases: ["region", "regions", "region administrative", "state", "province", "location region", "company region", "location state", "company state"] },
  { key: "postal_code", label: "Code postal", aliases: ["code postal", "cp", "postal code", "zip", "zip code", "codepostal", "postcode", "post code", "postal"] },
  { key: "country", label: "Pays", aliases: ["pays", "country", "company country", "location country"] },
  { key: "linkedin", label: "LinkedIn", aliases: ["linkedin", "profil linkedin", "linkedin url", "url linkedin", "linkedin profile", "linkedin profile url", "person linkedin url", "profile url", "linkedin link", "lien linkedin"] },
  { key: "notes", label: "Notes", aliases: ["notes", "note", "commentaire", "commentaires", "remarques"] },
] as const;

export type PersonField = (typeof PERSON_FIELDS)[number]["key"];
export const PERSON_KEYS = PERSON_FIELDS.map((f) => f.key) as PersonField[];
export const FIELD_LABEL = Object.fromEntries(PERSON_FIELDS.map((f) => [f.key, f.label])) as Record<PersonField, string>;

export type Person = { id: number } & Record<PersonField, string | null>;

export function normalizeHeader(h: string) {
  return h
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const ALIAS_MAP = new Map<string, PersonField>();
for (const f of PERSON_FIELDS) {
  for (const a of [f.key, f.label, ...f.aliases]) ALIAS_MAP.set(normalizeHeader(a), f.key);
}

/** Associe un en-tête CSV à un champ connu (ou null si non reconnu). */
export function matchHeader(header: string): PersonField | null {
  return ALIAS_MAP.get(normalizeHeader(header)) ?? null;
}

// ---------- Filtres avancés ----------
// Une liste de conditions « champ / opérateur / valeur » reliées par ET ou OU, avec des groupes de conditions.
// job_family est une colonne dérivée (regroupement des postes par métier), absente des CSV et de la fiche
export const FILTER_COLUMNS = [
  { key: "first_name", label: "Prénom" },
  { key: "last_name", label: "Nom" },
  { key: "email", label: "Email" },
  { key: "phone", label: "Téléphone" },
  { key: "sector", label: "Secteur" },
  { key: "city", label: "Ville" },
  { key: "region", label: "Région" },
  { key: "job_title", label: "Poste" },
  { key: "job_family", label: "Famille de poste" },
  { key: "company", label: "Société" },
  { key: "siren", label: "SIREN" },
  { key: "siret", label: "SIRET" },
  { key: "idcc", label: "Code IDCC" },
  { key: "postal_code", label: "Code postal" },
  { key: "country", label: "Pays" },
  { key: "linkedin", label: "LinkedIn" },
  { key: "notes", label: "Notes" },
] as const;
export type FilterColumn = (typeof FILTER_COLUMNS)[number]["key"];

export const FILTER_OPERATORS = [
  { key: "eq", label: "égal à" },
  { key: "neq", label: "différent de" },
  { key: "contains", label: "contient" },
  { key: "contains_any", label: "contient l'un de" },
  { key: "not_contains", label: "ne contient pas" },
  { key: "not_contains_any", label: "ne contient aucun de" },
  { key: "empty", label: "est vide" },
  { key: "not_empty", label: "n'est pas vide" },
] as const;
export type FilterOperator = (typeof FILTER_OPERATORS)[number]["key"];
/** Opérateurs qui prennent plusieurs valeurs, séparées par des virgules. */
export const LIST_OPERATORS: readonly FilterOperator[] = ["contains_any", "not_contains_any"];

/** Champs dont les valeurs existantes sont suggérées pendant la saisie d'un filtre (texte libre long et liens exclus). */
export const SUGGEST_FIELDS = [
  "first_name", "last_name", "email", "phone", "sector", "city", "region", "job_title", "job_family",
  "company", "siren", "siret", "idcc", "postal_code", "country",
] as const satisfies readonly FilterColumn[];
export type SuggestField = (typeof SUGGEST_FIELDS)[number];
/** Nombre de caractères à taper avant les suggestions. */
export const SUGGEST_MIN_CHARS = 3;
/** Champs à peu de valeurs : toutes proposées dès que le champ est sélectionné, sans rien taper. */
export const SHORT_LIST_FIELDS: readonly SuggestField[] = ["job_family", "region", "country"];
/** Opérateurs sans valeur à saisir. */
export const NO_VALUE_OPERATORS: readonly FilterOperator[] = ["empty", "not_empty"];

export type Conjunction = "and" | "or";
export type FilterRule = { field: FilterColumn; op: FilterOperator; value: string; off?: boolean };
export type FilterGroup = { conj: Conjunction; rules: FilterRule[]; off?: boolean };
export type FilterItem = FilterRule | FilterGroup;
export type FilterTree = { conj: Conjunction; items: FilterItem[] };

export const isGroup = (i: FilterItem): i is FilterGroup => "rules" in i;

/** « Directeur, RH » → ["Directeur", "RH"] */
export function splitList(v: string) {
  return [...new Set(v.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean))].slice(0, 50);
}

/** Condition prise en compte : affichée (œil ouvert) et complète. */
export function ruleActive(r: FilterRule) {
  if (r.off) return false;
  if (NO_VALUE_OPERATORS.includes(r.op)) return true;
  return LIST_OPERATORS.includes(r.op) ? splitList(r.value).length > 0 : r.value.trim() !== "";
}

/** Nombre de conditions réellement appliquées. */
export function countActive(tree?: FilterTree) {
  if (!tree) return 0;
  let n = 0;
  for (const i of tree.items) {
    if (isGroup(i)) {
      if (!i.off) n += i.rules.filter(ruleActive).length;
    } else if (ruleActive(i)) n++;
  }
  return n;
}

// Champs dont les valeurs existantes sont proposées pendant la saisie
export const FACET_FIELDS = ["sector", "city", "region", "job_family"] as const;
export type FacetField = (typeof FACET_FIELDS)[number];

/** list : identifiant d'une liste de contacts (n'affiche que ses fiches). */
export type Filters = { q?: string; space?: string; list?: string; f?: FilterTree };

/** Filtres → query string stable (sert aussi à reconnaître une recherche enregistrée). */
export function filtersToQuery(filters: Filters, extra: Record<string, string> = {}) {
  const p = new URLSearchParams();
  if (filters.q) p.set("q", filters.q);
  if (filters.space) p.set("space", filters.space);
  if (filters.list) p.set("list", filters.list);
  if (filters.f) p.set("f", JSON.stringify(filters.f));
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  return p.toString();
}

const COLUMN_LABEL = Object.fromEntries(FILTER_COLUMNS.map((c) => [c.key, c.label])) as Record<FilterColumn, string>;
const OPERATOR_LABEL = Object.fromEntries(FILTER_OPERATORS.map((o) => [o.key, o.label])) as Record<FilterOperator, string>;

function describeRule(r: FilterRule) {
  const head = `${COLUMN_LABEL[r.field]} ${OPERATOR_LABEL[r.op]}`;
  if (NO_VALUE_OPERATORS.includes(r.op)) return head;
  return `${head} ${LIST_OPERATORS.includes(r.op) ? splitList(r.value).join(", ") : r.value.trim()}`;
}

/** Description lisible des filtres actifs, ex. « Email n'est pas vide et (Poste contient RH ou Poste contient Directeur) ». */
export function describeFilters(filters: Filters) {
  const parts: string[] = [];
  if (filters.q) parts.push(`Recherche ${filters.q}`);
  const tree = filters.f;
  if (tree) {
    const word = (c: Conjunction) => (c === "or" ? " ou " : " et ");
    const items: string[] = [];
    for (const i of tree.items) {
      if (isGroup(i)) {
        if (i.off) continue;
        const rules = i.rules.filter(ruleActive).map(describeRule);
        if (rules.length) items.push(rules.length > 1 ? `(${rules.join(word(i.conj))})` : rules[0]);
      } else if (ruleActive(i)) items.push(describeRule(i));
    }
    if (items.length) parts.push(items.join(word(tree.conj)));
  }
  return parts.join(" et ");
}

// Champs saisissables une fois pour tout un fichier importé (appliqués aux lignes où la cellule est vide)
export const BATCH_FIELDS = ["sector", "city"] as const satisfies readonly PersonField[];
export type BatchField = (typeof BATCH_FIELDS)[number];

// ---------- Tri et taille de page du tableau ----------

/** Colonnes sur lesquelles on peut trier en cliquant sur l'en-tête. */
export const SORT_KEYS = [
  "first_name", "last_name", "email", "phone", "job_title", "company", "sector", "city",
  "postal_code", "region", "country", "idcc", "siren", "siret",
] as const satisfies readonly PersonField[];
export type SortKey = (typeof SORT_KEYS)[number];
export type Sort = { key: SortKey; dir: "asc" | "desc" };

export const PAGE_SIZES = [50, 100, 200] as const;
export const DEFAULT_PAGE_SIZE = 50;

type Params = Record<string, string | string[] | undefined> | URLSearchParams;
const param = (params: Params, k: string) => {
  const v = params instanceof URLSearchParams ? params.get(k) : params[k];
  return (Array.isArray(v) ? v[0] : v) ?? undefined;
};

/** Tri demandé dans l'URL (?sort=company&dir=desc), ou null pour l'ordre par défaut (nom, prénom). */
export function parseSort(params: Params): Sort | null {
  const key = param(params, "sort");
  if (!key || !(SORT_KEYS as readonly string[]).includes(key)) return null;
  return { key: key as SortKey, dir: param(params, "dir") === "desc" ? "desc" : "asc" };
}

export function parsePageSize(params: Params): number {
  const n = Number(param(params, "size"));
  return (PAGE_SIZES as readonly number[]).includes(n) ? n : DEFAULT_PAGE_SIZE;
}

/** Paramètres d'affichage à garder d'une page à l'autre (tri, taille de page), sans les valeurs par défaut. */
export function viewParams(sort: Sort | null, size: number): Record<string, string> {
  return {
    ...(sort ? { sort: sort.key, dir: sort.dir } : {}),
    ...(size !== DEFAULT_PAGE_SIZE ? { size: String(size) } : {}),
  };
}
