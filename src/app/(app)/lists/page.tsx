import { redirect } from "next/navigation";

// Les listes se gèrent désormais dans la colonne de gauche de la recherche.
export default function ListsPage() {
  redirect("/search");
}
