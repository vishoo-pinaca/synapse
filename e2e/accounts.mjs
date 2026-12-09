// Helpers to get signed-in sessions the way people do: invite link, password, sign in.
import { execFileSync } from "node:child_process";

const BASE = process.env.BASE_URL ?? "http://localhost:3077";
export const PASSWORDS = { "ujjawal.jain@pinaca.org": "correct horse battery 42", "cofounder@pinaca.org": "second founder pass 77", "rohit@pinaca.org": "marketing lead secret 9" };

const cookieFrom = (res) => (res.headers.get("set-cookie") ?? "").split(";")[0];
export const tokenOf = (link) => link.slice(link.indexOf("#") + 1).trim();

/** The server owner's command line invite (used for the first admin). */
export function cliInvite(email, admin = false) {
  const out = execFileSync("node", ["packages/db/dist/admin.js", "invite", email, ...(admin ? ["--admin"] : [])], { env: process.env }).toString();
  return out.split("\n").find((l) => l.includes("/invite#"));
}

export async function accept(link, name, password) {
  const res = await fetch(`${BASE}/api/auth/accept`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: tokenOf(link), name, password }) });
  return { status: res.status, cookie: cookieFrom(res), data: await res.json().catch(() => null) };
}

export async function login(email, password, headers = {}) {
  const res = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ email, password }) });
  return { status: res.status, cookie: cookieFrom(res), data: await res.json().catch(() => null) };
}
