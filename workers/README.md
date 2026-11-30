# Higgsfield-Worker

Der Worker läuft auf dem Laptop des Higgsfield-Teams (Higgsfield-Zugang per MCP/CLI mit Login geht nicht aus einer Vercel-Function). Er fragt das Backend regelmäßig nach offenen Jobs, ruft `generate(job)` auf und schickt das Ergebnis zurück. Nur Node 18+, keine Abhängigkeiten.

## Starten

```bash
# 1. Zuerst mit --mock testen (feste Beispiel-Panorama-URL nach 2 s, kein Higgsfield nötig)
node workers/higgsfield-worker.mjs --mock

# gegen das deployte Backend
BASE_URL=https://<projekt>.vercel.app WORKER_SECRET=<secret> node workers/higgsfield-worker.mjs --mock

# 2. Echt (nach Implementierung von generate.mjs)
BASE_URL=https://<projekt>.vercel.app WORKER_SECRET=<secret> node workers/higgsfield-worker.mjs
```

Env: `BASE_URL` (Default `http://localhost:3000`), `WORKER_SECRET` (Default `dev-secret`), `POLL_MS` (Default `3000`).
Flags: `--once` (aktuelle offene Jobs abarbeiten, dann beenden), `--mock`. Ctrl+C beendet sauber.
Ist das Backend nicht erreichbar, wird das geloggt und beim nächsten Intervall erneut versucht.

## Vertrag von `generate(job)` in `workers/generate.mjs`

```js
export async function generate(job) // job: Job aus CONTRACT.md (id, title, photoUrls, createdAt, ...)
// return { type: "panorama" | "video" | "glb", url: "<öffentliche https-URL>" }
// Fehler: Exception werfen -> Worker meldet { source, error } ans Backend.
```

Aktuell ein Platzhalter, der einen Fehler wirft. Das Higgsfield-Team füllt ihn aus (`job.photoUrls` nehmen, generieren, warten, öffentliche Ergebnis-URL zurückgeben).

## HTTP-Aufrufe als curl

```bash
curl -H "x-worker-secret: $WORKER_SECRET" "$BASE/api/jobs?pending=higgsfield"

curl -X POST "$BASE/api/jobs/<id>/result" \
  -H "content-type: application/json" -H "x-worker-secret: $WORKER_SECRET" \
  -d '{"source":"higgsfield","type":"panorama","url":"https://example.com/pano.jpg"}'

# Fehler melden
curl -X POST "$BASE/api/jobs/<id>/result" \
  -H "content-type: application/json" -H "x-worker-secret: $WORKER_SECRET" \
  -d '{"source":"higgsfield","error":"Text"}'
```
