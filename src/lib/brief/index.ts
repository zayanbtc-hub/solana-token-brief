import "server-only";
import type { Brief, Facts } from "../types";
import { anthropicWriter, openAIWriter } from "./llm";
import { rulesWriter } from "./rules";
import type { BriefWriter } from "./writer";

/**
 * Pick the brief writer. Set OPENAI_API_KEY or ANTHROPIC_API_KEY to switch on the
 * LLM writer; with neither, the deterministic rules writer is used.
 */
export function getWriter(): BriefWriter {
  if (process.env.OPENAI_API_KEY) return openAIWriter(process.env.OPENAI_API_KEY);
  if (process.env.ANTHROPIC_API_KEY) return anthropicWriter(process.env.ANTHROPIC_API_KEY);
  return rulesWriter;
}

export async function writeBrief(facts: Facts): Promise<Brief> {
  const writer = getWriter();
  if (writer === rulesWriter) return rulesWriter.write(facts);
  try {
    return await writer.write(facts);
  } catch (e) {
    console.warn(`[brief] ${writer.name} failed, falling back to rules:`, (e as Error).message);
    const b = await rulesWriter.write(facts);
    return { ...b, writer: `${b.writer} (fallback from ${writer.name})` };
  }
}
