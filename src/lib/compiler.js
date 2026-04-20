import { execFile } from 'child_process';
import { promisify } from 'util';
import { resolve } from 'path';
import { getConfig } from './config.js';

const execFileAsync = promisify(execFile);

const ERROR_TYPES = {
  'cannot find symbol': 'undefined_symbol',
  'package .* does not exist': 'missing_import',
  'incompatible types': 'type_mismatch',
  'annotation .* not applicable': 'missing_annotation',
  ';': 'syntax_error',
};

export function parseCompilerErrors(output) {
  const errors = [];
  const lineRegex = /\[ERROR\].*?:(\[(\d+),(\d+)\])?\s*error:\s*(.+)/g;
  let match;
  while ((match = lineRegex.exec(output)) !== null) {
    const line = match[2] ? parseInt(match[2]) : null;
    const col = match[3] ? parseInt(match[3]) : null;
    const message = match[4].trim();

    let type = 'other';
    for (const [pattern, t] of Object.entries(ERROR_TYPES)) {
      if (new RegExp(pattern).test(message)) {
        type = t;
        break;
      }
    }

    errors.push({ line, col, message, type });
  }
  return errors;
}

export async function runMvnTestCompile(cwd) {
  const start = Date.now();
  try {
    const { stdout, stderr } = await execFileAsync(
      'mvn',
      ['test-compile', '-q', '--no-transfer-progress'],
      { cwd: resolve(cwd) }
    );
    return {
      success: true,
      output: stdout + stderr,
      errors: [],
      durationMs: Date.now() - start,
    };
  } catch (err) {
    const output = (err.stdout ?? '') + (err.stderr ?? '');
    return {
      success: false,
      output,
      errors: parseCompilerErrors(output),
      durationMs: Date.now() - start,
    };
  }
}
