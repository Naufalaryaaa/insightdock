import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  subsets: ["latin"],
  variable: "--font-geist-sans",
  display: "swap",
});

const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "InsightDock AI — Unified Document RAG & Text-to-SQL Control Plane",
  description:
    "Query unstructured documents via Hybrid RAG and structured CSV datasets via safe Text-to-SQL in one obsidian workspace.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`dark ${geistSans.variable} ${geistMono.variable}`}>
      <body className="font-sans antialiased min-h-screen bg-black text-zinc-100 selection:bg-blue-500/30 selection:text-white">
        {children}
      </body>
    </html>
  );
}
