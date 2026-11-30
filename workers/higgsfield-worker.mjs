#!/usr/bin/env node
// Higgsfield-Worker: holt offene Jobs vom Backend, generiert, postet das Ergebnis.
import { generate } from "./generate.mjs";

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };

const BASE_URL = (opt("--base-url") || process.env.BASE_URL || "http://localhost:3000").replace(/\/+$/, "");
const SECRET = opt("--secret") || process.env.WORKER_SECRET || "dev-secret";
const POLL_MS = Number(opt("--poll-ms") || process.env.POLL_MS || 3000);
const ONCE = flag("--once");
const MOCK = flag("--mock");
const MOCK_URL = "https://threejs.org/examples/textures/2294472375_24a3b8ef46_o.jpg";

const inProgress = new Set();
let stopping = false;
const log = (...m) => console.log(new Date().toISOString(), ...m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(job) {
  if (MOCK) { await sleep(2000); return { type: "panorama", url: MOCK_URL }; }
  return generate(job);
}

async function post(id, body) {
  const res = await fetch(`${BASE_URL}/api/jobs/${id}/result`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-worker-secret": SECRET },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`POST result HTTP ${res.status}`);
}

async function tick() {
  let jobs;
  try {
    const res = await fetch(`${BASE_URL}/api/jobs?pending=higgsfield`, {
      headers: { "x-worker-secret": SECRET },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    jobs = (await res.json()).jobs || [];
  } catch (e) {
    log(`Backend nicht erreichbar (${BASE_URL}): ${e.cause?.code || e.message}`);
    return;
  }
  const todo = jobs.filter((j) => !inProgress.has(j.id));
  if (todo.length) log(`${todo.length} offene(r) Job(s)`);
  for (const job of todo) {
    if (stopping) break;
    inProgress.add(job.id);
    log(`Job ${job.id}: starte Generierung${MOCK ? " (mock)" : ""}`);
    try {
      const r = await run(job);
      log(`Job ${job.id}: fertig (${r.type}) ${r.url}`);
      await post(job.id, { source: "higgsfield", type: r.type, url: r.url });
      log(`Job ${job.id}: Ergebnis gesendet`);
    } catch (e) {
      log(`Job ${job.id}: Fehler: ${e.message}`);
      try { await post(job.id, { source: "higgsfield", error: String(e.message || e) }); log(`Job ${job.id}: Fehler gemeldet`); }
      catch (e2) { log(`Job ${job.id}: Fehler konnte nicht gemeldet werden: ${e2.message}`); }
    } finally {
      // Nach Abschluss bleibt die ID gesperrt, solange das Backend den Job noch als offen liefert
      // (z.B. bei fehlgeschlagenem POST) -> kein Endlos-Retry. Neustart gibt sie frei.
    }
  }
}

process.on("SIGINT", () => { log("Beende (Ctrl+C)"); stopping = true; setTimeout(() => process.exit(0), 100); });

log(`Worker gestartet: BASE_URL=${BASE_URL} POLL_MS=${POLL_MS}${ONCE ? " --once" : ""}${MOCK ? " --mock" : ""}`);
do {
  await tick();
  if (ONCE || stopping) break;
  await sleep(POLL_MS);
} while (!stopping);
log("Worker beendet");
