import { readdirSync, readFileSync, statSync } from 'fs';
import { resolve, relative, extname, basename, dirname } from 'path';

function walkJavaFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir)) {
    const full = resolve(dir, entry);
    if (statSync(full).isDirectory()) {
      results.push(...walkJavaFiles(full));
    } else if (extname(entry) === '.java') {
      results.push(full);
    }
  }
  return results;
}

function extractAnnotations(source) {
  const annotations = [];
  const re = /@(\w+)/g;
  let m;
  while ((m = re.exec(source)) !== null) {
    annotations.push(m[1]);
  }
  return [...new Set(annotations)];
}

function extractPackage(source) {
  const m = source.match(/^\s*package\s+([\w.]+)\s*;/m);
  return m ? m[1] : '';
}

function extractClassName(source) {
  const m = source.match(/(?:public\s+)?(?:abstract\s+)?(?:class|interface|enum)\s+(\w+)/);
  return m ? m[1] : '';
}

function extractImplements(source) {
  const m = source.match(/\bimplements\s+([\w\s,<>]+?)(?:\{|extends)/);
  if (!m) return [];
  return m[1].split(',').map(s => s.trim().replace(/<.*>/, '').trim()).filter(Boolean);
}

function extractExtends(source) {
  const m = source.match(/\bextends\s+([\w<>, ]+?)(?:\s+implements|\s*\{)/);
  return m ? m[1].trim() : null;
}

function classifyFile(source, filePath, pkg) {
  const name = basename(filePath, '.java');
  const annotations = extractAnnotations(source);

  if (annotations.includes('RestController') || annotations.includes('Controller')) return 'controller';
  if (annotations.includes('Service')) return 'service';
  if (annotations.includes('Repository')) return 'repository';
  if (annotations.includes('Entity')) return 'entity';

  const pkgParts = pkg.split('.');
  const inDtoPackage = ['dto', 'request', 'response'].some(p => pkgParts.includes(p));
  const isDtoName = /(?:Request|Response|Dto)$/.test(name);
  if (inDtoPackage || isDtoName) return 'dto';

  return 'other';
}

export function parseSpringBootProject(sourceDir) {
  const files = walkJavaFiles(resolve(sourceDir, 'src/main/java'));
  const registry = new Map();

  for (const filePath of files) {
    const source = readFileSync(filePath, 'utf8');
    const pkg = extractPackage(source);
    const className = extractClassName(source);
    if (!className) continue;

    const fqn = pkg ? `${pkg}.${className}` : className;
    const annotations = extractAnnotations(source);
    const implementsInterfaces = extractImplements(source);
    const extendsClass = extractExtends(source);
    const kind = classifyFile(source, filePath, pkg);

    registry.set(fqn, {
      fqn,
      className,
      pkg,
      filePath,
      kind,
      annotations,
      implementsInterfaces,
      extendsClass,
      source,
    });
  }

  return registry;
}
