import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

/**
 * Models and effort are configurable per deployment, so a test key and a
 * production key can run the same code. MAIN extracts tasks and answers
 * questions; FAST screens every inbound message.
 *
 * Defaults are the cheapest setup (Claude Haiku 5.5 at low effort) for testing.
 * For production quality, set e.g. AI_MODEL_MAIN=claude-opus-5-5 (or
 * claude-sonnet-5-5) and AI_EFFORT_MAIN=medium.
 */
export const MODEL_MAIN = process.env.AI_MODEL_MAIN ?? "claude-haiku-5-5";
export const MODEL_FAST = process.env.AI_MODEL_FAST ?? "claude-haiku-5-5";
type Effort = "low" | "medium" | "high";
const effort = (v: string | undefined, fallback: Effort): Effort =>
  v === "low" || v === "medium" || v === "high" ? v : fallback;
const EFFORT_MAIN = effort(process.env.AI_EFFORT_MAIN, "low");
const EFFORT_FAST = effort(process.env.AI_EFFORT_FAST, "low");

// Server-side refusal fallback is available on the Opus/Sonnet 5.5 line, not Haiku.
const supportsFallbacks = (model: string) => /^claude-(opus|sonnet|fable)-/.test(model);

let client: Anthropic | undefined;
const anthropic = () => (client ??= new Anthropic());

/** Any inbound item, normalised across Gmail, Slack, WhatsApp and quick capture. */
export interface InboundMessage {
  source: "gmail" | "slack" | "whatsapp" | "capture" | "manual";
  sender?: string | null;
  senderName?: string | null;
  subject?: string | null;
  body: string;
  receivedAt: Date;
}

export interface WorkspaceContext {
  ownerName: string;
  timezone: string;
  team: { name: string; aliases?: string[] }[];
}

export class ModelRefusalError extends Error {}

