// EINGEFRORENER VERTRAG – nicht aendern ohne Absprache mit dem Orchestrator.

export type JobStatus = "queued" | "processing" | "done" | "failed";
export type ResultSource = "higgsfield" | "blender";
export type ResultType = "panorama" | "video" | "glb";

/** Einmal geschrieben unter jobs/{id}/job.json */
export interface JobRecord {
  id: string;
  title?: string;
  photoUrls: string[];
  createdAt: string; // ISO
}

/** Einmal geschrieben unter jobs/{id}/result-{source}.json */
export interface JobResult {
  source: ResultSource;
  type: ResultType;
  url: string;
  createdAt: string; // ISO
}

/** Einmal geschrieben unter jobs/{id}/failure-{source}.json */
export interface JobFailure {
  source: ResultSource;
  error: string;
  createdAt: string; // ISO
}

/** Antwort von GET /api/jobs/:id – Status wird aus den Blobs abgeleitet. */
export interface Job extends JobRecord {
  status: JobStatus;
  results: JobResult[];
  error?: string;
}

export interface CreateJobRequest {
  photoUrls: string[];
  title?: string;
}
export interface CreateJobResponse {
  jobId: string;
}

/** Body von POST /api/jobs/:id/result – entweder {type,url} oder {error}. */
export interface PostResultRequest {
  source: ResultSource;
  type?: ResultType;
  url?: string;
  error?: string;
}

export const RESULT_SOURCES: ResultSource[] = ["higgsfield", "blender"];
export const RESULT_TYPES: ResultType[] = ["panorama", "video", "glb"];
