// Read-only WhatsApp bridge: links the founder's own WhatsApp as a linked
// device (like WhatsApp Web) and turns messages in the groups they choose into
// tasks. It never sends messages, read receipts or "online" presence. Session
// keys stay in this server's volume; messages go only to this app's database.
import { mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import makeWASocket, { Browsers, DisconnectReason, useMultiFileAuthState, type WASocket } from "baileys";
import pino from "pino";
import { heartbeat, listWorkspaces, withWorkspace } from "@ftm/db";
import { chatKind, phoneOf, type ReadRules } from "./filter.js";
import { ingestMessages } from "./ingest.js";

const DATA = process.env.WA_BRIDGE_DATA ?? "/data";
const POLL_MS = Number(process.env.WA_BRIDGE_POLL_MS ?? 4000);
const logger = pino({ level: process.env.WA_BRIDGE_LOG ?? "warn" });

interface Session {
  sock: WASocket;
  rules: ReadRules;
  subjects: Map<string, string>;
  stopping: boolean;
}
const sessions = new Map<string, Session>();
const starting = new Set<string>();
const reconnecting = new Set<string>(); // a reconnect is scheduled
const retryCounts = new Map<string, number>();

const authDir = (ws: string) => path.join(DATA, ws.replace(/[^0-9a-f-]/gi, ""));

async function setState(ws: string, fields: Record<string, unknown>) {
  const keys = Object.keys(fields);
  await withWorkspace(ws, (db) =>
    db.query(
      `INSERT INTO wa_bridge (workspace_id, ${keys.join(", ")}, updated_at) VALUES ($1, ${keys.map((_, i) => `$${i + 2}`).join(", ")}, now())
       ON CONFLICT (workspace_id) DO UPDATE SET ${keys.map((k) => `${k} = EXCLUDED.${k}`).join(", ")}, updated_at = now()`,
      [ws, ...keys.map((k) => fields[k])],
    ),
  );
}

async function loadRules(ws: string): Promise<{ wanted: boolean; rules: ReadRules }> {
  return withWorkspace(ws, async (db) => {
    const b = (await db.query(`SELECT wanted, include_direct FROM wa_bridge WHERE workspace_id = $1`, [ws])).rows[0];
    const g = (await db.query(`SELECT jid FROM wa_groups WHERE watched`)).rows.map((r) => r.jid as string);
    return { wanted: !!b?.wanted, rules: { watchedGroups: new Set(g), includeDirect: !!b?.include_direct } };
  });
}

async function saveGroups(ws: string, groups: { id: string; subject?: string | null }[]) {
  if (!groups.length) return;
  await withWorkspace(ws, async (db) => {
    for (const g of groups) {
      await db.query(
        `INSERT INTO wa_groups (workspace_id, jid, subject) VALUES ($1, $2, $3)
         ON CONFLICT (workspace_id, jid) DO UPDATE SET subject = COALESCE(EXCLUDED.subject, wa_groups.subject), updated_at = now()`,
        [ws, g.id, g.subject ?? null],
      );
    }
  });
}

async function start(ws: string) {
  if (sessions.has(ws) || starting.has(ws)) return;
  if (!(await loadRules(ws)).wanted) return; // unlinked while a reconnect was waiting
  starting.add(ws);
  try {
    const dir = authDir(ws);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const { state, saveCreds } = await useMultiFileAuthState(dir);
    const { rules } = await loadRules(ws);
    const sock = makeWASocket({
      auth: state,
      logger,
      browser: Browsers.ubuntu("Chrome"),
      markOnlineOnConnect: false, // do not show you as online
      syncFullHistory: false, // only new messages from now on
      shouldSyncHistoryMessage: () => false,
      shouldIgnoreJid: (jid) => chatKind(jid) === "other",
      generateHighQualityLinkPreview: false,
    });
    // Hard guarantee on top of never calling it: this bridge cannot send.
    (sock as any).sendMessage = async () => { throw new Error("The WhatsApp bridge is read-only"); };

    const session: Session = { sock, rules, subjects: new Map(), stopping: false };
    sessions.set(ws, session);
    await setState(ws, { status: "starting", error: null });

    sock.ev.on("creds.update", saveCreds);

    sock.ev.on("connection.update", async (u) => {
      try {
        if (u.qr) await setState(ws, { status: "waiting_for_scan", qr: u.qr });
        if (u.connection === "open") {
          retryCounts.set(ws, 0);
          await setState(ws, { status: "connected", qr: null, phone: phoneOf(sock.user?.id) ?? null, error: null });
          const all = await sock.groupFetchAllParticipating();
          const list = Object.values(all).map((g) => ({ id: g.id, subject: g.subject }));
          for (const g of list) session.subjects.set(g.id, g.subject ?? "");
          await saveGroups(ws, list);
        }
        if (u.connection === "close") {
          sessions.delete(ws);
          const code = (u.lastDisconnect?.error as any)?.output?.statusCode;
          if (session.stopping) return;
          if (code === DisconnectReason.loggedOut) {
            // Unlinked from the phone: forget the keys and stop.
            await rm(authDir(ws), { recursive: true, force: true });
            await setState(ws, { status: "logged_out", wanted: false, qr: null, phone: null });
            return;
          }
          // Reconnect with backoff (immediately after the restart WhatsApp asks for when pairing).
          const tries = retryCounts.get(ws) ?? 0;
          const delay = code === DisconnectReason.restartRequired ? 0 : Math.min(60000, 2000 * 2 ** tries);
          retryCounts.set(ws, tries + 1);
          reconnecting.add(ws);
          await setState(ws, { status: "starting", error: code ? `reconnecting (${code})` : "reconnecting" });
          setTimeout(() => { reconnecting.delete(ws); void start(ws); }, delay);
        }
      } catch (err) {
        logger.error({ err }, "connection update failed");
      }
    });

    sock.ev.on("groups.upsert", (groups) => void saveGroups(ws, groups.map((g) => ({ id: g.id, subject: g.subject }))).catch((e) => logger.error(e)));
    sock.ev.on("groups.update", (groups) => void saveGroups(ws, groups.filter((g) => g.id).map((g) => ({ id: g.id!, subject: g.subject }))).catch((e) => logger.error(e)));

    sock.ev.on("messages.upsert", async ({ messages, type }) => {
      if (type !== "notify") return; // only live messages, not history
      await ingestMessages(ws, messages, session.rules, session.subjects, (jid) => sock.groupMetadata(jid).then((g) => g.subject).catch(() => null));
    });
  } catch (err) {
    sessions.delete(ws);
    await setState(ws, { status: "error", error: (err as Error).message }).catch(() => {});
  } finally {
    starting.delete(ws);
  }
}
async function stop(ws: string) {
  const s = sessions.get(ws);
  sessions.delete(ws);
  if (s) {
    s.stopping = true;
    await s.sock.logout().catch(() => s.sock.end(undefined));
  }
  await rm(authDir(ws), { recursive: true, force: true });
  await setState(ws, { status: "off", qr: null, phone: null, error: null }).catch(() => {}); // the space may be gone
}

/** Every few seconds: start or stop links as users ask, and pick up group choices. */
let lastBeat = 0;
async function tick() {
  if (Date.now() - lastBeat > 30_000) {
    lastBeat = Date.now();
    await heartbeat("wa-bridge", { linked: [...sessions.values()].length }).catch((e) => logger.error({ err: e }, "heartbeat failed"));
  }
  const live = new Set((await listWorkspaces()).map((w) => w.id));
  for (const ws of live) {
    const { wanted, rules } = await loadRules(ws);
    const s = sessions.get(ws);
    if (wanted && !s && !reconnecting.has(ws)) await start(ws);
    else if (!wanted && s) await stop(ws);
    else if (s) s.rules = rules;
  }
  // An admin deleted an account: log its WhatsApp out and erase its keys from disk.
  for (const ws of [...sessions.keys()]) if (!live.has(ws)) await stop(ws).catch((err) => logger.error({ err }, "stop failed"));
  for (const dir of await readdir(DATA).catch(() => [] as string[])) {
    if (/^[0-9a-f-]{36}$/.test(dir) && !live.has(dir) && !sessions.has(dir)) await rm(path.join(DATA, dir), { recursive: true, force: true });
  }
}

async function main() {
  await mkdir(DATA, { recursive: true, mode: 0o700 });
  logger.warn("whatsapp bridge started (read-only)");
  for (;;) {
    await tick().catch((err) => logger.error({ err }, "tick failed"));
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

const shutdown = async () => {
  for (const s of sessions.values()) { s.stopping = true; s.sock.end(undefined); }
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
void main();
