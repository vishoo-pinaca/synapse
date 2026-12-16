import pg from "pg";

export type Db = pg.PoolClient;

let appPool: pg.Pool | undefined;

/** Pool connected as the restricted `ftm_app` role (row-level security applies). */
export function pool(): pg.Pool {
  appPool ??= new pg.Pool({ ...connection(required("DATABASE_URL")), max: Number(process.env.DATABASE_POOL_MAX) || 10 });
  return appPool;
}

/**
 * Connection settings for a database URL. With DATABASE_CA_CERT set (a hosted
 * database such as Supabase), the connection uses TLS and checks the server
 * against that certificate; any sslmode in the URL is dropped so it cannot
 * override the check.
 */
export function connection(url: string): pg.ClientConfig {
  const ca = process.env.DATABASE_CA_CERT?.replace(/\\n/g, "\n").trim();
  if (!ca) return { connectionString: url };
  const u = new URL(url);
  for (const k of ["sslmode", "ssl", "sslrootcert", "uselibpqcompat"]) u.searchParams.delete(k);
  return { connectionString: u.toString(), ssl: { ca, rejectUnauthorized: true } };
}

/**
 * Run `fn` in a transaction scoped to one workspace. Postgres row-level
 * security then hides every row that belongs to any other workspace.
 */
export async function withWorkspace<T>(workspaceId: string, fn: (db: Db) => Promise<T>): Promise<T> {
  const client = await pool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.workspace_id', $1, true)", [workspaceId]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/** Lists workspace ids. `workspaces` is a global table, so no tenant scope is needed. */
export async function listWorkspaces(): Promise<{ id: string; timezone: string; digest_hour: number }[]> {
  const { rows } = await pool().query("SELECT id, timezone, digest_hour FROM workspaces");
  return rows;
}

export function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name}`);
  return v;
}

/** Run `fn` scoped to one user (used at sign-in to find their workspaces). */
export async function withUser<T>(userId: string, fn: (db: Db) => Promise<T>): Promise<T> {
  const client = await pool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Run `fn` as a person who was assigned work, across every space that assigned
 * them something. Row-level security then shows only work tasks whose owner
 * has this email, and nothing else (no messages, people or personal tasks).
 * `email` must come from a verified sign-in.
 */
export async function withAssignee<T>(email: string, fn: (db: Db) => Promise<T>): Promise<T> {
  const client = await pool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.user_email', $1, true)", [email.trim().toLowerCase()]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/** Records that a background service is alive (shown by /api/health). */
export async function heartbeat(service: string, info: Record<string, unknown> = {}): Promise<void> {
  await pool().query(
    `INSERT INTO heartbeats (service, at, info) VALUES ($1, now(), $2) ON CONFLICT (service) DO UPDATE SET at = now(), info = $2`,
    [service, info],
  );
}
