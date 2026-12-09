import { Queue } from "bullmq";

export const connection = { url: process.env.REDIS_URL ?? "redis://localhost:6379" };

export interface InboundJob { workspaceId: string; rawMessageId: string }
export interface SlackEventJob { workspaceId: string; teamId: string; event: unknown }
export interface WhatsAppJob { workspaceId: string; message: import("./whatsapp.js").WhatsAppInbound }

let inbound: Queue<InboundJob> | undefined;
let slack: Queue<SlackEventJob> | undefined;
let whatsapp: Queue<WhatsAppJob> | undefined;

const retry = { attempts: 5, backoff: { type: "exponential", delay: 10_000 }, removeOnComplete: 1000, removeOnFail: 5000 };

export const inboundQueue = () => (inbound ??= new Queue<InboundJob>("inbound", { connection, defaultJobOptions: retry }));
export const slackEventQueue = () => (slack ??= new Queue<SlackEventJob>("slack-events", { connection, defaultJobOptions: retry }));
export const whatsappQueue = () => (whatsapp ??= new Queue<WhatsAppJob>("whatsapp-events", { connection, defaultJobOptions: retry }));
