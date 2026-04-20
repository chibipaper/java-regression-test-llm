import { writeFileSync, mkdirSync, unlinkSync, existsSync } from 'fs';
import { resolve } from 'path';
import { chat } from '../lib/llm.js';
import { log } from '../lib/logger.js';
import { loadPrompt } from '../lib/promptLoader.js';
import { runMvnTestCompile } from '../lib/compiler.js';
import { getConfig } from '../lib/config.js';

function extractPackageFromSource(source) {
  const m = source.match(/^\s*package\s+([\w.]+)\s*;/m);
  return m ? m[1] : '';
}

function extractClassNameFromSource(source) {
  const m = source.match(/public\s+class\s+(\w+)/);
  return m ? m[1] : 'GeneratedTest';
}

function packageToPath(pkg) {
  return pkg.replace(/\./g, '/');
}

function progress(moduleId, label) {
  process.stdout.write(`[${moduleId}] ${label}\n`);
}

export async function runStageD(moduleDescriptor, javaSource, { preflightPassed }) {
  const { moduleId } = moduleDescriptor;
  const cfg = getConfig();
  const maxAttempts = cfg.pipeline.maxSelfHealingAttempts;
  const enableCompile = cfg.pipeline.enableCompilationValidation;

  const stagingDir = resolve(cfg.output.outputDir, 'staging', moduleId);
  mkdirSync(stagingDir, { recursive: true });

  const className = extractClassNameFromSource(javaSource);
  const stagingFile = resolve(stagingDir, `${className}.java`);
  writeFileSync(stagingFile, javaSource, 'utf8');

  if (!enableCompile || !preflightPassed) {
    const status = 'SKIPPED_COMPILATION';
    progress(moduleId, `Stage D: Skipping compilation (preflightPassed=${preflightPassed}, enableCompile=${enableCompile})`);
    log(moduleId, {
      stage: 'D',
      action: 'skip_compile',
      decision: 'Compilation validation disabled or preflight failed.',
      outcome: status,
      durationMs: 0,
      metadata: { preflightPassed, enableCompile },
    });
    return { status, attempts: 0, finalPath: stagingFile };
  }

  const pkg = extractPackageFromSource(javaSource);
  const destDir = resolve(cfg.codebase.sourceDir, 'src/test/java', packageToPath(pkg));
  const destFile = resolve(destDir, `${className}.java`);

  let currentSource = javaSource;
  let attempts = 0;

  for (let i = 0; i < maxAttempts; i++) {
    attempts = i + 1;

    // Self-review on first iteration
    if (i === 0) {
      progress(moduleId, `Stage D: Self-review (attempt ${attempts}/${maxAttempts})...`);
      const reviewStart = Date.now();
      const reviewPrompt = loadPrompt('stageD-review', { javaSource: currentSource, moduleId });
      let reviewResult;
      try {
        reviewResult = await chat({ userPrompt: reviewPrompt });
      } catch (err) {
        log(moduleId, {
          stage: 'D', iteration: attempts, action: 'self_review',
          outcome: 'error', durationMs: Date.now() - reviewStart,
          metadata: { error: err.message },
        });
      }

      if (reviewResult) {
        const reviewText = reviewResult.content.trim();
        const isPASS = /^PASS/i.test(reviewText);
        log(moduleId, {
          stage: 'D', iteration: attempts, action: 'self_review',
          decision: isPASS ? 'Review: PASS' : `Issues: ${reviewText.slice(0, 200)}`,
          outcome: isPASS ? 'pass' : 'issues_found',
          durationMs: Date.now() - reviewStart,
          tokenUsage: reviewResult.usage,
        });

        if (!isPASS) {
          const fixStart = Date.now();
          const fixPrompt = loadPrompt('stageD-fix', {
            javaSource: currentSource, issues: reviewText, errors: '[]', moduleId,
          });
          try {
            const fixResult = await chat({ userPrompt: fixPrompt });
            let fixed = fixResult.content.trim();
            const fence = fixed.match(/^```(?:java)?\s*([\s\S]*?)```\s*$/);
            if (fence) fixed = fence[1].trim();
            currentSource = fixed;
            writeFileSync(stagingFile, currentSource, 'utf8');
            log(moduleId, {
              stage: 'D', iteration: attempts, action: 'review_fix',
              decision: 'Applied review fix.', outcome: 'applied',
              durationMs: Date.now() - fixStart, tokenUsage: fixResult.usage,
            });
          } catch (err) {
            log(moduleId, {
              stage: 'D', iteration: attempts, action: 'review_fix',
              outcome: 'error', durationMs: Date.now() - fixStart,
              metadata: { error: err.message },
            });
          }
        }
      }
    }

    // Compile
    progress(moduleId, `Stage D: Compiling (attempt ${attempts}/${maxAttempts})...`);
    mkdirSync(destDir, { recursive: true });
    writeFileSync(destFile, currentSource, 'utf8');

    const compileResult = await runMvnTestCompile(cfg.codebase.sourceDir);

    log(moduleId, {
      stage: 'D', iteration: attempts, action: 'compile',
      errors: compileResult.errors,
      outcome: compileResult.success ? 'passed' : 'failed',
      durationMs: compileResult.durationMs,
    });

    if (compileResult.success) {
      process.stdout.write(`[${moduleId}] Stage D: Compiling (attempt ${attempts}/${maxAttempts})... ✓ (${(compileResult.durationMs / 1000).toFixed(1)}s)\n`);
      return { status: 'PASSED', attempts, finalPath: destFile };
    }

    const errCount = compileResult.errors.length;
    process.stdout.write(`[${moduleId}] Stage D: Compiling (attempt ${attempts}/${maxAttempts})... ✗ — ${errCount} error(s)\n`);

    if (i < maxAttempts - 1) {
      progress(moduleId, `Stage D: Self-healing (attempt ${attempts + 1}/${maxAttempts})...`);
      const fixStart = Date.now();
      const errorsJson = JSON.stringify(compileResult.errors, null, 2);
      const fixPrompt = loadPrompt('stageD-fix', {
        javaSource: currentSource, issues: '', errors: errorsJson, moduleId,
      });
      try {
        const fixResult = await chat({ userPrompt: fixPrompt });
        let fixed = fixResult.content.trim();
        const fence = fixed.match(/^```(?:java)?\s*([\s\S]*?)```\s*$/);
        if (fence) fixed = fence[1].trim();
        currentSource = fixed;
        writeFileSync(stagingFile, currentSource, 'utf8');
        log(moduleId, {
          stage: 'D', iteration: attempts, action: 'compiler_fix',
          decision: `Applied fix for ${errCount} error(s).`, outcome: 'applied',
          durationMs: Date.now() - fixStart, tokenUsage: fixResult.usage,
        });
        process.stdout.write(`[${moduleId}] Stage D: Self-healing (attempt ${attempts + 1}/${maxAttempts})... ✓ (${((Date.now() - fixStart) / 1000).toFixed(1)}s)\n`);
      } catch (err) {
        log(moduleId, {
          stage: 'D', iteration: attempts, action: 'compiler_fix',
          outcome: 'error', durationMs: Date.now() - fixStart,
          metadata: { error: err.message },
        });
      }
    }
  }

  // All attempts exhausted
  if (existsSync(destFile)) {
    try { unlinkSync(destFile); } catch {}
  }
  writeFileSync(resolve(stagingDir, 'failed_attempt.java'), currentSource, 'utf8');

  return { status: 'FAILED_VALIDATION', attempts, finalPath: null };
}
