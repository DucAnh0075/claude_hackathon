// STUB – Signaturen sind eingefroren. Implementierung: Agent "Job-Speicher".
import type { CreateJobRequest, Job, JobRecord, ResultSource, ResultType } from "./types";

/** Legt jobs/{id}/job.json an (id = kurze zufaellige ID). */
export async function createJob(input: CreateJobRequest): Promise<JobRecord> {
  throw new Error("not implemented");
}

/** Liest den Job samt abgeleitetem Status. null, wenn es ihn nicht gibt. */
export async function getJob(id: string): Promise<Job | null> {
  throw new Error("not implemented");
}

/** Schreibt jobs/{id}/result-{source}.json. Idempotent: existiert es schon, passiert nichts. */
export async function addResult(
  id: string,
  result: { source: ResultSource; type: ResultType; url: string },
): Promise<void> {
  throw new Error("not implemented");
}

/** Schreibt jobs/{id}/failure-{source}.json. Idempotent. */
export async function addFailure(id: string, failure: { source: ResultSource; error: string }): Promise<void> {
  throw new Error("not implemented");
}

/** Alle Jobs, fuer die `source` weder Ergebnis noch Fehler geliefert hat (aelteste zuerst). */
export async function listPendingJobs(source: ResultSource): Promise<Job[]> {
  throw new Error("not implemented");
}

/** Freie Zusatzdaten pro Job, z. B. die Request-ID eines Providers (jobs/{id}/meta-{key}.json). */
export async function putJobMeta(id: string, key: string, value: unknown): Promise<void> {
  throw new Error("not implemented");
}

export async function getJobMeta<T = unknown>(id: string, key: string): Promise<T | null> {
  throw new Error("not implemented");
}
