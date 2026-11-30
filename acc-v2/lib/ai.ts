// The only file that talks to Claude. Everything else asks for a list of short texts
// and gets [] back when AI is off or the call fails, so the app works without a key.

import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

const DEFAULT_MODEL = "claude-opus-5-5";
const MAX_TOKENS = 16000;
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

const OptionList = z.object({ options: z.array(z.string()) });

export interface ListRequest {
  system: string;
  prompt: string;
  count: number;
}

type ListGenerator = (input: ListRequest) => Promise<string[]>;

let fake: ListGenerator | null = null;
let client: Anthropic | null = null;

function hasCredentials(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}

function modelName(): string {
  return process.env.ACC_AI_MODEL || DEFAULT_MODEL;
}

function getClient(): Anthropic {
  client ??= new Anthropic();
  return client;
}

export function aiStatus(): { on: boolean; model: string } {
  return { on: fake !== null || hasCredentials(), model: modelName() };
}

export function setAiForTests(next: ListGenerator | null): void {
  fake = next;
}

export async function generateList(input: ListRequest): Promise<string[]> {
  if (!aiStatus().on || input.count < 1) return [];
  try {
    const options = await (fake ?? askClaude)(input);
    return tidy(options, input.count);
  } catch (error) {
    console.error(`ACC AI: no drafts (${describeError(error)}).`);
    return [];
  }
}

function tidy(options: string[], count: number): string[] {
  return options
    .map((option) => option.trim())
    .filter((option) => option.length > 0)
    .slice(0, count);
}

async function askClaude({ system, prompt, count }: ListRequest): Promise<string[]> {
  const response = await getClient().beta.messages.parse({
    model: modelName(),
    max_tokens: MAX_TOKENS,
    betas: [FALLBACK_BETA],
    fallbacks: "default",
    system,
    messages: [{ role: "user", content: `${prompt}\n\nWrite ${count} different options.` }],
    output_config: { effort: "low", format: betaZodOutputFormat(OptionList) },
  });
  if (response.stop_reason === "refusal") return [];
  return response.parsed_output?.options ?? [];
}

/** Short and safe to log: status and class only, never request details. */
function describeError(error: unknown): string {
  if (error instanceof Anthropic.AuthenticationError) return "the API key was not accepted";
  if (error instanceof Anthropic.RateLimitError) return "rate limited, try again in a minute";
  if (error instanceof Anthropic.APIError) return `API error ${error.status ?? "with no status"}`;
  return error instanceof Error ? error.name : "unknown error";
}
