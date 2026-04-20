import { writeFileSync, mkdirSync } from 'fs';
import { resolve } from 'path';
import { chat } from '../lib/llm.js';
import { log } from '../lib/logger.js';
import { loadPrompt } from '../lib/promptLoader.js';
import { getConfig } from '../lib/config.js';

export async function runStageE(moduleDescriptor, { summary, testPlan, testMethodCount, stageDResult, stageDurations, tokenUsages }) {
  const { moduleId } = moduleDescriptor;
  const cfg = getConfig();
  const start = Date.now();

  const contextJson = JSON.stringify({
    moduleId,
    summary,
    testPlanCount: testPlan.length,
    testMethodCount,
    stageDResult,
  }, null, 2);

  const userPrompt = loadPrompt('stageE', { contextJson, moduleId });

  let llmSummary = '';
  let llmUsage = { input_tokens: 0, output_tokens: 0 };
  try {
    const result = await chat({ userPrompt });
    llmSummary = result.content.trim();
    llmUsage = result.usage;
  } catch (err) {
    log(moduleId, {
      stage: 'E',
      action: 'summarize',
      outcome: 'error',
      durationMs: Date.now() - start,
      metadata: { error: err.message },
    });
    llmSummary = 'Summary unavailable due to LLM error.';
  }

  const durationMs = Date.now() - start;

  // Compute gaps
  const plannedNames = testPlan.map(t => t.testName ?? '');
  const endpointsInPlan = new Set(testPlan.map(t => `${t.endpoint?.method} ${t.endpoint?.path}`));
  const allEndpoints = (summary?.endpoints ?? []).map(e => `${e.method} ${e.path}`);
  const knownGaps = allEndpoints.filter(ep => !endpointsInPlan.has(ep)).map(ep => `${ep} — not covered in test plan`);

  const totalEndpoints = summary?.endpoints?.length ?? 0;
  const coveredEndpoints = allEndpoints.filter(ep => endpointsInPlan.has(ep)).length;
  const estimatedCoverage = totalEndpoints > 0 ? `${Math.round((coveredEndpoints / totalEndpoints) * 100)}%` : 'unknown';

  const totalDurationMs = Object.values(stageDurations).reduce((a, b) => a + b, 0);

  const summaryDoc = {
    moduleId,
    timestamp: new Date().toISOString(),
    endpoints: { total: totalEndpoints, covered: coveredEndpoints },
    testCases: {
      designed: testPlan.length,
      generated: testMethodCount,
      compilationStatus: stageDResult.status,
      selfHealingIterations: stageDResult.attempts,
    },
    estimatedCoverage,
    knownGaps,
    metrics: {
      totalDurationMs,
      stageBreakdown: stageDurations,
      tokenUsage: Object.fromEntries(
        Object.entries(tokenUsages).map(([k, v]) => [k, { input: v?.input_tokens ?? 0, output: v?.output_tokens ?? 0 }])
      ),
    },
    llmSummary,
  };

  const summariesDir = resolve(cfg.output.outputDir, 'summaries');
  mkdirSync(summariesDir, { recursive: true });
  const summaryPath = resolve(summariesDir, `${moduleId}-summary.json`);
  writeFileSync(summaryPath, JSON.stringify(summaryDoc, null, 2), 'utf8');

  log(moduleId, {
    stage: 'E',
    action: 'summarize',
    decision: `Summary written. ${testMethodCount}/${testPlan.length} tests generated. Status: ${stageDResult.status}.`,
    outcome: 'success',
    durationMs,
    tokenUsage: llmUsage,
    metadata: { summaryPath },
  });

  return { summaryDoc, summaryPath, durationMs, tokenUsage: llmUsage };
}
