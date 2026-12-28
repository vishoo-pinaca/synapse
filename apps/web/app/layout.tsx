import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans, Inter_Tight } from "next/font/google";
import { THEME_SCRIPT } from "./ui/theme-script";
import "./globals.css";

// Downloaded at build time and served from this app, not from Google.
// Display face for the brand and headings.
const interTight = Inter_Tight({ subsets: ["latin"], weight: ["500", "700"], display: "swap", variable: "--font-inter-tight" });
// Body text.
const plexSans = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500", "600"], display: "swap", variable: "--font-plex-sans" });
// Numbers, counts and small technical labels.
const plexMono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500"], display: "swap", variable: "--font-plex-mono" });

export const metadata: Metadata = {
  title: "Synapse",
  description: "Every task from Gmail, Slack and WhatsApp in one place",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icon.svg", apple: "/icon.svg" },
  appleWebApp: { capable: true, title: "Synapse", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  themeColor: [{ media: "(prefers-color-scheme: light)", color: "#F8F6F1" }, { media: "(prefers-color-scheme: dark)", color: "#0A0E15" }],
  width: "device-width", initialScale: 1, viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // The script sets data-theme before first paint, so the attribute differs from the server's HTML on purpose.
    <html lang="en" className={`${interTight.variable} ${plexSans.variable} ${plexMono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
