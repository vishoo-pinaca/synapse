import { getSession, type Session } from "./session";

/** Runs a handler only for a signed-in admin. */
export async function asAdmin(fn: (s: Session) => Promise<Response>): Promise<Response> {
  const s = await getSession();
  if (!s) return Response.json({ error: "Sign in first" }, { status: 401 });
  if (!s.isAdmin) return Response.json({ error: "Only an admin can do this" }, { status: 403 });
  try {
    return await fn(s);
  } catch (err) {
    console.error(err);
    return Response.json({ error: "Something went wrong" }, { status: 500 });
  }
}
