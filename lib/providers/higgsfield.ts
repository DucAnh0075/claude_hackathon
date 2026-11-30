// Higgsfield-Adapter. Signaturen von getHiggsfieldMode/startHiggsfield/pollHiggsfield sind eingefroren.
//
// Modi (env HIGGSFIELD_MODE, Standard "mock", unbekannte Werte -> "mock"):
//   mock     – nach MOCK_DELAY_MS wird ein fertiges 360°-Panorama als Ergebnis eingetragen.
//   callback – nichts tun; ein externer Worker holt GET /api/jobs?pending=higgsfield und postet das Ergebnis.
//   api      – direkte HTTP-Aufrufe an die Higgsfield Cloud API (siehe unten).
//
// Es gibt keinen Hintergrundprozess: aller Fortschritt passiert in startHiggsfield (POST /api/jobs)
// und pollHiggsfield (jedes GET /api/jobs/:id). Beide Funktionen werfen nie.
import { addFailure, addResult, getJobMeta, putJobMeta } from "../jobs";
import type { Job, JobRecord, ResultType } from "../types";
import { RESULT_TYPES } from "../types";

export type HiggsfieldMode = "mock" | "callback" | "api";

const MODES: HiggsfieldMode[] = ["mock", "callback", "api"];

/** Liest HIGGSFIELD_MODE, Standard "mock". */
export function getHiggsfieldMode(): HiggsfieldMode {
  const raw = (process.env.HIGGSFIELD_MODE ?? "").trim().toLowerCase();
  return (MODES as string[]).includes(raw) ? (raw as HiggsfieldMode) : "mock";
}

/** Wird von POST /api/jobs direkt nach createJob aufgerufen. Darf nicht lange blockieren. */
export async function startHiggsfield(job: JobRecord): Promise<void> {
  try {
    if (getHiggsfieldMode() !== "api") return; // mock + callback: nichts zu tun
    await apiSubmit(job);
  } catch (err) {
    // Nie werfen: pollHiggsfield versucht die Einreichung erneut, solange keine Meta existiert.
    console.error("[higgsfield] start failed", job.id, err);
  }
}

/**
 * Wird von GET /api/jobs/:id aufgerufen, solange es kein Higgsfield-Ergebnis gibt.
 * Schreibt bei Fertigstellung selbst per addResult/addFailure. Darf nie werfen.
 */
export async function pollHiggsfield(job: Job): Promise<void> {
  try {
    const mode = getHiggsfieldMode();
    if (mode === "mock") await mockPoll(job);
    else if (mode === "api") await apiPoll(job);
    // callback: nichts zu tun
  } catch (err) {
    console.error("[higgsfield] poll failed", job.id, err);
  }
}

// ---------------------------------------------------------------------------
// mock
// ---------------------------------------------------------------------------

/**
 * Standard-Panorama: equirektangular 4096x2048, Innenraum (ALMA Correlator, Demo-Bild von pannellum.org).
 * Geprueft am 2026-11-30: HTTP 200, image/jpeg, "access-control-allow-origin: *".
 * Alternative (ebenfalls 200 + ACAO *): https://threejs.org/examples/textures/2294472375_24a3b8ef46_o.jpg
 */
export const DEFAULT_MOCK_RESULT_URL = "https://pannellum.org/images/alma.jpg";
const DEFAULT_MOCK_DELAY_MS = 8000;

async function mockPoll(job: Job): Promise<void> {
  const delay = envInt("MOCK_DELAY_MS", DEFAULT_MOCK_DELAY_MS);
  const created = Date.parse(job.createdAt);
  if (Number.isFinite(created) && Date.now() - created < delay) return;
  const url = process.env.MOCK_RESULT_URL?.trim() || DEFAULT_MOCK_RESULT_URL;
  await addResult(job.id, { source: "higgsfield", type: "panorama", url });
}

