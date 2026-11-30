# Blender-Worker

Baut aus den Wohnungsfotos eines Jobs einen einfachen 3D-Raum (GLB) und liefert ihn ans Backend.
Läuft nicht auf Vercel, sondern lokal auf einem Laptop.

## Voraussetzungen
- Blender 4.x, `blender` im PATH
- Nur Python-Standardbibliothek (Blenders eigenes Python), keine Pakete nötig

## Starten
Gegen lokales Backend:
```
blender --background --python blender/worker.py -- --base-url http://localhost:3000
```
Gegen das deployte Backend (Blob-Token nötig für den Upload):
```
set BLOB_READ_WRITE_TOKEN=vercel_blob_rw_...
blender --background --python blender/worker.py -- --base-url https://<projekt>.vercel.app --secret <WORKER_SECRET>
```
Flags (mit Env-Fallback): `--base-url`/`BASE_URL` (Standard `http://localhost:3000`), `--secret`/`WORKER_SECRET` (Standard `dev-secret`),
`--blob-token`/`BLOB_READ_WRITE_TOKEN`, `--blob-access`/`BLOB_ACCESS` (`public` Standard, oder `private` je nach Store),
`--poll-seconds` (5), `--once` (ein Durchlauf).
Ohne Blob-Token schlägt jeder Job mit einer klaren Fehlermeldung fehl.

## Lokaler Test ohne Netzwerk
```
blender --background --python blender/worker.py -- --local-test ./fotos ./room.glb
```
Nimmt bis zu 4 Bilder aus dem Ordner und schreibt die GLB-Datei.

## Wie der Raum aussieht
Ein Quader, ca. 5 m x 4 m x 2,6 m, aus sechs getrennten Flächen (Boden, Decke, vier Wände, Normalen nach innen).
Jede Wand trägt ein Foto als Textur (bei weniger Fotos reihum wiederholt), Boden und Decke sind neutral.
Bilder werden auf maximal 1024 px Kantenlänge verkleinert und in die GLB eingebettet.

## Grenzen
Das ist eine Box mit Fotos an den Wänden, keine Rekonstruktion: Möbel, Perspektive und Raumform der Fotos werden nicht berücksichtigt.
