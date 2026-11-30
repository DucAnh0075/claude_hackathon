// Job-Speicher. Signaturen sind eingefroren (siehe CONTRACT.md / lib/types.ts).
// Zwei Backends hinter einem kleinen internen Interface:
//  - Vercel Blob, wenn BLOB_READ_WRITE_TOKEN gesetzt ist
//  - sonst ein In-Memory-Map auf globalThis (ueberlebt Next-Dev-Hot-Reloads)
// Alle Dateien werden genau einmal geschrieben und nie ueberschrieben, damit
// CDN-Caching von Blobs keine veralteten Daten liefern kann.
import { BlobNotFoundError, head, list, put } from "@vercel/blob";
import { RESULT_SOURCES, RESULT_TYPES } from "./types";
import type {
  CreateJobRequest,
  Job,
  JobFailure,
  JobRecord,
  JobResult,
  ResultSource,
  ResultType,
} from "./types";

const ID_RE = /^[a-z0-9]{6,32}$/;
const META_KEY_RE = /^[A-Za-z0-9_-]{1,64}$/;
const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const ID_LENGTH = 8;
const MAX_PENDING = 20;

// ---------------------------------------------------------------------------
// Storage-Interface
// ---------------------------------------------------------------------------

interface StoreEntry {
  path: string;
  uploadedAt: number; // ms
  url?: string; // nur Blob-Backend
}

interface Store {
  /** Alle Eintraege unter `prefix` (alle Seiten). */
  list(prefix: string): Promise<StoreEntry[]>;
  /** Liest einen gelisteten Eintrag. null, wenn er (noch) nicht lesbar ist. */
  read(entry: StoreEntry): Promise<unknown | null>;
  /** Liest einen Pfad direkt. null, wenn es ihn nicht gibt. */
  get(path: string): Promise<unknown | null>;
  exists(path: string): Promise<boolean>;
  /** Schreibt nur, wenn der Pfad noch nicht existiert. false = existierte schon. */
  create(path: string, value: unknown): Promise<boolean>;
}

// --- In-Memory -------------------------------------------------------------

interface MemFile {
  json: string;
  uploadedAt: number;
}

const memGlobal = globalThis as unknown as { __jobsMemStore?: Map<string, MemFile> };

function memMap(): Map<string, MemFile> {
  if (!memGlobal.__jobsMemStore) memGlobal.__jobsMemStore = new Map();
  return memGlobal.__jobsMemStore;
}

const memoryStore: Store = {
  async list(prefix) {
    const out: StoreEntry[] = [];
    for (const [path, file] of memMap()) {
      if (path.startsWith(prefix)) out.push({ path, uploadedAt: file.uploadedAt });
    }
    return out.sort((a, b) => a.path.localeCompare(b.path));
  },
  async read(entry) {
    return memoryStore.get(entry.path);
  },
  async get(path) {
    const file = memMap().get(path);
    return file ? (JSON.parse(file.json) as unknown) : null;
  },
  async exists(path) {
    return memMap().has(path);
  },
  async create(path, value) {
    const map = memMap();
    // Synchroner Check-and-Set: kein await dazwischen, daher race-frei.
    if (map.has(path)) return false;
    map.set(path, { json: JSON.stringify(value ?? null), uploadedAt: Date.now() });
    return true;
  },
};

// --- Vercel Blob -----------------------------------------------------------

