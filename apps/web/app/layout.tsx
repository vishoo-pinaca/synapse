import type { Metadata, Viewport } from "next";
import { Inter, Saira } from "next/font/google";
import "./globals.css";

// Downloaded at build time and served from this app, not from Google.
const inter = Inter({ subsets: ["latin"], display: "swap", variable: "--font-inter" });
// Squared, technical face for the brand and headings.
const saira = Saira({ subsets: ["latin"], display: "swap", variable: "--font-saira" });

export const metadata: Metadata = {
  title: "Synapse",
  description: "Every task from Gmail, Slack and WhatsApp in one place",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icon.svg", apple: "/icon.svg" },
  appleWebApp: { capable: true, title: "Synapse", statusBarStyle: "default" },
};

export const viewport: Viewport = { themeColor: "#F5EFE7", width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${saira.variable}`}>
      <body>{children}</body>
    </html>
  );
}
