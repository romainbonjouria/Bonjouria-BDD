import { handleMcpRequest } from "@/lib/mcp";

// Serveur MCP, jeton dans l'en-tête « Authorization: Bearer <jeton> »
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const POST = (req: Request) => handleMcpRequest(req);
export const GET = (req: Request) => handleMcpRequest(req);
export const OPTIONS = (req: Request) => handleMcpRequest(req);
