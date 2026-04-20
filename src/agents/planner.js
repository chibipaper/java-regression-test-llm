import { writeFileSync, mkdirSync } from 'fs';
import { resolve } from 'path';
import { getConfig } from '../lib/config.js';
import { log } from '../lib/logger.js';
import { buildSlice } from '../parser/sliceBuilder.js';

function extractEndpoints(source) {
  const endpoints = [];

  // Class-level base path
  const classPathMatch = source.match(/@RequestMapping\s*\(\s*["']([^"']*)['"]\s*\)/);
  const basePath = classPathMatch ? classPathMatch[1] : '';

  const httpMethodMap = {
    GetMapping: 'GET',
    PostMapping: 'POST',
    PutMapping: 'PUT',
    DeleteMapping: 'DELETE',
    PatchMapping: 'PATCH',
  };

  const lines = source.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const mMapping = line.match(/@(GetMapping|PostMapping|PutMapping|DeleteMapping|PatchMapping)\s*(?:\(\s*(?:value\s*=\s*)?["']([^"']*)['"]\s*\))?/);
    if (!mMapping) continue;

    const annotationName = mMapping[1];
    const subPath = mMapping[2] ?? '';

    let handlerMethod = '';
    for (let j = i + 1; j < Math.min(i + 6, lines.length); j++) {
      const mHandler = lines[j].match(/public\s+\S+\s+(\w+)\s*\(/);
      if (mHandler) {
        handlerMethod = mHandler[1];
        break;
      }
    }

    endpoints.push({
      method: httpMethodMap[annotationName],
      path: basePath + subPath,
      handlerMethod,
    });
  }
  return endpoints;
}

export async function runPlanner(registry) {
  const cfg = getConfig();
  const outputDir = resolve(cfg.output.outputDir);
  mkdirSync(outputDir, { recursive: true });

  const manifest = [];

  for (const [fqn, record] of registry) {
    if (record.kind !== 'controller') continue;

    const slice = buildSlice(record, registry);
    const endpoints = extractEndpoints(record.source);
    const sliceFiles = [
      record.filePath,
      ...slice.services.map(s => s.filePath),
      ...slice.repositories.map(r => r.filePath),
      ...slice.entities.map(e => e.filePath),
      ...slice.dtos.map(d => d.filePath),
    ].map(p => p.split('/').pop());

    const moduleId = record.className;

    const descriptor = {
      moduleId,
      controllerFqn: fqn,
      controllerPath: record.filePath,
      endpoints,
      sliceFiles: [...new Set(sliceFiles)],
      _slice: slice,
    };

    manifest.push(descriptor);
  }

  const manifestPath = resolve(outputDir, 'manifest.json');
  const manifestPublic = manifest.map(({ _slice, ...rest }) => rest);
  writeFileSync(manifestPath, JSON.stringify(manifestPublic, null, 2), 'utf8');

  // Log to decisions for first controller found (use 'planner' as moduleId)
  if (manifest.length > 0) {
    log('planner', {
      stage: 'planner',
      action: 'write_manifest',
      decision: `Discovered ${manifest.length} controller(s): ${manifest.map(m => m.moduleId).join(', ')}`,
      outcome: 'success',
      durationMs: 0,
      metadata: { manifestPath, moduleCount: manifest.length },
    });
  }

  return manifest;
}
