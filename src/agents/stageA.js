import { chat, parseJsonResponse } from '../lib/llm.js';
import { log } from '../lib/logger.js';
import { loadPrompt } from '../lib/promptLoader.js';

function buildSourceContext(slice) {
  const parts = [];
  const add = (label, record) => {
    parts.push(`// === ${label}: ${record.className} ===\n${record.source}`);
  };

  add('Controller', slice.controller);
  slice.services.forEach(s => add('Service', s));
  slice.repositories.forEach(r => add('Repository', r));
  slice.entities.forEach(e => add('Entity', e));
  slice.dtos.forEach(d => add('DTO', d));

  return parts.join('\n\n');
}

export async function runStageA(moduleDescriptor, slice) {
  const { moduleId } = moduleDescriptor;
  const start = Date.now();

  const sourceCode = buildSourceContext(slice);
  const userPrompt = loadPrompt('stageA', { sourceCode, moduleId });

  let result;
  try {
    result = await chat({ userPrompt });
  } catch (err) {
    log(moduleId, {
      stage: 'A',
      action: 'understand_code',
      outcome: 'error',
      durationMs: Date.now() - start,
      metadata: { error: err.message },
    });
    throw new Error(`Stage A LLM call failed for ${moduleId}: ${err.message}`);
  }

  let summary;
  try {
    summary = parseJsonResponse(result.content, 'Stage A');
  } catch (err) {
    log(moduleId, {
      stage: 'A',
      action: 'understand_code',
      outcome: 'error',
      durationMs: Date.now() - start,
      tokenUsage: result.usage,
      metadata: { error: err.message },
    });
    throw new Error(`Stage A JSON parse failed for ${moduleId}: ${err.message}`);
  }

  const durationMs = Date.now() - start;
  log(moduleId, {
    stage: 'A',
    action: 'understand_code',
    decision: `Understood module: ${summary.modulePurpose ?? 'unknown'}. ${summary.endpoints?.length ?? 0} endpoint(s) analysed.`,
    outcome: 'success',
    durationMs,
    tokenUsage: result.usage,
    metadata: { endpointCount: summary.endpoints?.length ?? 0 },
  });

  return { summary, durationMs, tokenUsage: result.usage };
}
