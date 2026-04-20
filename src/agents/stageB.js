import { chat, parseJsonResponse } from '../lib/llm.js';
import { log } from '../lib/logger.js';
import { loadPrompt } from '../lib/promptLoader.js';

const SYSTEM_PROMPT = `You are a senior QA engineer specialising in Spring Boot integration testing. Your job is to design test cases that maximally cover this module — happy paths, error scenarios, boundary conditions, and auth edge cases. Think about what could go wrong, not just what should go right.`;

export async function runStageB(moduleDescriptor, summary) {
  const { moduleId } = moduleDescriptor;
  const start = Date.now();

  const summaryJson = JSON.stringify(summary, null, 2);
  const userPrompt = loadPrompt('stageB', { summaryJson, moduleId });

  let result;
  try {
    result = await chat({ systemPrompt: SYSTEM_PROMPT, userPrompt });
  } catch (err) {
    log(moduleId, {
      stage: 'B',
      action: 'design_tests',
      outcome: 'error',
      durationMs: Date.now() - start,
      metadata: { error: err.message },
    });
    throw new Error(`Stage B LLM call failed for ${moduleId}: ${err.message}`);
  }

  let testPlan;
  try {
    testPlan = parseJsonResponse(result.content, 'Stage B');
    if (!Array.isArray(testPlan)) {
      testPlan = testPlan.tests ?? testPlan.testCases ?? [];
    }
  } catch (err) {
    log(moduleId, {
      stage: 'B',
      action: 'design_tests',
      outcome: 'error',
      durationMs: Date.now() - start,
      tokenUsage: result.usage,
      metadata: { error: err.message },
    });
    throw new Error(`Stage B JSON parse failed for ${moduleId}: ${err.message}`);
  }

  const durationMs = Date.now() - start;
  log(moduleId, {
    stage: 'B',
    action: 'design_tests',
    decision: `Designed ${testPlan.length} test case(s).`,
    outcome: 'success',
    durationMs,
    tokenUsage: result.usage,
    metadata: { testCaseCount: testPlan.length },
  });

  return { testPlan, durationMs, tokenUsage: result.usage };
}
