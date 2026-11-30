"use client";
import { useEffect, useState } from "react";
import { upload } from "@vercel/blob/client";
import JobView from "./components/JobView";

export default function Page() {
  const [uploaded, setUploaded] = useState<string[]>([]);
  const [pasted, setPasted] = useState("");
  const [title, setTitle] = useState("");
  const [hint, setHint] = useState("");
  const [busy, setBusy] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("job");
    if (id) setJobId(id);
  }, []);

  async function onFiles(files: FileList | null) {
    if (!files || !files.length) return;
    setHint("");
    setBusy(true);
    const urls: string[] = [];
    try {
      for (const f of Array.from(files)) {
        const b = await upload(f.name, f, { access: "public", handleUploadUrl: "/api/upload" });
        urls.push(b.url);
      }
    } catch (e) {
      setHint(
        `Upload fehlgeschlagen (${e instanceof Error ? e.message : "Fehler"}). Lokal ohne Blob-Token ist das normal: bitte Bild-URLs unten einfuegen.`
      );
    }
    setUploaded((p) => [...p, ...urls]);
    setBusy(false);
  }

  const pastedUrls = pasted
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  const photoUrls = [...uploaded, ...pastedUrls];

  async function create() {
    setHint("");
    if (!photoUrls.length) {
      setHint("Bitte zuerst Fotos hochladen oder URLs einfuegen.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/jobs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ photoUrls, title: title.trim() || undefined }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { jobId: id } = (await res.json()) as { jobId: string };
      history.replaceState(null, "", `?job=${encodeURIComponent(id)}`);
      setJobId(id);
    } catch (e) {
      setHint(`Job konnte nicht angelegt werden (${e instanceof Error ? e.message : "Fehler"}).`);
    }
    setBusy(false);
  }

  const box = { width: "100%", padding: 8, boxSizing: "border-box" as const, font: "inherit" };
  return (
    <main style={{ maxWidth: 800, margin: "0 auto", padding: 16, fontFamily: "system-ui, sans-serif" }}>
      <h1>Wohnung in 3D</h1>
      <p>Lade Fotos einer Wohnung hoch und erhalte einen begehbaren 3D-Raum.</p>

      <label>
        <strong>Fotos hochladen</strong>
        <br />
        <input type="file" accept="image/*" multiple disabled={busy} onChange={(e) => onFiles(e.target.files)} />
      </label>
      {uploaded.length > 0 && <p>{uploaded.length} Foto(s) hochgeladen.</p>}

      <p style={{ marginBottom: 4 }}>
        <strong>Oder Bild-URLs einfuegen</strong> (eine pro Zeile)
      </p>
      <textarea
        rows={4}
        value={pasted}
        onChange={(e) => setPasted(e.target.value)}
        style={box}
        placeholder="https://.../kueche.jpg"
      />

      <p style={{ marginBottom: 4 }}>
        <strong>Titel</strong> (optional)
      </p>
      <input value={title} onChange={(e) => setTitle(e.target.value)} style={box} placeholder="2-Zimmer Mitte" />

      <p>
        <button onClick={create} disabled={busy} style={{ padding: "10px 18px", font: "inherit", cursor: "pointer" }}>
          {busy ? "Bitte warten ..." : "3D-Raum erzeugen"}
        </button>
      </p>
      {hint && <p style={{ color: "#b00020" }}>{hint}</p>}

      {jobId && <JobView key={jobId} jobId={jobId} />}
    </main>
  );
}
