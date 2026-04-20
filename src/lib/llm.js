import { getConfig } from './config.js';

export async function chat({ systemPrompt, userPrompt, temperature, maxTokens }) {
  const cfg = getConfig();
  const { baseUrl, apiKey, model, temperature: cfgTemp, maxTokens: cfgMax } = cfg.llm;
  const { stageTimeoutMs } = cfg.pipeline;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), stageTimeoutMs);

  const start = Date.now();

  const messages = [];
  if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
  messages.push({ role: 'user', content: userPrompt });

  let res;
  try {
    res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: temperature ?? cfgTemp ?? 0.2,
        max_tokens: maxTokens ?? cfgMax ?? 8192,
      }),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (err.name === 'AbortError') throw new Error(`LLM request timed out after ${stageTimeoutMs}ms`);
    throw err;
  }

  clearTimeout(timer);

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`LLM API error ${res.status}: ${body}`);
  }

  const json = await res.json();
  const durationMs = Date.now() - start;
  const content = json.choices?.[0]?.message?.content ?? '';
  const usage = {
    input_tokens: json.usage?.prompt_tokens ?? 0,
    output_tokens: json.usage?.completion_tokens ?? 0,
  };

  return { content, usage, durationMs };
}

export function parseJsonResponse(content, contextLabel) {
  // Strip markdown fences if present
  let text = content.trim();
  const fenceMatch = text.match(/^```(?:json)?\s*([\s\S]*?)```\s*$/);
  if (fenceMatch) text = fenceMatch[1].trim();

  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`JSON parse failure in ${contextLabel}: ${e.message}\nRaw response:\n${content}`);
  }
}
