import { Queue, Worker } from "bullmq";
import { listWorkspaces } from "@ftm/db";
import { processRawMessage } from "./pipeline.js";

const connection = { url: process.env.REDIS_URL ?? "redis://localhost:6379" };

export const inbound = new Queue("inbound", { connection });
const scheduler = new Queue("scheduler", { connection });

// Each inbound message: filter, extract, dedupe. Retries with backoff on API or DB errors.
new Worker<{ workspaceId: string; rawMessageId: string }>(
  "inbound",
  (job) => processRawMessage(job.data.workspaceId, job.data.rawMessageId),
  { connection, concurrency: 5 },
);

// Every minute: find workspaces whose local time just hit their digest hour.
await scheduler.upsertJobScheduler("tick", { pattern: "* * * * *" }, { name: "tick" });
new Worker(
  "scheduler",
  async () => {
    const now = new Date();
    for (const ws of await listWorkspaces()) {
      const local = new Intl.DateTimeFormat("en-GB", { timeZone: ws.timezone, hour: "numeric", minute: "numeric", hourCycle: "h23" })
        .formatToParts(now);
      const hour = Number(local.find((p) => p.type === "hour")?.value);
      const minute = Number(local.find((p) => p.type === "minute")?.value);
      if (hour === ws.digest_hour && minute === 0) {
        // Phase 2: build and send the daily digest for this workspace.
        console.log(`digest due for workspace ${ws.id}`);
      }
    }
  },
  { connection },
);

console.log("worker started");