// ---------------------------------------------------------------------------
// api
// ---------------------------------------------------------------------------
//
// VERIFIZIERT gegen die offizielle Doku (docs.higgsfield.ai, Stand 2026-11-30) und das offizielle
// Python-SDK (github.com/higgsfield-ai/higgsfield-client, http/client.py, auth.py, utils.py):
//   - Base URL https://api.higgsfield.ai
//   - Auth-Header "Authorization: Key <KEY_ID>:<KEY_SECRET>" (Credentials aus console.higgsfield.ai)
//   - Submit: POST {base}/{model-endpoint-id} mit JSON-Body -> { status, request_id, status_url, cancel_url }
//   - Optionaler Header "Idempotency-Key" (1–255 sichtbare ASCII-Zeichen)
//   - Status: GET status_url (bzw. {base}/requests/{id}/status)
//       status: queued | in_progress | completed | failed | nsfw | canceled
//       completed -> Bild: images[].url, Video: video.url; failed -> optional "error"
//   - Default-Modell minimax/hailuo-2.3/standard/image-to-video, Body { prompt, image_url } (Modellseite
//     docs.higgsfield.ai/docs/models/hailuo-2-3/standard-image-to-video.md), Ausgabe video.url.
//   - Fehlercodes: 401/404/422 nicht wiederholen, 423/429/5xx spaeter erneut.
//
// NICHT VERIFIZIERT / Annahmen:
//   - Nicht gegen ein echtes Konto getestet (kein API-Key vorhanden).
//   - Die Doku nennt keine 360°-Panorama- oder Raum-3D-Funktion. "panorama" als Ergebnis-Typ setzt voraus,
//     dass das gewaehlte (Bild-)Modell wirklich ein equirektangulares Bild liefert; das ist nicht belegt.
//   - Andere Modelle haben andere Eingabeschemas; HIGGSFIELD_IMAGE_FIELD / HIGGSFIELD_EXTRA_ARGS muessen
//     dann laut jeweiliger Modellseite gesetzt werden.
//   - CORS-Header der Higgsfield-CDN-URLs sind nicht geprueft (fuer Panorama-Texturen relevant).

const DEFAULT_API_BASE = "https://api.higgsfield.ai";
const DEFAULT_MODEL = "minimax/hailuo-2.3/standard/image-to-video";
const DEFAULT_PROMPT =
  "Slow, smooth cinematic camera pan through this apartment room, revealing the whole space. " +
  "Keep the architecture, furniture and lighting exactly as in the photo. No people.";
const DEFAULT_TIMEOUT_MS = 20 * 60 * 1000; // Abbruch, wenn Higgsfield nach 20 min nicht fertig ist
const SUBMIT_TIMEOUT_MS = 8000;
const STATUS_TIMEOUT_MS = 4000;

const META_KEY = "higgsfield";

interface HiggsfieldMeta {
  requestId: string;
  statusUrl: string;
  model: string;
  submittedAt: string;
  finished?: boolean;
}

interface HiggsfieldResponse {
  status?: string;
  request_id?: string;
  status_url?: string;
  error?: unknown;
  detail?: unknown;
  images?: { url?: string }[];
  video?: { url?: string };
  [key: string]: unknown;
}

/** Fehler, die nicht durch Wiederholen verschwinden (Credentials, Validierung, unbekanntes Modell). */
class PermanentError extends Error {}

function apiBase(): string {
  return (process.env.HIGGSFIELD_API_BASE?.trim() || DEFAULT_API_BASE).replace(/\/+$/, "");
}

function apiModel(): string {
  return (process.env.HIGGSFIELD_MODEL?.trim() || DEFAULT_MODEL).replace(/^\/+|\/+$/g, "");
}

function resultType(): ResultType {
  const raw = process.env.HIGGSFIELD_RESULT_TYPE?.trim().toLowerCase();
  return raw && (RESULT_TYPES as string[]).includes(raw) ? (raw as ResultType) : "video";
}

