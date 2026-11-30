// ============================================================================
// PLATZHALTER - Das Higgsfield-Team muss diese Funktion implementieren.
// ============================================================================
//
// Vertrag:
//   job    = Job-Objekt aus CONTRACT.md (id, title, photoUrls, createdAt, ...)
//   return { type: "panorama" | "video" | "glb", url: "<oeffentliche https-URL>" }
//   Fehler einfach als Exception werfen; der Worker meldet sie ans Backend.
//
// Beispiel einer Implementierung (Pseudocode):
//
//   export async function generate(job) {
//     const photos = job.photoUrls;                         // oeffentliche Foto-URLs
//     const task = await higgsfield.createPanorama({ images: photos }); // Generierung starten
//     const out = await higgsfield.waitFor(task.id);        // warten bis fertig
//     return { type: "panorama", url: out.publicUrl };      // oeffentliche Ergebnis-URL
//   }

export async function generate(job) {
  throw new Error(
    "generate() ist nicht implementiert: Das Higgsfield-Team muss workers/generate.mjs ausfuellen (Job " +
      (job && job.id) + ")."
  );
}
