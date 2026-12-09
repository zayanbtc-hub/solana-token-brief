import "server-only";
import type { Brief, Facts } from "../types";
import { verdictFor } from "./rules";
import type { BriefWriter } from "./writer";

const SYSTEM = `You write short, plain-English research briefs about Solana tokens for a general crypto audience.
Rules:
- Use ONLY the facts in the JSON you are given. Never invent numbers, partners or news.
- Neutral tone. Describe risk signals. Never give financial advice, never say buy/sell/hold, never predict prices.
- Each section body: 2-4 sentences, no markdown, no bullet points.
- Return JSON only, matching: {"headline": string, "verdict_summary": string, "sections": [{"id": "what"|"liquidity"|"price"|"holders"|"safety", "title": string, "body": string}]}
- The verdict_summary must end with: "These are risk signals from public data, not a recommendation to buy or sell."`;

function compactFacts(f: Facts) {
  // Drop raw candles to keep the prompt small; keep the derived numbers.
  return {
    ...f,
    price: { ...f.price, candles: `${f.price.candles.length} daily candles`, hourly: f.price.hourly ? `${f.price.hourly.length} hourly candles` : null },
    token: { ...f.token, description: f.token.description?.slice(0, 1200) ?? null },
  };
}

function parse(text: string, f: Facts, name: string): Brief {
  const json = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  const base = verdictFor(f); // risk level always comes from the rules, never from the model
  return {
    writer: name,
    headline: String(json.headline ?? `${f.token.symbol} brief`),
    verdict: { level: base.level, label: base.label, summary: String(json.verdict_summary ?? base.summary) },
    sections: (json.sections ?? []).map((s: { id: string; title: string; body: string }) => ({
      id: String(s.id),
      title: String(s.title),
      body: String(s.body),
    })),
  };
}

export function openAIWriter(apiKey: string, model = process.env.OPENAI_MODEL || "gpt-4o-mini"): BriefWriter {
  return {
    name: `openai:${model}`,
    async write(f) {
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({
          model,
          temperature: 0.3,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: SYSTEM },
            { role: "user", content: JSON.stringify(compactFacts(f)) },
          ],
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
      const j = await res.json();
      return parse(j.choices[0].message.content, f, this.name);
    },
  };
}

export function anthropicWriter(apiKey: string, model = process.env.ANTHROPIC_MODEL || "claude-3-5-haiku-latest"): BriefWriter {
  return {
    name: `anthropic:${model}`,
    async write(f) {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({
          model,
          max_tokens: 1200,
          system: SYSTEM,
          messages: [{ role: "user", content: JSON.stringify(compactFacts(f)) }],
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) throw new Error(`Anthropic HTTP ${res.status}`);
      const j = await res.json();
      return parse(j.content[0].text, f, this.name);
    },
  };
}
