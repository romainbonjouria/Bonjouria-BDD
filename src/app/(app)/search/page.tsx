import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { countActive, describeFilters, filtersToQuery, parsePageSize, parseSort, viewParams } from "@/lib/fields";
import { MAX_LIST_ITEMS, getContactList, listContactLists, listFolders } from "@/lib/lists";
import { EXPORT_LIMIT, parseFilters, searchPeople, viewerOf } from "@/lib/people";
import { sql } from "@/lib/db";
import { groupQuota } from "@/lib/quotas";
import { canonicalQuery, listSavedFilters } from "@/lib/saved-filters";
import FilterBuilder from "./filter-builder";
import ListsSidebar from "./lists-sidebar";
import PeopleTable from "./people-table";
import SaveList from "./save-list";
import SavedFilters from "./saved-filters";

const toQuery = filtersToQuery;

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const params = await searchParams;
  const filters = parseFilters(params);
  const page = Math.max(1, Number(params.page) || 1);
  const sort = parseSort(params);
  const pageSize = parsePageSize(params);
  // Tri et taille de page conservés par la pagination, l'export et les nouvelles recherches
  const view = viewParams(sort, pageSize);

  const viewer = viewerOf(user);
  // Le super admin peut restreindre la recherche à la base commune ou à l'espace privé d'une société
  const spaces = viewer.superAdmin
    ? await sql<{ id: number; name: string }[]>`SELECT id, name FROM groups WHERE EXISTS (SELECT 1 FROM people p WHERE p.owner_group_id = groups.id) ORDER BY name`
    : [];
  // Quota mensuel d'exports du groupe (le super admin n'est pas concerné)
  const quota = user.role !== "super_admin" && user.group_id ? await groupQuota(user.group_id) : null;
  const quotaLeft = quota?.maxExportsMonth != null ? Math.max(0, quota.maxExportsMonth - quota.exportedThisMonth) : null;

  const [{ total, rows }, saved, lists, folders, currentList] = await Promise.all([
    searchPeople(filters, page, pageSize, viewer, sort),
    listSavedFilters(user.id),
    listContactLists(user),
    listFolders(user),
    filters.list ? getContactList(user, Number(filters.list)) : Promise.resolve(null),
  ]);
  // Listes et dossiers masqués par l'utilisateur (une liste d'un dossier masqué l'est aussi)
  const hiddenFolders = new Set(folders.filter((f) => f.hidden).map((f) => f.id));
  const isHidden = (l: (typeof lists)[number]) => l.hidden || (l.folder_id !== null && hiddenFolders.has(l.folder_id));
  const currentQuery = toQuery(filters);
  const activeSaved = currentQuery ? (saved.find((s) => canonicalQuery(s.query) === currentQuery) ?? null) : null;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  // Des conditions désactivées (œil fermé) ou incomplètes ne comptent pas comme un filtre
  const hasSearchFilters = Boolean(filters.q || filters.space || countActive(filters.f) > 0);
  const hasFilters = hasSearchFilters || Boolean(filters.list);
  const resetHref = currentList ? `/search?list=${currentList.id}` : "/search";
  // Critères d'une liste à jour automatiquement, en clair
  const listCriteria = currentList?.query ? describeFilters(parseFilters(new URLSearchParams(currentList.query))) : null;

  return (
    <div className="grid gap-5 lg:grid-cols-[17rem_minmax(0,1fr)]">
      <aside className="lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:self-start lg:overflow-y-auto">
        <ListsSidebar
          activeListId={currentList?.id ?? null}
          canShare={user.group_id !== null}
          folders={folders.map((f) => ({ id: f.id, name: f.name, shared: f.shared, canManage: f.can_manage, mine: f.owner_id === user.id, hidden: f.hidden }))}
          lists={lists.map((l) => ({
            id: l.id,
            name: l.name,
            folderId: l.folder_id,
            shared: l.shared,
            dynamic: l.query !== null,
            items: l.items,
            canManage: l.can_manage,
            mine: l.owner_id === user.id,
            ownerName: l.owner_name,
            hidden: l.hidden,
          }))}
        />
      </aside>

      <div className="min-w-0 space-y-5">
        {filters.list && (
          currentList ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-soft bg-indigo-50 px-5 py-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wide text-brand-dark">Liste de contacts</p>
                <p className="truncate text-lg font-bold text-ink">{currentList.name}</p>
              </div>
              <span className="text-sm text-slate-600">
                {currentList.query !== null ? (
                  <>
                    <span className="font-semibold text-brand">⟳ À jour automatiquement</span>
                    {listCriteria && <> · {listCriteria}</>}
                  </>
                ) : (
                  <>Figée · {currentList.items.toLocaleString("fr-FR")} contact{currentList.items > 1 ? "s" : ""}</>
                )}
                {currentList.folder_name && <> · 📁 {currentList.folder_name}</>}
                {" · "}
                {currentList.shared || currentList.folder_shared ? "visible par le groupe" : "privée"}
                {currentList.owner_id !== user.id && currentList.owner_name && ` · créée par ${currentList.owner_name}`}
              </span>
              <div className="ml-auto flex gap-2">
                <Link href="/search" className="btn-secondary btn-sm">Quitter la liste</Link>
              </div>
            </div>
          ) : (
            <p className="alert-error">Cette liste n&apos;existe pas ou ne vous est pas accessible.</p>
          )
        )}

        <form className="card flex flex-wrap items-end gap-3" method="get">
          {filters.list && <input type="hidden" name="list" value={filters.list} />}
          {Object.entries(view).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          <FilterBuilder
            key={JSON.stringify(filters.f ?? null)}
            initial={filters.f}
            baseQuery={toQuery({ q: filters.q, space: filters.space, list: filters.list })}
            emailPresenceOnly={user.hide_emails}
          />
          <SavedFilters
            saved={saved.map((s) => ({ id: s.id, name: s.name, query: s.query }))}
            currentQuery={currentQuery}
            activeId={activeSaved?.id ?? null}
            suggestedName={describeFilters(filters)}
          />
          <div className="min-w-56 flex-1">
            <label className="label" htmlFor="q">Recherche libre (nom, prénom, email, société)</label>
            <input id="q" name="q" defaultValue={filters.q} className="input" placeholder="ex. Dupont" />
          </div>
          {spaces.length > 0 && (
            <div>
              <label className="label" htmlFor="space">Espace de données</label>
              <select id="space" name="space" defaultValue={filters.space ?? ""} className={`input ${filters.space ? "border-brand bg-indigo-50" : ""}`}>
                <option value="">Tout</option>
                <option value="shared">Base commune</option>
                {spaces.map((g) => <option key={g.id} value={g.id}>Privé — {g.name}</option>)}
              </select>
            </div>
          )}
          <div className="flex gap-2">
            <Link href={resetHref} className="btn-secondary">Réinitialiser</Link>
            <button className="btn-primary">Rechercher</button>
          </div>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-600">
            <strong>{total.toLocaleString("fr-FR")}</strong> personne{total > 1 ? "s" : ""} trouvée{total > 1 ? "s" : ""}
            {activeSaved ? <> pour « {activeSaved.name} »</> : currentList ? <> dans la liste</> : hasFilters && " pour ces critères"}
          </p>
          <div className="flex flex-wrap items-center gap-2">
          {total > 0 && hasSearchFilters && (
            <SaveList
              query={toQuery(filters)}
              total={total}
              suggestedName={(activeSaved?.name ?? describeFilters(filters)).slice(0, 80)}
              folders={folders.filter((f) => !f.hidden).map((f) => ({ id: f.id, name: f.name }))}
              canShare={user.group_id !== null}
              maxStatic={MAX_LIST_ITEMS}
            />
          )}
          {total > 0 &&
            (quotaLeft !== null && Math.min(total, EXPORT_LIMIT) > quotaLeft ? (
              <span className="rounded-xl bg-soft/50 px-4 py-2.5 text-sm text-slate-700">
                Export indisponible : {Math.min(total, EXPORT_LIMIT).toLocaleString("fr-FR")} personnes demandées, quota restant ce mois-ci :{" "}
                {quotaLeft.toLocaleString("fr-FR")}. Affinez la recherche.
              </span>
            ) : (
              <a href={`/api/export?${toQuery(filters, sort ? { sort: sort.key, dir: sort.dir } : {})}`} className="btn-primary">
                ⬇ Exporter en CSV{total > EXPORT_LIMIT && ` (${EXPORT_LIMIT.toLocaleString("fr-FR")} max.)`}
                {quotaLeft !== null && <span className="font-normal opacity-80">· {quotaLeft.toLocaleString("fr-FR")} restantes ce mois</span>}
              </a>
            ))}
          </div>
        </div>

        <PeopleTable
          rows={rows}
          total={total}
          isAdmin={user.role === "super_admin"}
          filterQuery={toQuery(filters)}
          hasFilters={hasFilters}
          hideEmails={user.hide_emails}
          offset={(page - 1) * pageSize}
          sort={sort}
          pageSize={pageSize}
          lists={lists.filter((l) => l.query === null && !isHidden(l)).map((l) => ({ id: l.id, name: l.name, items: l.items, shared: l.shared }))}
          currentList={currentList ? { id: currentList.id, name: currentList.name, dynamic: currentList.query !== null } : null}
        />

        {pages > 1 && (
          <nav className="flex items-center justify-center gap-2 text-sm">
            {page > 1 && <Link className="btn-secondary btn-sm" href={`/search?${toQuery(filters, { ...view, page: String(page - 1) })}`}>← Précédent</Link>}
            <span className="text-slate-600">Page {page} / {pages}</span>
            {page < pages && <Link className="btn-secondary btn-sm" href={`/search?${toQuery(filters, { ...view, page: String(page + 1) })}`}>Suivant →</Link>}
          </nav>
        )}
      </div>
    </div>
  );
}