/** "KEY_ID:SECRET". HIGGSFIELD_API_KEY darf auch schon "id:secret" enthalten; HF_* wie im offiziellen SDK. */
function credentials(): string | null {
  const key = process.env.HIGGSFIELD_API_KEY?.trim();
  const secret = process.env.HIGGSFIELD_API_SECRET?.trim();
  if (key && secret) return `${key}:${secret}`;
  if (key && key.includes(":")) return key;
  const hfKey = process.env.HF_KEY?.trim();
  if (hfKey) return hfKey;
  const hfId = process.env.HF_API_KEY?.trim();
  const hfSecret = process.env.HF_API_SECRET?.trim();
  if (hfId && hfSecret) return `${hfId}:${hfSecret}`;
  return null;
}

function authHeaders(): Record<string, string> {
  const cred = credentials();
  if (!cred) {
    throw new PermanentError(
      "Higgsfield API credentials missing: set HIGGSFIELD_API_KEY and HIGGSFIELD_API_SECRET",
    );
  }
  return { Authorization: `Key ${cred}`, Accept: "application/json" };
}

function buildBody(job: JobRecord): Record<string, unknown> {
  const field = process.env.HIGGSFIELD_IMAGE_FIELD?.trim() || "image_url";
  const body: Record<string, unknown> = {
    prompt: process.env.HIGGSFIELD_PROMPT?.trim() || DEFAULT_PROMPT,
    // Feldname auf "s" (z. B. "image_urls") -> alle Fotos als Array, sonst nur das erste.
    [field]: field.endsWith("s") ? job.photoUrls : job.photoUrls[0],
  };
  const extra = process.env.HIGGSFIELD_EXTRA_ARGS?.trim();
  if (extra) {
    try {
      const parsed: unknown = JSON.parse(extra);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) Object.assign(body, parsed);
    } catch {
      console.warn("[higgsfield] HIGGSFIELD_EXTRA_ARGS is not valid JSON, ignored");
    }
  }
  return body;
}

/** Deterministischer Idempotency-Key, damit start + parallele Polls keine Doppel-Generierung ausloesen. */
async function idempotencyKey(jobId: string, model: string, body: unknown): Promise<string> {
  const data = new TextEncoder().encode(`${jobId}|${model}|${JSON.stringify(body)}`);
  const hash = await crypto.subtle.digest("SHA-256", data);
  const hex = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
  return `job-${jobId}-${hex.slice(0, 32)}`;
}

async function readJson(res: Response): Promise<HiggsfieldResponse> {
  const text = await res.text().catch(() => "");
  try {
    return text ? (JSON.parse(text) as HiggsfieldResponse) : {};
  } catch {
    return { detail: text.slice(0, 300) };
  }
}

function describe(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value).slice(0, 300);
  } catch {
    return String(value);
  }
}

