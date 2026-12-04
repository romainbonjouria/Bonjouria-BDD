import { handleMcpRequest } from "@/lib/mcp";

// Serveur MCP, jeton dans l'URL : https://…/api/mcp/<jeton> (à coller tel quel dans l'assistant IA)
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Ctx = { params: Promise<{ token: string }> };

export const POST = async (req: Request, { params }: Ctx) => handleMcpRequest(req, (await params).token);
export const GET = async (req: Request, { params }: Ctx) => handleMcpRequest(req, (await params).token);
export const OPTIONS = async (req: Request, { params }: Ctx) => handleMcpRequest(req, (await params).token);
