# API-Vertrag (eingefroren)

Basis-URL: `https://<projekt>.vercel.app` (lokal `http://localhost:3000`). CORS ist für alle Routen offen.
Typen: siehe `lib/types.ts`.

## Ablauf

1. Frontend lädt Fotos hoch (`POST /api/upload`, Vercel-Blob-Client-Upload) und bekommt öffentliche URLs.
2. Frontend legt einen Job an (`POST /api/jobs`) und pollt `GET /api/jobs/:id` alle 2–3 Sekunden.
3. Ein Worker (Higgsfield, Blender) holt offene Jobs ab und liefert das Ergebnis per `POST /api/jobs/:id/result`.
4. Sobald `status` = `done` ist, zeigt das Frontend `results[]` je nach `type` an.

## Endpoints

### `POST /api/upload`
Token-Endpoint für `upload()` aus `@vercel/blob/client` (`handleUploadUrl: "/api/upload"`). Erlaubt sind Bilder.
Ohne Blob-Token (lokal) antwortet er mit 501; dann einfach fertige Bild-URLs an `POST /api/jobs` geben.

### `POST /api/jobs`
```json
{ "photoUrls": ["https://.../kueche.jpg"], "title": "2-Zimmer Mitte" }
```
Antwort `201`: `{ "jobId": "ab12cd34" }`. Fehler `400` bei leerer oder ungültiger `photoUrls`.

### `GET /api/jobs/:id`
```json
{
  "id": "ab12cd34",
  "title": "2-Zimmer Mitte",
  "photoUrls": ["https://.../kueche.jpg"],
  "createdAt": "2026-11-30T19:00:00.000Z",
  "status": "processing",
  "results": [
    { "source": "higgsfield", "type": "panorama", "url": "https://...", "createdAt": "..." }
  ],
  "error": "nur bei status=failed"
}
```
`status`: `queued` | `processing` | `done` | `failed`. `done`, sobald mindestens ein Ergebnis da ist.
`type`: `panorama` (equirektangulares 360°-Bild) | `video` (mp4) | `glb` (3D-Modell).
`404`, wenn es den Job nicht gibt.

### `GET /api/jobs?pending=higgsfield|blender`  (Worker)
Header `x-worker-secret: <WORKER_SECRET>`. Antwort: `{ "jobs": [Job, ...] }`, alle Jobs, für die diese Quelle noch nichts geliefert hat.

### `POST /api/jobs/:id/result`  (Worker)
Header `x-worker-secret: <WORKER_SECRET>`.
Erfolg: `{ "source": "higgsfield", "type": "panorama", "url": "https://..." }`
Fehler: `{ "source": "higgsfield", "error": "Text" }`
Antwort `200`: `{ "ok": true }`. `401` bei falschem Secret, `404` bei unbekanntem Job, `400` bei ungültigem Body.
Die `url` muss öffentlich abrufbar sein.

## Beispiel (Worker)
```bash
curl -H "x-worker-secret: $WORKER_SECRET" "$BASE/api/jobs?pending=higgsfield"
curl -X POST "$BASE/api/jobs/ab12cd34/result" \
  -H "content-type: application/json" -H "x-worker-secret: $WORKER_SECRET" \
  -d '{"source":"higgsfield","type":"panorama","url":"https://example.com/pano.jpg"}'
```

## Umgebungsvariablen
Siehe `.env.example`. Lokal ohne `WORKER_SECRET` gilt `dev-secret`; ohne `BLOB_READ_WRITE_TOKEN` läuft ein In-Memory-Speicher.
