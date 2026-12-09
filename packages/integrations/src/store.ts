// Connections (encrypted credentials), webhook routes, and raw message intake.
import { pool, withWorkspace, type Db } from "@ftm/db";
import { decryptJson, encryptJson } from "./crypto.js";

export type Provider = "google" | "slack" | "whatsapp";

export async function saveConnection(
  workspaceId: string,
  provider: Provider,
  accountRef: string,
  credentials: unknown,
  config: Record<string, unknown> = {},
): Promise<void> {
  await withWorkspace(workspaceId, async (db) => {
    await db.query(
      `INSERT INTO connections (workspace_id, provider, account_ref, credentials_enc, config, status)
       VALUES ($1, $2, $3, $4, $5, 'active')
       ON CONFLICT (workspace_id, provider, account_ref)
       DO UPDATE SET credentials_enc = EXCLUDED.credentials_enc, config = connections.config || EXCLUDED.config, status = 'active'`,
      [workspaceId, provider, accountRef, encryptJson(credentials), config],
    );
  });
  await pool().query(
    `INSERT INTO routes (provider, key, workspace_id) VALUES ($1, $2, $3)
     ON CONFLICT (provider, key) DO UPDATE SET workspace_id = EXCLUDED.workspace_id`,
    [provider, accountRef, workspaceId],
  );
}

export interface Connection<C> {
  id: string;
  workspaceId: string;
  accountRef: string;
  credentials: C;
  config: Record<string, any>;
}

export async function getConnection<C>(db: Db, provider: Provider, accountRef: string): Promise<Connection<C> | null> {
  const { rows } = await db.query(
    `SELECT id, workspace_id, account_ref, credentials_enc, config FROM connections
      WHERE provider = $1 AND account_ref = $2 AND status = 'active'`,
    [provider, accountRef],
  );
  const r = rows[0];
  return r
    ? { id: r.id, workspaceId: r.workspace_id, accountRef: r.account_ref, credentials: decryptJson<C>(r.credentials_enc), config: r.config }
    : null;
}

export async function workspaceFor(provider: Provider, key: string): Promise<string | null> {
  const { rows } = await pool().query(`SELECT workspace_id FROM routes WHERE provider = $1 AND key = $2`, [provider, key]);
  return rows[0]?.workspace_id ?? null;
}

export async function allRoutes(provider: Provider): Promise<{ key: string; workspaceId: string }[]> {
  const { rows } = await pool().query(`SELECT key, workspace_id FROM routes WHERE provider = $1`, [provider]);
  return rows.map((r) => ({ key: r.key, workspaceId: r.workspace_id }));
}

export async function updateConnectionConfig(db: Db, id: string, patch: Record<string, unknown>): Promise<void> {
  await db.query(`UPDATE connections SET config = config || $2 WHERE id = $1`, [id, patch]);
}

export interface RawMessageInput {
  source: "gmail" | "slack" | "whatsapp" | "capture" | "manual";
  externalId: string;
  threadRef?: string | null;
  sender?: string | null;
  senderName?: string | null;
  subject?: string | null;
  body: string;
  permalink?: string | null;
  receivedAt: Date;
  replyMeta?: Record<string, unknown>;
}

/** Stores a message once. Returns its id, or null if it was already stored (webhook retries, overlaps). */
export async function insertRawMessage(db: Db, workspaceId: string, m: RawMessageInput): Promise<string | null> {
  const { rows } = await db.query(
    `INSERT INTO raw_messages (workspace_id, source, external_id, thread_ref, sender, sender_name, subject, body, permalink, received_at, reply_meta)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     ON CONFLICT (workspace_id, source, external_id) DO NOTHING RETURNING id`,
    [workspaceId, m.source, m.externalId, m.threadRef ?? null, m.sender ?? null, m.senderName ?? null, m.subject ?? null,
      m.body, m.permalink ?? null, m.receivedAt, m.replyMeta ?? {}],
  );
  return rows[0]?.id ?? null;
}
