import { isWorkerAuthorized, json, preflight } from "@/lib/cors";
import { addFailure, addResult } from "@/lib/jobs";
import { RESULT_SOURCES, RESULT_TYPES, type ResultSource, type ResultType } from "@/lib/types";

export const dynamic = "force-dynamic";

// Job IDs are short random IDs; reject anything else before it reaches blob pathnames.
const JOB_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

export function OPTIONS() {
  return preflight();
}

/**
 * Worker delivers a result: { source, type, url } or { source, error }.
 * 200 { ok: true }, 401 bad secret, 404 unknown job, 400 invalid body.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!isWorkerAuthorized(req)) {
      return json({ error: "Unauthorized" }, 401);
    }

    const { id } = await params;
    if (!JOB_ID_PATTERN.test(id)) {
      return json({ error: "Job not found" }, 404);
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return json({ error: "Request body must be JSON" }, 400);
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json({ error: "Request body must be a JSON object" }, 400);
    }
    const { source, type, url, error } = body as Record<string, unknown>;

    if (typeof source !== "string" || !RESULT_SOURCES.includes(source as ResultSource)) {
      return json({ error: `source must be one of: ${RESULT_SOURCES.join(", ")}` }, 400);
    }

    try {
      if (typeof error === "string" && error.trim() !== "") {
        await addFailure(id, { source: source as ResultSource, error });
      } else if (typeof type === "string" && RESULT_TYPES.includes(type as ResultType) && isHttpUrl(url)) {
        await addResult(id, { source: source as ResultSource, type: type as ResultType, url });
      } else {
        return json(
          {
            error: `Body must contain either a non-empty error, or type (one of: ${RESULT_TYPES.join(", ")}) and an http(s) url`,
          },
          400,
        );
      }
    } catch (err) {
      if (err instanceof Error && err.message === "job not found") {
        return json({ error: "Job not found" }, 404);
      }
      throw err;
    }

    return json({ ok: true });
  } catch (err) {
    console.error("[POST /api/jobs/:id/result]", err);
    return json({ error: errorMessage(err) }, 500);
  }
}