/** Reicht die Generierung ein und speichert request_id/status_url. Wirft bei Fehlern. */
async function apiSubmit(job: JobRecord): Promise<HiggsfieldMeta> {
  const model = apiModel();
  const body = buildBody(job);
  const res = await fetch(`${apiBase()}/${model}`, {
    method: "POST",
    headers: {
      ...authHeaders(),
      "Content-Type": "application/json",
      "Idempotency-Key": await idempotencyKey(job.id, model, body),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(SUBMIT_TIMEOUT_MS),
    cache: "no-store",
  });
  const data = await readJson(res);
  if (!res.ok || !data.request_id) {
    const msg = `Higgsfield submit failed (HTTP ${res.status}): ${describe(data.detail ?? data)}`;
    // 400/401/403/404/422 -> dauerhaft; 423/429/5xx/sonstige -> beim naechsten Poll erneut versuchen.
    if ([400, 401, 403, 404, 422].includes(res.status)) throw new PermanentError(msg);
    throw new Error(msg);
  }
  const meta: HiggsfieldMeta = {
    requestId: data.request_id,
    statusUrl: data.status_url || `${apiBase()}/requests/${encodeURIComponent(data.request_id)}/status`,
    model,
    submittedAt: new Date().toISOString(),
  };
  await putJobMeta(job.id, META_KEY, meta);
  return meta;
}

async function fail(job: Job, error: string, meta?: HiggsfieldMeta | null): Promise<void> {
  await addFailure(job.id, { source: "higgsfield", error });
  if (meta) await putJobMeta(job.id, META_KEY, { ...meta, finished: true }).catch(() => {});
}

async function apiPoll(job: Job): Promise<void> {
  let meta = await getJobMeta<HiggsfieldMeta>(job.id, META_KEY);
  if (meta?.finished) return;

  if (!meta) {
    // startHiggsfield ist gescheitert oder lief nie: jetzt (idempotent) nachholen.
    try {
      await apiSubmit(job);
    } catch (err) {
      if (err instanceof PermanentError) await fail(job, err.message);
      else console.warn("[higgsfield] submit retry later", job.id, describe((err as Error)?.message ?? err));
    }
    return; // Status erst beim naechsten Poll pruefen
  }

  const timeoutMs = envInt("HIGGSFIELD_TIMEOUT_MS", DEFAULT_TIMEOUT_MS);
  const submitted = Date.parse(meta.submittedAt);
  if (Number.isFinite(submitted) && Date.now() - submitted > timeoutMs) {
    await fail(job, `Higgsfield request ${meta.requestId} timed out after ${Math.round(timeoutMs / 1000)}s`, meta);
    return;
  }

  let res: Response;
  try {
    res = await fetch(meta.statusUrl, {
      headers: authHeaders(),
      signal: AbortSignal.timeout(STATUS_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (err) {
    if (err instanceof PermanentError) await fail(job, err.message, meta);
    return; // Netzwerkfehler/Timeout: naechster Poll
  }
  const data = await readJson(res);

  if (!res.ok) {
    if (res.status === 401 || res.status === 404) {
      await fail(job, `Higgsfield status failed (HTTP ${res.status}): ${describe(data.detail ?? data)}`, meta);
    }
    return; // 429/5xx: naechster Poll
  }

  switch (data.status) {
    case "completed": {
      const type = resultType();
      const url = extractUrl(data, type);
      if (!url) {
        await fail(job, `Higgsfield request ${meta.requestId} completed without an output URL`, meta);
        return;
      }
      await addResult(job.id, { source: "higgsfield", type, url });
      await putJobMeta(job.id, META_KEY, { ...meta, finished: true }).catch(() => {});
      return;
    }
    case "failed":
      await fail(job, `Higgsfield generation failed: ${data.error ? describe(data.error) : "unknown error"}`, meta);
      return;
    case "nsfw":
      await fail(job, "Higgsfield rejected the request (content moderation)", meta);
      return;
    case "canceled":
      await fail(job, "Higgsfield request was canceled", meta);
      return;
    default:
      return; // queued | in_progress
  }
}

/** Holt die Ausgabe-URL passend zum gewuenschten Typ, mit generischem Fallback. */
function extractUrl(data: HiggsfieldResponse, type: ResultType): string | null {
  const video = typeof data.video?.url === "string" ? data.video.url : null;
  const image = data.images?.find((i) => typeof i?.url === "string")?.url ?? null;
  if (type === "video" && video) return video;
  if (type === "panorama" && image) return image;
  if (type === "glb") {
    const glb = findUrl(data, (u) => /\.glb(\?|$)/i.test(u));
    if (glb) return glb;
  }
  return video ?? image ?? findUrl(data, () => true);
}

function findUrl(value: unknown, accept: (url: string) => boolean, depth = 0): string | null {
  if (depth > 4 || value == null) return null;
  if (typeof value === "string") return /^https?:\/\//i.test(value) && accept(value) ? value : null;
  if (Array.isArray(value)) {
    for (const v of value) {
      const hit = findUrl(v, accept, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  if (typeof value === "object") {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === "status_url" || k === "cancel_url") continue;
      const hit = findUrl(v, accept, depth + 1);
      if (hit) return hit;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function envInt(name: string, fallback: number): number {
  const n = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}
