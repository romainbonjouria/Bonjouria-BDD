import { redirect } from "next/navigation";

// Ancienne adresse de la page MCP (déplacée hors de /admin pour être accessible aux utilisateurs autorisés)
export default function OldMcpPage() {
  redirect("/mcp");
}
