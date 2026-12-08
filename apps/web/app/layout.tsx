import type { Metadata, Viewport } from "next";

export const metadata: Metadata = {
  title: "Founder Task Manager",
  description: "Every task from Gmail, Slack and WhatsApp in one place",
  manifest: "/manifest.webmanifest",
};

export const viewport: Viewport = { themeColor: "#111827", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", margin: 0 }}>{children}</body>
    </html>
  );
}
