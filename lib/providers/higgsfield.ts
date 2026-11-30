// STUB – Signaturen sind eingefroren. Implementierung: Agent "Higgsfield-Adapter".
import type { Job, JobRecord } from "../types";

export type HiggsfieldMode = "mock" | "callback" | "api";

/** Liest HIGGSFIELD_MODE, Standard "mock". */
export function getHiggsfieldMode(): HiggsfieldMode {
  throw new Error("not implemented");
}

/** Wird von POST /api/jobs direkt nach createJob aufgerufen. Darf nicht lange blockieren. */
export async function startHiggsfield(job: JobRecord): Promise<void> {
  throw new Error("not implemented");
}

/**
 * Wird von GET /api/jobs/:id aufgerufen, solange es kein Higgsfield-Ergebnis gibt.
 * Schreibt bei Fertigstellung selbst per addResult/addFailure. Darf nie werfen.
 */
export async function pollHiggsfield(job: Job): Promise<void> {
  throw new Error("not implemented");
}
