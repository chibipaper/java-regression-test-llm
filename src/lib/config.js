import { readFileSync } from 'fs';
import { resolve } from 'path';

let _config = null;

export function loadConfig(configPath = './config.json') {
  if (_config) return _config;

  const absPath = resolve(configPath);
  let raw;
  try {
    raw = readFileSync(absPath, 'utf8');
  } catch {
    throw new Error(`Cannot read config file at ${absPath}. Copy config.example.json → config.json and fill in your values.`);
  }

  let cfg;
  try {
    cfg = JSON.parse(raw);
  } catch (e) {
    throw new Error(`config.json is not valid JSON: ${e.message}`);
  }

  const required = [
    ['llm.baseUrl', cfg?.llm?.baseUrl],
    ['llm.apiKey', cfg?.llm?.apiKey],
    ['llm.model', cfg?.llm?.model],
    ['codebase.sourceDir', cfg?.codebase?.sourceDir],
    ['output.outputDir', cfg?.output?.outputDir],
  ];

  for (const [field, value] of required) {
    if (!value) throw new Error(`config.json missing required field: ${field}`);
  }

  cfg.pipeline = {
    maxSelfHealingAttempts: 3,
    stageTimeoutMs: 120000,
    enableCompilationValidation: true,
    ...cfg.pipeline,
  };

  _config = cfg;
  return cfg;
}

export function getConfig() {
  if (!_config) throw new Error('Config not loaded. Call loadConfig() first.');
  return _config;
}

export function maskApiKey(cfg) {
  return {
    ...cfg,
    llm: { ...cfg.llm, apiKey: 'sk-***' },
  };
}
