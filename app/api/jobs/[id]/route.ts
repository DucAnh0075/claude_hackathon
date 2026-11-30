import { json, preflight } from "@/lib/cors";
import { getJob } from "@/lib/jobs";
import { pollHiggsfield } from "@/lib/providers/higgsfield";

export const dynamic = "force-dynamic";

// Job IDs are short random IDs; reject anything else before it reaches blob pathnames.
const JOB_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function OPTIONS() {
  return preflight();
}

/** Frontend polling endpoint: returns the job with derived status. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!JOB_ID_PATTERN.test(id)) {
      return json({ error: "Job not found" }, 404);
    }

    let job = await getJob(id);
    if (!job) {
      return json({ error: "Job not found" }, 404);
    }

    const hasHiggsfieldResult = job.results.some((r) => r.source === "higgsfield");
    if (!hasHiggsfieldResult && job.status !== "failed") {
      try {
        await pollHiggsfield(job);
      } catch (err) {
        console.error(`[GET /api/jobs/${id}] pollHiggsfield failed:`, err);
      }
      job = (await getJob(id)) ?? job;
    }

    return json(job);
  } catch (err) {
    console.error("[GET /api/jobs/:id]", err);
    return json({ error: errorMessage(err) }, 500);
  }
}
