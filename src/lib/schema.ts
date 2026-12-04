import "server-only";
import { sql } from "./db";

let ready: Promise<unknown> | null = null;

/** Applique à la volée les ajouts de schéma récents (idempotent, une fois par processus). */
export function ensureSchema() {
  ready ??= migrate().catch((err) => {
    ready = null; // réessaiera à la requête suivante
    throw err;
  });
  return ready;
}

async function migrate() {
  await sql`ALTER TABLE app_users ADD COLUMN IF NOT EXISTS hide_emails BOOLEAN NOT NULL DEFAULT FALSE`;
  await sql`
    CREATE TABLE IF NOT EXISTS export_log (
      id          BIGSERIAL PRIMARY KEY,
      user_id     INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
      exported_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      row_count   INTEGER NOT NULL,
      filters     TEXT
    )`;
  await sql`CREATE INDEX IF NOT EXISTS export_log_user_idx ON export_log (user_id, exported_at DESC)`;
  await sql`ALTER TABLE export_log ENABLE ROW LEVEL SECURITY`;

  // Groupes (sociétés clientes) et invitations par email
  await sql`
    CREATE TABLE IF NOT EXISTS groups (
      id         SERIAL PRIMARY KEY,
      name       TEXT NOT NULL UNIQUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  await sql`ALTER TABLE groups ENABLE ROW LEVEL SECURITY`;
  await sql`ALTER TABLE app_users ADD COLUMN IF NOT EXISTS group_id INTEGER REFERENCES groups(id) ON DELETE SET NULL`;
  await sql`
    CREATE TABLE IF NOT EXISTS invitations (
      id         SERIAL PRIMARY KEY,
      email      TEXT NOT NULL,
      role       TEXT NOT NULL CHECK (role IN ('admin', 'user')),
      group_id   INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      invited_by INTEGER REFERENCES app_users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      expires_at TIMESTAMPTZ NOT NULL,
      used_at    TIMESTAMPTZ
    )`;
  await sql`ALTER TABLE invitations ENABLE ROW LEVEL SECURITY`;

  // Familles de métiers (regroupement des intitulés de poste)
  await sql`ALTER TABLE people ADD COLUMN IF NOT EXISTS job_family TEXT`;
  await sql`CREATE INDEX IF NOT EXISTS people_job_family_idx ON people (job_family)`;
  await sql`
    CREATE TABLE IF NOT EXISTS job_families (
      title_key     TEXT PRIMARY KEY,
      family        TEXT NOT NULL,
      source        TEXT NOT NULL,
      classified_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  await sql`ALTER TABLE job_families ENABLE ROW LEVEL SECURITY`;

  // Historique des connexions (tableau de bord) et quotas par groupe
  await sql`
    CREATE TABLE IF NOT EXISTS login_log (
      id        BIGSERIAL PRIMARY KEY,
      user_id   INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
      logged_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  await sql`CREATE INDEX IF NOT EXISTS login_log_user_idx ON login_log (user_id, logged_at DESC)`;
  await sql`ALTER TABLE login_log ENABLE ROW LEVEL SECURITY`;
  await sql`ALTER TABLE groups ADD COLUMN IF NOT EXISTS max_users INTEGER`;
  await sql`ALTER TABLE groups ADD COLUMN IF NOT EXISTS max_exports_month INTEGER`;

  // Espaces de données : base commune (owner_group_id NULL) ou espace privé d'un groupe
  await sql`ALTER TABLE groups ADD COLUMN IF NOT EXISTS shared_access BOOLEAN NOT NULL DEFAULT TRUE`;
  await sql`ALTER TABLE people ADD COLUMN IF NOT EXISTS owner_group_id INTEGER REFERENCES groups(id) ON DELETE CASCADE`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS people_email_shared_uniq ON people (email) WHERE owner_group_id IS NULL`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS people_email_private_uniq ON people (owner_group_id, email) WHERE owner_group_id IS NOT NULL`;
  await sql`CREATE INDEX IF NOT EXISTS people_owner_idx ON people (owner_group_id)`;
  // L'ancienne unicité globale sur l'email empêcherait le même email dans deux espaces
  await sql`ALTER TABLE people DROP CONSTRAINT IF EXISTS people_email_key`;

  // Identifiants de l'entreprise et convention collective (IDCC, déduit du SIRET / SIREN)
  await sql`ALTER TABLE people ADD COLUMN IF NOT EXISTS siren TEXT`;
  await sql`ALTER TABLE people ADD COLUMN IF NOT EXISTS siret TEXT`;
  await sql`ALTER TABLE people ADD COLUMN IF NOT EXISTS idcc TEXT`;
  await sql`ALTER TABLE people ADD COLUMN IF NOT EXISTS region TEXT`;

  // Recherches enregistrées par chaque utilisateur (query string des filtres)
  await sql`
    CREATE TABLE IF NOT EXISTS saved_filters (
      id         SERIAL PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
      name       TEXT NOT NULL,
      query      TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (user_id, name)
    )`;
  await sql`ALTER TABLE saved_filters ENABLE ROW LEVEL SECURITY`;

  // Serveur MCP : un jeton personnel par compte autorisé (seule son empreinte est stockée) et journal des appels
  await sql`
    CREATE TABLE IF NOT EXISTS mcp_tokens (
      id           SERIAL PRIMARY KEY,
      user_id      INTEGER NOT NULL UNIQUE REFERENCES app_users(id) ON DELETE CASCADE,
      token_hash   TEXT NOT NULL UNIQUE,
      created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_used_at TIMESTAMPTZ
    )`;
  await sql`ALTER TABLE mcp_tokens ENABLE ROW LEVEL SECURITY`;
  await sql`
    CREATE TABLE IF NOT EXISTS mcp_log (
      id        BIGSERIAL PRIMARY KEY,
      user_id   INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
      called_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      tool      TEXT NOT NULL,
      summary   TEXT,
      row_count INTEGER NOT NULL DEFAULT 0,
      ok        BOOLEAN NOT NULL DEFAULT TRUE
    )`;
  // Le groupe autorise ses simples utilisateurs à créer leur propre URL MCP
  await sql`ALTER TABLE groups ADD COLUMN IF NOT EXISTS mcp_for_users BOOLEAN NOT NULL DEFAULT FALSE`;
  await sql`CREATE INDEX IF NOT EXISTS mcp_log_user_idx ON mcp_log (user_id, called_at DESC)`;
  await sql`ALTER TABLE mcp_log ENABLE ROW LEVEL SECURITY`;

  // Listes de contacts : sélections faites à la main, partageables avec le groupe de leur créateur
  await sql`
    CREATE TABLE IF NOT EXISTS contact_lists (
      id         SERIAL PRIMARY KEY,
      name       TEXT NOT NULL,
      owner_id   INTEGER REFERENCES app_users(id) ON DELETE SET NULL,
      group_id   INTEGER REFERENCES groups(id) ON DELETE CASCADE,
      shared     BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  await sql`CREATE INDEX IF NOT EXISTS contact_lists_owner_idx ON contact_lists (owner_id)`;
  await sql`CREATE INDEX IF NOT EXISTS contact_lists_group_idx ON contact_lists (group_id) WHERE shared`;
  await sql`ALTER TABLE contact_lists ENABLE ROW LEVEL SECURITY`;
  await sql`
    CREATE TABLE IF NOT EXISTS contact_list_items (
      list_id   INTEGER NOT NULL REFERENCES contact_lists(id) ON DELETE CASCADE,
      person_id BIGINT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
      added_by  INTEGER REFERENCES app_users(id) ON DELETE SET NULL,
      added_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (list_id, person_id)
    )`;
  await sql`CREATE INDEX IF NOT EXISTS contact_list_items_person_idx ON contact_list_items (person_id)`;
  await sql`ALTER TABLE contact_list_items ENABLE ROW LEVEL SECURITY`;
  // Dossiers de listes (un niveau), partageables avec le groupe : un dossier partagé rend visibles toutes ses listes
  await sql`
    CREATE TABLE IF NOT EXISTS list_folders (
      id         SERIAL PRIMARY KEY,
      name       TEXT NOT NULL,
      owner_id   INTEGER REFERENCES app_users(id) ON DELETE SET NULL,
      group_id   INTEGER REFERENCES groups(id) ON DELETE CASCADE,
      shared     BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  await sql`ALTER TABLE list_folders ENABLE ROW LEVEL SECURITY`;
  await sql`ALTER TABLE contact_lists ADD COLUMN IF NOT EXISTS folder_id INTEGER REFERENCES list_folders(id) ON DELETE SET NULL`;
  // Liste « à jour automatiquement » : filtres de recherche rejoués à chaque ouverture (NULL : liste figée, contacts dans contact_list_items)
  await sql`ALTER TABLE contact_lists ADD COLUMN IF NOT EXISTS query TEXT`;
  // Listes et dossiers partagés par un collègue que l'utilisateur a masqués de sa colonne (pour lui seul)
  await sql`
    CREATE TABLE IF NOT EXISTS list_hidden (
      user_id INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
      list_id INTEGER NOT NULL REFERENCES contact_lists(id) ON DELETE CASCADE,
      PRIMARY KEY (user_id, list_id)
    )`;
  await sql`ALTER TABLE list_hidden ENABLE ROW LEVEL SECURITY`;
  await sql`
    CREATE TABLE IF NOT EXISTS folder_hidden (
      user_id   INTEGER NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
      folder_id INTEGER NOT NULL REFERENCES list_folders(id) ON DELETE CASCADE,
      PRIMARY KEY (user_id, folder_id)
    )`;
  await sql`ALTER TABLE folder_hidden ENABLE ROW LEVEL SECURITY`;

  // Rôles : super_admin / admin / user
  const constraints = await sql<{ conname: string; def: string }[]>`
    SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
    WHERE conrelid = 'app_users'::regclass AND contype = 'c'`;
  const roleCheck = constraints.find((c) => c.def.includes("role"));
  if (!roleCheck?.def.includes("super_admin")) {
    if (roleCheck) await sql`ALTER TABLE app_users DROP CONSTRAINT ${sql(roleCheck.conname)}`;
    await sql`ALTER TABLE app_users ADD CONSTRAINT app_users_role_check CHECK (role IN ('super_admin', 'admin', 'user'))`;
  }
  // Les anciens administrateurs (sans groupe) deviennent super admins
  await sql`UPDATE app_users SET role = 'super_admin' WHERE role = 'admin' AND group_id IS NULL`;
}
