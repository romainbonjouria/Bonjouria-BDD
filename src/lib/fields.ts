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

// Filtres de recherche disponibles (en plus de la recherche libre "q")
// job_family est une colonne dérivée (regroupement des postes), absente des CSV et de la fiche
// Le filtre « Poste » s'appuie sur job_family (postes regroupés par métier), plus lisible que les intitulés bruts
export const FILTER_FIELDS = ["sector", "city", "job_family"] as const;
export type FilterField = (typeof FILTER_FIELDS)[number];
export const FILTER_LABEL: Record<FilterField, string> = { sector: "Secteur", city: "Ville", job_family: "Poste" };
// Filtres de présence : champ renseigné ou vide
export const PRESENCE_FIELDS = ["email", "phone"] as const;
export type PresenceField = (typeof PRESENCE_FIELDS)[number];
export type Presence = "filled" | "empty";
export const PRESENCE_LABEL: Record<PresenceField, string> = { email: "Email", phone: "Téléphone" };
// Chaque filtre accepte plusieurs valeurs (OU entre valeurs d'un même filtre, ET entre filtres)
// idcc : codes saisis à la main (une fiche correspond si l'un de ses codes IDCC est dans la liste)
export type Filters = { q?: string; space?: string; idcc?: string[] } & Partial<Record<FilterField, string[]>> &
  Partial<Record<PresenceField, Presence>>;

// Champs saisissables une fois pour tout un fichier importé (appliqués aux lignes où la cellule est vide)
export const BATCH_FIELDS = ["sector", "city"] as const satisfies readonly PersonField[];
export type BatchField = (typeof BATCH_FIELDS)[number];
