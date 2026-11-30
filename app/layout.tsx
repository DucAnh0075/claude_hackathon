import type { ReactNode } from "react";

export const metadata = { title: "Wohnung 3D – Backend", description: "Fotos zu 3D-Raum" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="de">
      <body style={{ margin: 0, fontFamily: "system-ui, sans-serif" }}>{children}</body>
    </html>
  );
}
