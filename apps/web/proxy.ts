import { NextResponse, type NextRequest } from "next/server";

// Blocks cross-site form posts and scripted requests from other sites to the
// API (defence in depth on top of SameSite cookies). Webhooks are exempt: they
// prove themselves with signatures instead.
const WEBHOOKS = ["/api/slack/events", "/api/whatsapp/webhook"];

export function proxy(req: NextRequest) {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return NextResponse.next();
  if (WEBHOOKS.some((p) => req.nextUrl.pathname.startsWith(p))) return NextResponse.next();
  const origin = req.headers.get("origin");
  const expected = new URL(process.env.PUBLIC_URL ?? req.nextUrl.origin).origin;
  if (origin && origin !== expected) return NextResponse.json({ error: "Cross-site request blocked" }, { status: 403 });
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return NextResponse.json({ error: "Cross-site request blocked" }, { status: 403 });
  return NextResponse.next();
}

export const config = { matcher: "/api/:path*" };
