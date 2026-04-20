import { runStageA } from './agents/stageA.js';
import { runStageB } from './agents/stageB.js';
import { runStageC } from './agents/stageC.js';
import { runStageD } from './agents/stageD.js';
import { runStageE } from './agents/stageE.js';

function tick(moduleId, label, durationMs, symbol, detail = '') {
  const dur = durationMs != null ? ` (${(durationMs / 1000).toFixed(1)}s)` : '';
  console.log(`[${moduleId}] ${label.padEnd(48)} ${symbol}${dur}${detail ? ' — ' + detail : ''}`);
}

export async function runModule(moduleDescriptor, slice, options = {}) {
  const { moduleId } = moduleDescriptor;
  const { preflightPassed = true } = options;
  const stageDurations = {};
  const tokenUsages = {};

  let status = 'UNKNOWN';
  let summaryPath = null;
  let testFilePath = null;
  const errors = [];

  let summary, testPlan, javaSource, testMethodCount;

  // Stage A
  console.log(`[${moduleId}] Stage A: Understanding code...`);
  try {
    const a = await runStageA(moduleDescriptor, slice);
    summary = a.summary;
    stageDurations.A = a.durationMs;
    tokenUsages.A = a.tokenUsage;
    tick(moduleId, 'Stage A: Understanding code', a.durationMs, '✓');
  } catch (err) {
    tick(moduleId, 'Stage A: Understanding code', null, '✗', err.message);
    errors.push(err.message);
    return { moduleId, status: 'FAILED_A', summaryPath, testFilePath, errors };
  }

  // Stage B
  console.log(`[${moduleId}] Stage B: Designing test cases...`);
  try {
    const b = await runStageB(moduleDescriptor, summary);
    testPlan = b.testPlan;
    stageDurations.B = b.durationMs;
    tokenUsages.B = b.tokenUsage;
    tick(moduleId, `Stage B: Designing ${testPlan.length} test cases`, b.durationMs, '✓');
  } catch (err) {
    tick(moduleId, 'Stage B: Designing test cases', null, '✗', err.message);
    errors.push(err.message);
    return { moduleId, status: 'FAILED_B', summaryPath, testFilePath, errors };
  }

  // Stage C
  console.log(`[${moduleId}] Stage C: Writing @SpringBootTest...`);
  try {
    const c = await runStageC(moduleDescriptor, slice, testPlan);
    javaSource = c.javaSource;
    testMethodCount = c.testMethodCount;
    stageDurations.C = c.durationMs;
    tokenUsages.C = c.tokenUsage;
    tick(moduleId, 'Stage C: Writing @SpringBootTest', c.durationMs, '✓');
  } catch (err) {
    tick(moduleId, 'Stage C: Writing @SpringBootTest', null, '✗', err.message);
    errors.push(err.message);
    return { moduleId, status: 'FAILED_C', summaryPath, testFilePath, errors };
  }

  // Stage D — progress printed inside stageD itself
  let stageDResult;
  const dStart = Date.now();
  try {
    stageDResult = await runStageD(moduleDescriptor, javaSource, { preflightPassed });
    stageDurations.D = Date.now() - dStart;
    testFilePath = stageDResult.finalPath;
  } catch (err) {
    tick(moduleId, 'Stage D: Compile/validate', null, '✗', err.message);
    errors.push(err.message);
    stageDResult = { status: 'FAILED_D', attempts: 0, finalPath: null };
    stageDurations.D = Date.now() - dStart;
  }

  // Stage E
  console.log(`[${moduleId}] Stage E: Summarizing...`);
  try {
    const e = await runStageE(moduleDescriptor, {
      summary,
      testPlan,
      testMethodCount,
      stageDResult,
      stageDurations,
      tokenUsages,
    });
    stageDurations.E = e.durationMs;
    tokenUsages.E = e.tokenUsage;
    summaryPath = e.summaryPath;
    tick(moduleId, 'Stage E: Summarizing', e.durationMs, '✓');
  } catch (err) {
    tick(moduleId, 'Stage E: Summarizing', null, '✗', err.message);
    errors.push(err.message);
  }

  status = stageDResult.status === 'PASSED' ? 'PASSED' :
           stageDResult.status === 'SKIPPED_COMPILATION' ? 'SKIPPED_COMPILATION' : 'FAILED_VALIDATION';

  console.log(`[${moduleId}] Done — ${testMethodCount}/${testPlan.length} test cases, ${stageDResult.status} compilation`);

  return { moduleId, status, summaryPath, testFilePath, errors };
}
