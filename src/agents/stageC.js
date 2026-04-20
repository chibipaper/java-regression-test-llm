import { chat } from '../lib/llm.js';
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

export async function runStageC(moduleDescriptor, slice, testPlan) {
  const { moduleId } = moduleDescriptor;
  const start = Date.now();

  const sourceCode = buildSourceContext(slice);
  const testPlanJson = JSON.stringify(testPlan, null, 2);
  const userPrompt = loadPrompt('stageC', { sourceCode, testPlanJson, moduleId });

  let result;
  try {
    result = await chat({ userPrompt });
  } catch (err) {
    log(moduleId, {
      stage: 'C',
      action: 'write_tests',
      outcome: 'error',
      durationMs: Date.now() - start,
      metadata: { error: err.message },
    });
    throw new Error(`Stage C LLM call failed for ${moduleId}: ${err.message}`);
  }

  // LLM returns raw Java; strip accidental markdown fences
  let javaSource = result.content.trim();
  const fenceMatch = javaSource.match(/^```(?:java)?\s*([\s\S]*?)```\s*$/);
  if (fenceMatch) javaSource = fenceMatch[1].trim();

  // Count test methods in generated source
  const testMethodCount = (javaSource.match(/@Test/g) ?? []).length;

  const durationMs = Date.now() - start;
  log(moduleId, {
    stage: 'C',
    action: 'write_tests',
    decision: `Generated ${testMethodCount} @Test method(s) from ${testPlan.length} planned test case(s). ${testPlan.length - testMethodCount} skipped.`,
    outcome: 'success',
    durationMs,
    tokenUsage: result.usage,
    metadata: { planned: testPlan.length, generated: testMethodCount },
  });

  return { javaSource, testMethodCount, durationMs, tokenUsage: result.usage };
}
