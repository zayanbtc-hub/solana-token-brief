import "server-only";
import type { Brief, Facts } from "../types";
import { anthropicWriter, openAIWriter } from "./llm";
import { rulesWriter } from "./rules";
import type { BriefWriter } from "./writer";

/**
 * Pick the brief writer.
 *
 * Netlify AI Gateway injects OPENAI_API_KEY / ANTHROPIC_API_KEY (plus base URLs)
 * into functions automatically, so a key alone does not mean someone chose an LLM.
 * The LLM writer is opt-in: set BRIEF_LLM=openai or BRIEF_LLM=anthropic.
 * Otherwise the deterministic rules writer is used.
 */
export function getWriter(): BriefWriter {
  const choice = (process.env.BRIEF_LLM ?? "").trim().toLowerCase();
  if (choice === "openai" && process.env.OPENAI_API_KEY) {
    const model = process.env.OPENAI_MODEL || "gpt-4o-mini";
    return openAIWriter(process.env.OPENAI_API_KEY, model, llmLabel("openai", model, process.env.OPENAI_BASE_URL));
  }
  if (choice === "anthropic" && process.env.ANTHROPIC_API_KEY) {
    const model = process.env.ANTHROPIC_MODEL || "claude-3-5-haiku-latest";
    return anthropicWriter(process.env.ANTHROPIC_API_KEY, model, llmLabel("anthropic", model, process.env.ANTHROPIC_BASE_URL));
  }
  return rulesWriter;
}

/** Clean label shown in the UI, e.g. "gpt-4o-mini via Netlify AI Gateway". */
function llmLabel(provider: "openai" | "anthropic", model: string, baseUrl: string | undefined): string {
  const viaGateway = Boolean(baseUrl && /\.netlify\//.test(baseUrl));
  if (viaGateway) return `${model} via Netlify AI Gateway`;
  return provider === "openai" ? `${model} (OpenAI)` : `${model} (Anthropic)`;
}

export async function writeBrief(facts: Facts): Promise<Brief> {
  const writer = getWriter();
  if (writer === rulesWriter) return rulesWriter.write(facts);
  try {
    return await writer.write(facts);
  } catch (e) {
    console.warn(`[brief] ${writer.name} failed, falling back to rules:`, (e as Error).message);
    const b = await rulesWriter.write(facts);
    // Show plain "rules-v1" in the UI; the fallback reason is only logged server-side.
    return b;
  }
}