async function structured<T extends z.ZodType>(opts: {
  model: string;
  system: string;
  user: string;
  schema: T;
  maxTokens: number;
  effort: Effort;
}): Promise<z.infer<T>> {
  const fallbacks = supportsFallbacks(opts.model);
  const response = await anthropic().beta.messages.parse({
    model: opts.model,
    max_tokens: opts.maxTokens,
    system: opts.system,
    messages: [{ role: "user", content: opts.user }],
    output_config: { effort: opts.effort, format: betaZodOutputFormat(opts.schema) },
    ...(fallbacks ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
  });
  if (response.stop_reason === "refusal") throw new ModelRefusalError("Model declined this message");
  if (response.parsed_output == null) throw new Error(`No structured output (stop_reason=${response.stop_reason})`);
  return response.parsed_output as z.infer<T>;
}

// ---------------------------------------------------------------------------
// 1. Noise filter (feature 10)
// ---------------------------------------------------------------------------

export const FilterResult = z.object({
  actionable: z.boolean().describe("True if the message asks for, promises, or implies work for the owner or their team"),
  category: z.enum(["request", "commitment", "deadline", "meeting", "fyi", "newsletter", "notification", "chatter", "spam"]),
  reason: z.string().describe("One short sentence"),
});
export type FilterResult = z.infer<typeof FilterResult>;

const FILTER_SYSTEM = `You screen incoming messages for a busy startup founder.
Mark a message actionable only if it contains a request, a commitment someone made, a deadline, or a meeting to prepare for.
FYIs, newsletters, automated notifications, receipts, marketing, social chatter and thank-you notes are not actionable.
When in doubt between actionable and not, prefer actionable: a missed task costs more than a dismissed suggestion.`;

export function filterMessage(msg: InboundMessage, ctx: WorkspaceContext): Promise<FilterResult> {
  return structured({
    model: MODEL_FAST,
    system: FILTER_SYSTEM,
    user: `Founder: ${ctx.ownerName}\n\n${formatMessage(msg)}`,
    schema: FilterResult,
    maxTokens: 1024,
    effort: EFFORT_FAST,
  });
}

// ---------------------------------------------------------------------------
// 2. Task extraction (feature 1)
// ---------------------------------------------------------------------------

export const ExtractedTask = z.object({
  title: z.string().describe("Imperative, under 80 characters, e.g. 'Send investor deck to Priya'"),
  details: z.string().nullable().describe("Context needed to do the task, or null"),
  owner: z.string().nullable().describe("Name of who must do it, exactly as in the team list, 'me' for the founder, or null if unclear"),
  waiting_on: z.string().nullable().describe("Name of someone the founder is waiting on for this, or null"),
  due: z.string().nullable().describe("ISO 8601 date or datetime in the workspace time zone, or null if none was stated or implied"),
  priority: z.enum(["urgent", "high", "medium", "low"]),
  tags: z.array(z.string()).describe("1 to 3 short lowercase tags such as 'fundraising', 'hiring', 'product'"),
  confidence: z.number().describe("0 to 1: how sure you are this is a real task"),
});
export type ExtractedTask = z.infer<typeof ExtractedTask>;

const Extraction = z.object({ tasks: z.array(ExtractedTask) });

const EXTRACT_SYSTEM = `You turn a founder's incoming messages into clear tasks.
Extract every distinct action item, including commitments the founder made ("I'll send it tomorrow") and things others owe the founder.
Resolve relative dates ("by Friday", "EOD") against the message's received time and the workspace time zone.
Use only names from the team list for owner and waiting_on; use 'me' for the founder. Do not invent tasks, owners or dates.
Return an empty list when the message contains no real task.`;

export async function extractTasks(msg: InboundMessage, ctx: WorkspaceContext): Promise<ExtractedTask[]> {
  const team = ctx.team.map((p) => `- ${p.name}${p.aliases?.length ? ` (also: ${p.aliases.join(", ")})` : ""}`).join("\n");
  const result = await structured({
    model: MODEL_MAIN,
    system: EXTRACT_SYSTEM,
    user: `Founder: ${ctx.ownerName}\nTime zone: ${ctx.timezone}\nTeam:\n${team || "- (none yet)"}\n\n${formatMessage(msg)}`,
    schema: Extraction,
    maxTokens: 4000,
    effort: EFFORT_MAIN,
  });
  return result.tasks;
}

// ---------------------------------------------------------------------------
// 3. Duplicate judging (feature 8): candidates come from a trigram search in Postgres
// ---------------------------------------------------------------------------

export const DuplicateVerdict = z.object({
  duplicate_of: z.string().nullable().describe("id of the existing task that is the same piece of work, or null"),
});

export async function findDuplicate(
  candidate: { title: string; details: string | null },
  existing: { id: string; title: string; details: string | null }[],
): Promise<string | null> {
  if (existing.length === 0) return null;
  const list = existing.map((t) => `id=${t.id}\ntitle: ${t.title}\ndetails: ${t.details ?? "-"}`).join("\n\n");
  const verdict = await structured({
    model: MODEL_FAST,
    system: "Decide whether a new task is the same piece of work as one already on the list, such as the same request arriving by email and Slack. Different steps of a project are not duplicates.",
    user: `New task:\ntitle: ${candidate.title}\ndetails: ${candidate.details ?? "-"}\n\nExisting tasks:\n${list}`,
    schema: DuplicateVerdict,
    maxTokens: 512,
    effort: EFFORT_FAST,
  });
  return existing.some((t) => t.id === verdict.duplicate_of) ? verdict.duplicate_of : null;
}

function formatMessage(msg: InboundMessage): string {
  return [
    `Source: ${msg.source}`,
    `Received: ${msg.receivedAt.toISOString()}`,
    msg.senderName || msg.sender ? `From: ${msg.senderName ?? ""} ${msg.sender ? `<${msg.sender}>` : ""}`.trim() : null,
    msg.subject ? `Subject: ${msg.subject}` : null,
    "",
    "<message>",
    msg.body.slice(0, 20000),
    "</message>",
  ]
    .filter((l) => l !== null)
    .join("\n");
}
