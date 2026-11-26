import { env } from "cloudflare:workers";
import { handleRequest } from "../../lib/mango/cloud-api.mjs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) { return handleRequest(request, env); }
export const POST = GET;
export const PUT = GET;
