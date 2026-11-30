export const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "content-type,x-worker-secret",
};

/** JSON-Antwort mit CORS-Headern. */
export function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: corsHeaders });
}

/** Antwort fuer OPTIONS-Preflight. */
export function preflight(): Response {
  return new Response(null, { status: 204, headers: corsHeaders });
}

/** Prueft den Header x-worker-secret. Ohne WORKER_SECRET gilt lokal "dev-secret". */
export function isWorkerAuthorized(req: Request): boolean {
  const expected = process.env.WORKER_SECRET || "dev-secret";
  return req.headers.get("x-worker-secret") === expected;
}
