#!/usr/bin/env node
import { program } from 'commander';
import { loadConfig, maskApiKey } from './src/lib/config.js';
import { parseSpringBootProject } from './src/parser/springBootParser.js';
import { buildSlice } from './src/parser/sliceBuilder.js';
import { runPlanner } from './src/agents/planner.js';
import { runMvnTestCompile } from './src/lib/compiler.js';
import { runModule } from './src/pipeline.js';
import { resolve } from 'path';

program
  .option('--module <name>', 'Run pipeline for one controller')
  .option('--all', 'Run planner then all controllers sequentially')
  .option('--plan', 'Run planner only, print manifest, exit')
  .option('--preflight', 'Run pre-flight compile check only')
  .option('--config <path>', 'Path to config.json', './config.json')
  .parse();

const opts = program.opts();

async function main() {
  const cfg = loadConfig(opts.config);
  const masked = maskApiKey(cfg);
  console.log(`Model: ${cfg.llm.model} @ ${cfg.llm.baseUrl}`);

  if (opts.preflight) {
    console.log('Running pre-flight compile check...');
    const result = await runMvnTestCompile(cfg.codebase.sourceDir);
    if (result.success) {
      console.log('Pre-flight: PASSED');
    } else {
      console.error('Pre-flight: FAILED');
      console.error(result.output);
    }
    process.exit(result.success ? 0 : 1);
  }

  const registry = parseSpringBootProject(cfg.codebase.sourceDir);
  console.log(`Parsed ${registry.size} Java files from ${cfg.codebase.sourceDir}`);

  const manifest = await runPlanner(registry);
  console.log(`Planner: ${manifest.length} controller(s) discovered`);

  if (opts.plan) {
    console.log(JSON.stringify(manifest.map(({ _slice, ...m }) => m), null, 2));
    process.exit(0);
  }

  // Pre-flight
  console.log('Running pre-flight compile check...');
  const preflight = await runMvnTestCompile(cfg.codebase.sourceDir);
  let preflightPassed = preflight.success;
  if (!preflightPassed) {
    console.warn('WARNING: Pre-flight compile failed. Compilation validation will be skipped for all modules.');
    console.warn(preflight.output.slice(0, 1000));
  } else {
    console.log('Pre-flight: PASSED');
  }

  let modulesToRun = [];
  if (opts.module) {
    const found = manifest.find(m => m.moduleId === opts.module);
    if (!found) {
      console.error(`Module "${opts.module}" not found. Available: ${manifest.map(m => m.moduleId).join(', ')}`);
      process.exit(1);
    }
    modulesToRun = [found];
  } else if (opts.all) {
    modulesToRun = manifest;
  } else {
    program.help();
  }

  const results = [];
  for (const descriptor of modulesToRun) {
    const slice = descriptor._slice ?? buildSlice(
      registry.get(descriptor.controllerFqn),
      registry
    );
    const result = await runModule(descriptor, slice, { preflightPassed });
    results.push(result);
  }

  // Final summary table
  console.log('\n── Final Summary ──────────────────────────────');
  console.log('Module'.padEnd(30) + 'Status');
  console.log('─'.repeat(50));
  for (const r of results) {
    console.log(r.moduleId.padEnd(30) + r.status);
    if (r.errors.length > 0) {
      for (const e of r.errors) console.log('  ' + e);
    }
  }
  console.log('─'.repeat(50));

  const anyFailed = results.some(r => r.status.startsWith('FAILED'));
  process.exit(anyFailed ? 1 : 0);
}

main().catch(err => {
  console.error('Fatal error:', err.message);
  process.exit(1);
});
