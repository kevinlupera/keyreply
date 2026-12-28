import { type Flow, cleanFlow, flowError, nextMessage } from "./flow";
import type { Text } from "./i18n";
import type { Env } from "./store";

export const TRIGGERS = ["comment", "message", "story"] as const;
export type Trigger = (typeof TRIGGERS)[number];

export interface RuleInput {
  enabled: boolean;
  triggers: Trigger[];
  keywords: string[];
  mediaId: string | null;
  message: string;
  buttonTitle: string | null;
  buttonUrl: string | null;
  publicReply: string | null;
  flow: Flow | null; // several steps; then message holds the first one and the button fields are empty
}
export interface Rule extends RuleInput {
  id: number;
}
export type RuleErrors = Partial<Record<keyof RuleInput, Text>>;

// The error texts below repeat these numbers.
const LIMITS = { keywords: 20, keyword: 50, message: 640, buttonTitle: 20, publicReply: 300 };

const asList = (value: unknown): string[] =>
  (Array.isArray(value) ? value : value == null ? [] : [value]).map((entry) => String(entry).trim()).filter(Boolean);
const asText = (value: unknown): string | null => (value == null ? "" : String(value)).trim() || null;

// One validator for the form and the API. Accepts keywords as a list or as "one, two".
export function parseRule(input: Record<string, unknown>): { rule: RuleInput; errors: RuleErrors | null } {
  const seen = new Set<string>();
  const keywords = asList(input.keywords)
    .flatMap((entry) => entry.split(/[,\n]/))
    .map((entry) => entry.trim())
    .filter((entry) => entry && !seen.has(normalize(entry)) && seen.add(normalize(entry)));
  const triggers = asList(input.triggers);
  const rule: RuleInput = {
    enabled: input.enabled !== false && input.enabled !== "false",
    triggers: TRIGGERS.filter((trigger) => triggers.includes(trigger)),
    keywords,
    mediaId: asText(input.mediaId),
    message: asText(input.message) ?? "",
    buttonTitle: asText(input.buttonTitle),
    buttonUrl: asText(input.buttonUrl),
    publicReply: asText(input.publicReply),
    flow: null,
  };
  if (!rule.triggers.includes("comment")) rule.mediaId = rule.publicReply = null;

  const errors: RuleErrors = {};
  if (input.flow) {
    rule.flow = cleanFlow(typeof input.flow === "string" ? safeJson(input.flow) : input.flow);
    rule.buttonTitle = rule.buttonUrl = null;
    const first = rule.flow && nextMessage(rule.flow, "start", "next");
    const step = first && rule.flow!.nodes[first.node];
    rule.message = step?.type === "message" ? step.text : "";
    const error = rule.flow ? flowError(rule.flow, rule.triggers.includes("comment")) : "This flow is not valid.";
    if (error) errors.flow = error;
  }
  if (!rule.triggers.length || triggers.some((trigger) => !TRIGGERS.includes(trigger as Trigger))) errors.triggers = "Choose at least one place: comment, message or story.";
  if (!keywords.length) errors.keywords = "Add at least one keyword, or * to answer everything.";
  else if (keywords.length > LIMITS.keywords) errors.keywords = "Use up to 20 keywords.";
  else if (keywords.some((keyword) => keyword.length > LIMITS.keyword)) errors.keywords = "Keep each keyword under 50 characters.";
  else if (keywords.some((keyword) => keyword !== "*" && !/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(keyword))) errors.keywords = "Each keyword needs a letter, a number or an emoji.";
  if (rule.mediaId && !/^\d{1,30}$/.test(rule.mediaId)) errors.mediaId = "Choose a post from the list.";
  if (!input.flow && !rule.message) errors.message = "Write the message people will receive.";
  else if (rule.message.length > LIMITS.message) errors.message = "Keep the message under 640 characters.";
  if (rule.buttonTitle && !rule.buttonUrl) errors.buttonUrl = "Add the link this button opens.";
  if (rule.buttonUrl && !rule.buttonTitle) errors.buttonTitle = "Add the text shown on the button.";
  if (rule.buttonTitle && rule.buttonTitle.length > LIMITS.buttonTitle) errors.buttonTitle = "Keep the button text under 20 characters.";
  if (rule.buttonUrl && !(URL.canParse(rule.buttonUrl) && new URL(rule.buttonUrl).protocol === "https:")) errors.buttonUrl = "Use a full link that starts with https://";
  if (rule.publicReply && rule.publicReply.length > LIMITS.publicReply) errors.publicReply = "Keep the public reply under 300 characters.";
  return { rule, errors: Object.keys(errors).length ? errors : null };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// "Información" and "INFORMACION" are the same keyword. Only Latin accents are dropped: in other scripts the marks matter.
export function normalize(text: string): string {
  return text.normalize("NFKC").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC").replace(/\s+/g, " ").trim();
}

function hasKeyword(text: string, keyword: string): boolean {
  const escaped = normalize(keyword).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}\\p{M}_])${escaped}(?![\\p{L}\\p{N}\\p{M}_])`, "u").test(text);
}

export interface Incoming {
  kind: "comment" | "live" | "message" | "story";
  text: string;
  mediaIds: string[];
}

// A rule for one post beats a rule for any post; a keyword beats "*"; then the oldest rule wins.
export function matchRule(rules: Rule[], event: Incoming): { rule: Rule; catchAll: boolean } | null {
  const text = normalize(event.text);
  const trigger = event.kind === "live" ? "comment" : event.kind;
  let best: { rule: Rule; catchAll: boolean; score: number } | null = null;
  for (const rule of [...rules].sort((a, b) => a.id - b.id)) {
    if (!rule.enabled || !rule.triggers.includes(trigger)) continue;
    if (trigger === "comment" && rule.mediaId && !event.mediaIds.includes(rule.mediaId)) continue;
    const word = rule.keywords.some((keyword) => keyword !== "*" && hasKeyword(text, keyword));
    if (!word && !rule.keywords.includes("*")) continue;
    const score = (trigger === "comment" && rule.mediaId ? 2 : 0) + (word ? 1 : 0);
    if (!best || score > best.score) best = { rule, catchAll: !word, score };
  }
  return best && { rule: best.rule, catchAll: best.catchAll };
}

type Row = Record<string, any>;
const toRule = (row: Row): Rule => ({
  id: row.id,
  enabled: Boolean(row.enabled),
  triggers: JSON.parse(row.triggers),
  keywords: JSON.parse(row.keywords),
  mediaId: row.media_id,
  message: row.message,
  buttonTitle: row.button_title,
  buttonUrl: row.button_url,
  publicReply: row.public_reply,
  flow: row.flow ? JSON.parse(row.flow) : null,
});

export async function listRules(env: Env): Promise<Rule[]> {
  return (await env.DB.prepare("SELECT * FROM rules ORDER BY id DESC").all<Row>()).results.map(toRule);
}

export async function getRule(env: Env, id: number): Promise<Rule | null> {
  const row = await env.DB.prepare("SELECT * FROM rules WHERE id = ?").bind(id).first<Row>();
  return row && toRule(row);
}

export async function saveRule(env: Env, rule: RuleInput, id?: number): Promise<number> {
  const values = [
    Number(rule.enabled), JSON.stringify(rule.triggers), JSON.stringify(rule.keywords), rule.mediaId,
    rule.message, rule.buttonTitle, rule.buttonUrl, rule.publicReply, rule.flow && JSON.stringify(rule.flow),
  ];
  if (id) {
    await env.DB.prepare(
      "UPDATE rules SET enabled = ?, triggers = ?, keywords = ?, media_id = ?, message = ?, button_title = ?, button_url = ?, public_reply = ?, flow = ? WHERE id = ?",
    ).bind(...values, id).run();
    return id;
  }
  const row = await env.DB.prepare(
    "INSERT INTO rules (enabled, triggers, keywords, media_id, message, button_title, button_url, public_reply, flow, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
  ).bind(...values, Date.now()).first<number>("id");
  return row!;
}