async function fetchJson(url: string): Promise<unknown | null> {
  const res = await fetch(url, { cache: "no-store" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`blob fetch failed (${res.status})`);
  try {
    return (await res.json()) as unknown;
  } catch {
    return null;
  }
}

async function blobHead(path: string) {
  try {
    return await head(path);
  } catch (err) {
    if (err instanceof BlobNotFoundError) return null;
    throw err;
  }
}

const blobStore: Store = {
  async list(prefix) {
    const out: StoreEntry[] = [];
    let cursor: string | undefined;
    do {
      const page = await list({ prefix, cursor, limit: 1000 });
      for (const b of page.blobs) {
        out.push({ path: b.pathname, uploadedAt: new Date(b.uploadedAt).getTime(), url: b.url });
      }
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    return out;
  },
  async read(entry) {
    if (entry.url) return fetchJson(entry.url);
    return blobStore.get(entry.path);
  },
  async get(path) {
    const meta = await blobHead(path);
    return meta ? fetchJson(meta.url) : null;
  },
  async exists(path) {
    return (await blobHead(path)) !== null;
  },
  async create(path, value) {
    try {
      await put(path, JSON.stringify(value ?? null), {
        access: "public",
        addRandomSuffix: false,
        allowOverwrite: false,
        contentType: "application/json",
      });
      return true;
    } catch (err) {
      // Existiert der Blob schon (z. B. paralleler Request), ist das kein Fehler.
      // "already exists" hat in @vercel/blob keine eigene Fehlerklasse (kommt als
      // generischer BlobError), daher per head() pruefen.
      if (await blobHead(path).catch(() => null)) return false;
      throw err;
    }
  },
};

function store(): Store {
  return process.env.BLOB_READ_WRITE_TOKEN ? blobStore : memoryStore;
}

// ---------------------------------------------------------------------------
// Pfade & Hilfen
// ---------------------------------------------------------------------------

const jobDir = (id: string) => `jobs/${id}/`;
const jobPath = (id: string) => `${jobDir(id)}job.json`;
const resultPath = (id: string, source: ResultSource) => `${jobDir(id)}result-${source}.json`;
const failurePath = (id: string, source: ResultSource) => `${jobDir(id)}failure-${source}.json`;
const metaPath = (id: string, key: string) => `${jobDir(id)}meta-${key}.json`;

function isValidId(id: unknown): id is string {
  return typeof id === "string" && ID_RE.test(id);
}

function isSource(v: unknown): v is ResultSource {
  return typeof v === "string" && (RESULT_SOURCES as string[]).includes(v);
}

function isType(v: unknown): v is ResultType {
  return typeof v === "string" && (RESULT_TYPES as string[]).includes(v);
}

function newId(): string {
  const bytes = new Uint8Array(ID_LENGTH * 2);
  let id = "";
  while (id.length < ID_LENGTH) {
    crypto.getRandomValues(bytes);
    for (const b of bytes) {
      // 252 = 7 * 36 -> keine Modulo-Verzerrung
      if (b < 252 && id.length < ID_LENGTH) id += ID_ALPHABET[b % 36];
    }
  }
  return id;
}

/** Zerlegt jobs/{id}/{datei}.json */
function parsePath(path: string): { id: string; file: string } | null {
  const m = /^jobs\/([a-z0-9]+)\/([^/]+)\.json$/.exec(path);
  return m ? { id: m[1], file: m[2] } : null;
}

function byCreatedAt<T extends { createdAt: string }>(a: T, b: T): number {
  return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0;
}

/** Baut einen Job aus den gelisteten Eintraegen eines Job-Ordners. */
async function loadJob(s: Store, id: string, entries: StoreEntry[]): Promise<Job | null> {
  const jobEntry = entries.find((e) => e.path === jobPath(id));
  if (!jobEntry) return null;

  const resultEntries: StoreEntry[] = [];
  const failureEntries: StoreEntry[] = [];
  for (const e of entries) {
    const p = parsePath(e.path);
    if (!p || p.id !== id) continue;
    if (p.file.startsWith("result-")) resultEntries.push(e);
    else if (p.file.startsWith("failure-")) failureEntries.push(e);
  }

  const [record, results, failures] = await Promise.all([
    s.read(jobEntry) as Promise<JobRecord | null>,
    Promise.all(resultEntries.map((e) => s.read(e) as Promise<JobResult | null>)),
    Promise.all(failureEntries.map((e) => s.read(e) as Promise<JobFailure | null>)),
  ]);
  if (!record) return null;

  const okResults = results
    .filter((r): r is JobResult => !!r && isSource(r.source) && typeof r.url === "string")
    .sort(byCreatedAt);
  const okFailures = failures
    .filter((f): f is JobFailure => !!f && isSource(f.source) && typeof f.error === "string")
    .sort(byCreatedAt);

  const job: Job = {
    id: record.id,
    ...(record.title !== undefined ? { title: record.title } : {}),
    photoUrls: record.photoUrls,
    createdAt: record.createdAt,
    status: "processing",
    results: okResults,
  };

  if (okResults.length > 0) {
    job.status = "done";
  } else if (okFailures.some((f) => f.source === "higgsfield")) {
    job.status = "failed";
    job.error = okFailures.map((f) => f.error).join("; ");
  }
  return job;
}

async function assertJobExists(s: Store, id: string): Promise<void> {
  if (!isValidId(id) || !(await s.exists(jobPath(id)))) throw new Error("job not found");
}

// ---------------------------------------------------------------------------
// Oeffentliche API (Signaturen eingefroren)
// ---------------------------------------------------------------------------

/** Legt jobs/{id}/job.json an (id = kurze zufaellige ID). */
export async function createJob(input: CreateJobRequest): Promise<JobRecord> {
  const s = store();
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const photoUrls = Array.isArray(input.photoUrls) ? input.photoUrls.map(String) : [];

  for (let attempt = 0; attempt < 5; attempt++) {
    const record: JobRecord = {
      id: newId(),
      ...(title ? { title } : {}),
      photoUrls,
      createdAt: new Date().toISOString(),
    };
    if (await s.create(jobPath(record.id), record)) return record;
  }
  throw new Error("could not allocate job id");
}

/** Liest den Job samt abgeleitetem Status. null, wenn es ihn nicht gibt. */
export async function getJob(id: string): Promise<Job | null> {
  if (!isValidId(id)) return null;
  const s = store();
  const entries = await s.list(jobDir(id));
  return loadJob(s, id, entries);
}

/** Schreibt jobs/{id}/result-{source}.json. Idempotent: existiert es schon, passiert nichts. */
export async function addResult(
  id: string,
  result: { source: ResultSource; type: ResultType; url: string },
): Promise<void> {
  const s = store();
  await assertJobExists(s, id);
  if (!isSource(result.source) || !isType(result.type) || typeof result.url !== "string" || !result.url) {
    throw new Error("invalid result");
  }
  const record: JobResult = {
    source: result.source,
    type: result.type,
    url: result.url,
    createdAt: new Date().toISOString(),
  };
  await s.create(resultPath(id, result.source), record);
}

/** Schreibt jobs/{id}/failure-{source}.json. Idempotent. */
export async function addFailure(id: string, failure: { source: ResultSource; error: string }): Promise<void> {
  const s = store();
  await assertJobExists(s, id);
  if (!isSource(failure.source)) throw new Error("invalid failure");
  const record: JobFailure = {
    source: failure.source,
    error: String(failure.error ?? "unknown error"),
    createdAt: new Date().toISOString(),
  };
  await s.create(failurePath(id, failure.source), record);
}

/** Alle Jobs, fuer die `source` weder Ergebnis noch Fehler geliefert hat (aelteste zuerst). */
export async function listPendingJobs(source: ResultSource): Promise<Job[]> {
  if (!isSource(source)) return [];
  const s = store();
  const all = await s.list("jobs/");

  const groups = new Map<string, StoreEntry[]>();
  for (const e of all) {
    const p = parsePath(e.path);
    if (!p || !ID_RE.test(p.id)) continue;
    let g = groups.get(p.id);
    if (!g) {
      g = [];
      groups.set(p.id, g);
    }
    g.push(e);
  }

  const candidates: { id: string; entries: StoreEntry[]; uploadedAt: number }[] = [];
  for (const [id, entries] of groups) {
    const files = new Set(entries.map((e) => e.path));
    const jobEntry = entries.find((e) => e.path === jobPath(id));
    if (!jobEntry) continue;
    if (files.has(resultPath(id, source)) || files.has(failurePath(id, source))) continue;
    candidates.push({ id, entries, uploadedAt: jobEntry.uploadedAt });
  }

  // Vorsortierung nach Upload-Zeit, damit nur die aeltesten MAX_PENDING geladen werden.
  candidates.sort((a, b) => a.uploadedAt - b.uploadedAt || a.id.localeCompare(b.id));
  const jobs = await Promise.all(
    candidates.slice(0, MAX_PENDING).map((c) => loadJob(s, c.id, c.entries).catch(() => null)),
  );
  return jobs.filter((j): j is Job => j !== null).sort(byCreatedAt);
}

/** Freie Zusatzdaten pro Job, z. B. die Request-ID eines Providers (jobs/{id}/meta-{key}.json). */
export async function putJobMeta(id: string, key: string, value: unknown): Promise<void> {
  if (!isValidId(id)) throw new Error("job not found");
  if (typeof key !== "string" || !META_KEY_RE.test(key)) throw new Error("invalid meta key");
  await store().create(metaPath(id, key), value);
}

export async function getJobMeta<T = unknown>(id: string, key: string): Promise<T | null> {
  if (!isValidId(id) || typeof key !== "string" || !META_KEY_RE.test(key)) return null;
  return (await store().get(metaPath(id, key))) as T | null;
}
