import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const promptsDir = resolve(__dirname, '../../prompts');

export function loadPrompt(name, variables = {}) {
  const path = resolve(promptsDir, `${name}.md`);
  let template;
  try {
    template = readFileSync(path, 'utf8');
  } catch {
    throw new Error(`Prompt template not found: ${path}`);
  }

  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    if (key in variables) return variables[key];
    return `{{${key}}}`;
  });
}
