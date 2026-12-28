// Shapes returned by /api/tasks/list, and small display helpers.
export interface Task {
  id: string;
  title: string;
  details: string | null;
  status: "suggested" | "todo" | "in_progress" | "waiting" | "done" | "dismissed";
  priority: "urgent" | "high" | "medium" | "low";
  area: "work" | "personal";
  source: string;
  source_link: string | null;
  tags: string[];
  due_at: string | null;
  owner_id: string | null;
  owner_name: string | null;
  owner_is_me: boolean;
  waiting_on_id: string | null;
  waiting_on_name: string | null;
  day_rank: number | null;
  board_rank: number | null;
  confidence: number | null;
  created_at: string;
  completed_at?: string | null;
  can_reply: boolean | null;
  manual_reply: { group: string | null; phone: string | null } | null; // read through the WhatsApp link: you reply yourself
  from_name: string | null;
  quote: string | null;
  origin: { subject: string | null; channel_name: string | null; place: string | null; group: string | null; cc: string | null; to: string | null } | null;
  duplicates: number;
}
export interface Person { id: string; name: string; email: string | null; whatsapp_number: string | null; is_me: boolean; muted: boolean; kind: string }
export interface Connection { provider: string; account_ref: string; team_name: string | null; status?: string }
export interface Data {
  todayIds: string[];
  tasks: Task[];
  people: Person[];
  connections: Connection[];
  workspace: { name: string; timezone: string; learnedFrom: number };
}

export const SOURCE_LABEL: Record<string, string> = { gmail: "Gmail", slack: "Slack", whatsapp: "WhatsApp", capture: "Captured", manual: "Added" };

const dayKey = (d: Date, tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

export function dueLabel(due: string | null, tz: string): string | null {
  if (!due) return null;
  const d = new Date(due);
  const today = new Date();
  const tomorrow = new Date(Date.now() + 86400000);
  const yesterday = new Date(Date.now() - 86400000);
  const time = new Intl.DateTimeFormat("en-IN", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(d);
  const showTime = time !== "6:00 pm"; // 18:00 is the default for a bare date
  const k = dayKey(d, tz);
  if (k === dayKey(today, tz)) return showTime ? `Today ${time}` : "Today";
  if (k === dayKey(tomorrow, tz)) return showTime ? `Tomorrow ${time}` : "Tomorrow";
  if (k === dayKey(yesterday, tz)) return "Yesterday";
  return new Intl.DateTimeFormat("en-IN", { timeZone: tz, weekday: "short", day: "numeric", month: "short" }).format(d);
}

export function isOverdue(t: Pick<Task, "due_at" | "status">): boolean {
  return !!t.due_at && t.status !== "done" && t.status !== "dismissed" && new Date(t.due_at).getTime() < Date.now();
}

/** ISO string to the value a datetime-local input wants, in the workspace time zone. */
export function toLocalInput(iso: string | null, tz: string): string {
  if (!iso) return "";
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** datetime-local value (wall time in tz) back to an ISO instant. */
export function fromLocalInput(v: string, tz: string): string | null {
  if (!v) return null;
  const guess = new Date(`${v}:00Z`);
  const shown = toLocalInput(guess.toISOString(), tz);
  const diff = new Date(`${shown}:00Z`).getTime() - guess.getTime();
  return new Date(guess.getTime() - diff).toISOString();
}

/** Where a task came from, as people say it: "Slack #marketing", "Slack DM", "WhatsApp: Ops group", "Email". */
export function originLabel(t: Pick<Task, "source" | "origin" | "manual_reply">): string {
  const o = t.origin;
  if (t.source === "slack") {
    if (o?.place === "dm") return "Slack DM";
    if (o?.place === "group_dm") return "Slack group DM";
    return o?.channel_name ? `Slack #${o.channel_name}` : "Slack";
  }
  if (t.source === "whatsapp") return o?.group ? `WhatsApp: ${o.group}` : "WhatsApp";
  if (t.source === "gmail") return "Email";
  return SOURCE_LABEL[t.source] ?? t.source;
}

export const STATUS_LABEL: Record<Task["status"], string> = { suggested: "Suggested", todo: "To do", in_progress: "In progress", waiting: "Waiting", done: "Done", dismissed: "Dismissed" };
export const PRIORITY_LABEL: Record<Task["priority"], string> = { urgent: "Urgent", high: "High", medium: "Medium", low: "Low" };

/** The calendar day of an instant in the workspace time zone, as YYYY-MM-DD. */
export const dayIn = (d: Date, tz: string) => dayKey(d, tz);
