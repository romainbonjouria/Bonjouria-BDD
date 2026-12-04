import { requireUser } from "@/lib/auth";
import { listContactLists } from "@/lib/lists";
import ListsManager from "./lists-manager";

const fmtDate = (d: Date) => d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "short", year: "numeric" });

export default async function ListsPage() {
  const user = await requireUser();
  const lists = await listContactLists(user);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl">Listes de contacts</h1>
        <p className="mt-1 text-sm text-slate-500">
          Rassemblez des contacts choisis à la main (ex. « Prospects salon Toulouse ») : cochez-les dans la recherche puis
          « Ajouter à une liste ». Une liste partagée est visible et modifiable par tout votre groupe.
        </p>
      </div>
      <ListsManager
        canShare={user.group_id !== null}
        lists={lists.map((l) => ({
          id: l.id,
          name: l.name,
          items: l.items,
          shared: l.shared,
          ownerName: l.owner_name,
          mine: l.owner_id === user.id,
          canManage: l.can_manage,
          shareable: l.group_id !== null,
          updated: fmtDate(l.updated_at),
        }))}
      />
    </div>
  );
}
