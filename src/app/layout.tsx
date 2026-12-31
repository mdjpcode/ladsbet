import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Ladsbet 26/27 — Premier League Prediction League",
  description:
    "Weekly Premier League score and anytime goalscorer predictions, live matchday scoring, and season standings for the Ladsbet 26/27 league.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
