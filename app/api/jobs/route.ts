import { isWorkerAuthorized, json, preflight } from "@/lib/cors";
import { createJob, listPendingJobs } from "@/lib/jobs";
import { startHiggsfield } from "@/lib/providers/higgsfield";
import { RESULT_SOURCES, type ResultSource } from "@/lib/types";

export const dynamic = "force-dynamic";

const MAX_PHOTOS = 30;
const MAX_TITLE_LENGTH = 200;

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

/** Create a job: { photoUrls: string[], title?: string } -> 201 { jobId }. */
export async function POST(req: Request) {
  try {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return json({ error: "Request body must be JSON" }, 400);
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json({ error: "Request body must be a JSON object" }, 400);
    }
    const { photoUrls, title } = body as { photoUrls?: unknown; title?: unknown };

    if (!Array.isArray(photoUrls) || photoUrls.length === 0) {
      return json({ error: "photoUrls must be a non-empty array of URLs" }, 400);
    }
    if (photoUrls.length > MAX_PHOTOS) {
      return json({ error: `photoUrls may contain at most ${MAX_PHOTOS} URLs` }, 400);
    }
    if (!photoUrls.every(isHttpUrl)) {
      return json({ error: "Every entry in photoUrls must be an http(s) URL" }, 400);
    }

    let cleanTitle: string | undefined;
    if (title !== undefined && title !== null) {
      if (typeof title !== "string") {
        return json({ error: "title must be a string" }, 400);
      }
      if (title.length > MAX_TITLE_LENGTH) {
        return json({ error: `title may be at most ${MAX_TITLE_LENGTH} characters` }, 400);
      }
      cleanTitle = title.trim() || undefined;
    }

    const job = await createJob({ photoUrls, title: cleanTitle });

    try {
      await startHiggsfield(job);
    } catch (err) {
      console.error(`[POST /api/jobs] startHiggsfield failed for job ${job.id}:`, err);
    }

    return json({ jobId: job.id }, 201);
  } catch (err) {
    console.error("[POST /api/jobs]", err);
    return json({ error: errorMessage(err) }, 500);
  }
}

/** Worker: GET /api/jobs?pending=higgsfield|blender -> { jobs }. */
export async function GET(req: Request) {
  try {
    if (!isWorkerAuthorized(req)) {
      return json({ error: "Unauthorized" }, 401);
    }
    const pending = new URL(req.url).searchParams.get("pending");
    if (!pending || !RESULT_SOURCES.includes(pending as ResultSource)) {
      return json({ error: `Query parameter pending must be one of: ${RESULT_SOURCES.join(", ")}` }, 400);
    }
    const jobs = await listPendingJobs(pending as ResultSource);
    return json({ jobs });
  } catch (err) {
    console.error("[GET /api/jobs]", err);
    return json({ error: errorMessage(err) }, 500);
  }
}
