import { NextResponse } from "next/server";
import { SESSION_COOKIE } from "../../../../lib/session";

export async function POST() {
  const res = NextResponse.redirect(`${process.env.PUBLIC_URL}/`, 303);
  res.cookies.delete(SESSION_COOKIE);
  return res;
}
