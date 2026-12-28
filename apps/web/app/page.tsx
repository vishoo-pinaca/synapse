import { getSession } from "../lib/session";
import { App } from "./ui/App";
import { Login } from "./ui/AuthForms";

export const dynamic = "force-dynamic";

export default async function Home() {
  const session = await getSession();
  if (!session) return <Login />;
  return <App firstName={(session.name ?? session.email).split(" ")[0]} name={session.name ?? ""} email={session.email} isAdmin={session.isAdmin} />;
}
