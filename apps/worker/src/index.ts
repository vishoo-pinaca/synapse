import { Queue, Worker } from "bullmq";
import { listWorkspaces } from "@ftm/db";
import { connection, pruneAttempts, type InboundJob, type SlackEventJob, type WhatsAppJob } from "@ftm/integrations";
import { processRawMessage } from "./pipeline.js";
import { pollAllGmail } from "./gmail.js";
import { handleSlackEvent } from "./slack.js";
import { handleWhatsApp } from "./whatsapp.js";

const log = (name: string) => (job: { id?: string } | undefined, err: Error) =>
  console.error(`${name} job ${job?.id ?? "?"} failed:`, err.message);

// Each inbound message: filter, extract, dedupe.
new Worker<InboundJob>("inbound", (job) => processRawMessage(job.data.workspaceId, job.data.rawMessageId), {
  connection,
  concurrency: 3,
}).on("failed", log("inbound"));

// Slack events arrive from the web app's webhook and are handled here, off the 3-second clock.
new Worker<SlackEventJob>("slack-events", (job) => handleSlackEvent(job.data), { connection, concurrency: 5 })
  .on("failed", log("slack-events"));

new Worker<WhatsAppJob>("whatsapp-events", (job) => handleWhatsApp(job.data), { connection, concurrency: 5 })
  .on("failed", log("whatsapp-events"));

// Schedules.
const scheduler = new Queue("scheduler", { connection });
await scheduler.upsertJobScheduler("tick", { pattern: "* * * * *" }, { name: "tick" });
await scheduler.upsertJobScheduler("gmail-poll", { every: 120_000 }, { name: "gmail-poll" });
await scheduler.upsertJobScheduler("cleanup", { pattern: "17 * * * *" }, { name: "cleanup" });

new Worker(
  "scheduler",
  async (job) => {
    if (job.name === "gmail-poll") return pollAllGmail();
    if (job.name === "cleanup") return pruneAttempts();
    const now = new Date();
    for (const ws of await listWorkspaces()) {
      const parts = new Intl.DateTimeFormat("en-GB", { timeZone: ws.timezone, hour: "numeric", minute: "numeric", hourCycle: "h23" })
        .formatToParts(now);
      const hour = Number(parts.find((p) => p.type === "hour")?.value);
      const minute = Number(parts.find((p) => p.type === "minute")?.value);
      if (hour === ws.digest_hour && minute === 0) {
        // Phase 2: build and send the daily digest for this workspace.
        console.log(`digest due for workspace ${ws.id}`);
      }
    }
  },
  { connection },
).on("failed", log("scheduler"));

console.log("worker started");
