import { appendFileSync, mkdirSync } from 'fs';
import { resolve, dirname } from 'path';
import { getConfig } from './config.js';

function decisionsPath(moduleId) {
  const cfg = getConfig();
  const dir = resolve(cfg.output.outputDir, 'decisions');
  mkdirSync(dir, { recursive: true });
  return resolve(dir, `${moduleId}.jsonl`);
}

export function log(moduleId, entry) {
  const line = JSON.stringify({
    timestamp: new Date().toISOString(),
    moduleId,
    ...entry,
  });
  appendFileSync(decisionsPath(moduleId), line + '\n', 'utf8');
}
