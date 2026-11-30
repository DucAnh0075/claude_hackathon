"use client";
import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import type { Job } from "../../lib/types";

const PanoramaViewer = dynamic(() => import("./PanoramaViewer"), { ssr: false });
const GlbViewer = dynamic(() => import("./GlbViewer"), { ssr: false });

const STATUS: Record<string, string> = {
  queued: "In der Warteschlange",
  processing: "Wird verarbeitet",
  done: "Fertig",
  failed: "Fehlgeschlagen",
};

export default function JobView({ jobId }: { jobId: string }) {
  const [job, setJob] = useState<Job | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      let finished = false;
      try {
        const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`, { cache: "no-store" });
        if (res.status === 404) {
          if (!stop) setErr("Job nicht gefunden.");
          finished = true;
        } else if (!res.ok) {
          if (!stop) setErr(`Abfrage fehlgeschlagen (${res.status}).`);
        } else {
          const j = (await res.json()) as Job;
          if (stop) return;
          setErr("");
          setJob(j);
          finished = j.status === "done" || j.status === "failed";
        }
      } catch {
        if (!stop) setErr("Netzwerkfehler beim Abfragen, neuer Versuch ...");
      }
      if (!stop && !finished) timer = setTimeout(tick, 2500);
    };
    tick();
    return () => {
      stop = true;
      if (timer) clearTimeout(timer);
    };
  }, [jobId]);

  return (
    <section style={{ marginTop: 24 }}>
      <h2>
        Job {jobId}
        {job?.title ? `: ${job.title}` : ""}
      </h2>
      {err && <p style={{ color: "#b00020" }}>{err}</p>}
      {job && (
        <>
          <p>
            Status: <strong>{STATUS[job.status] ?? job.status}</strong>
            {(job.status === "queued" || job.status === "processing") && " (aktualisiert alle 2,5 s)"}
          </p>
          {job.status === "failed" && (
            <p style={{ color: "#b00020" }}>Fehler: {job.error ?? "Unbekannter Fehler"}</p>
          )}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {job.photoUrls.map((u) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={u} src={u} alt="Foto" style={{ height: 90, borderRadius: 6, objectFit: "cover" }} />
            ))}
          </div>
          {job.results.map((r, i) => (
            <div key={`${r.source}-${r.type}-${i}`} style={{ marginTop: 20 }}>
              <h3 style={{ margin: "0 0 8px" }}>
                {r.source} / {r.type}
              </h3>
              {r.type === "panorama" && <PanoramaViewer url={r.url} />}
              {r.type === "glb" && <GlbViewer url={r.url} />}
              {r.type === "video" && (
                <video
                  src={r.url}
                  controls
                  playsInline
                  loop
                  crossOrigin="anonymous"
                  style={{ width: "100%", borderRadius: 8, background: "#000" }}
                />
              )}
            </div>
          ))}
        </>
      )}
    </section>
  );
}
