function findInjectedTypes(source) {
  const types = new Set();

  // Constructor injection: public ControllerName(TypeA a, TypeB b)
  const ctorMatch = source.match(/public\s+\w+\s*\(([^)]+)\)/);
  if (ctorMatch) {
    const params = ctorMatch[1].split(',');
    for (const p of params) {
      const m = p.trim().match(/^([\w<>]+)\s+\w+/);
      if (m) types.add(m[1].replace(/<.*>/, '').trim());
    }
  }

  // Field injection: @Autowired / @Inject Type field
  const fieldRe = /@(?:Autowired|Inject)\s+(?:private\s+)?(?:final\s+)?([\w<>]+)\s+\w+/g;
  let m;
  while ((m = fieldRe.exec(source)) !== null) {
    types.add(m[1].replace(/<.*>/, '').trim());
  }

  return [...types];
}

function resolveType(simpleName, registry) {
  for (const [fqn, record] of registry) {
    if (record.className === simpleName) return record;
  }
  return null;
}

function resolveConcreteImpl(interfaceRecord, registry) {
  // Find class that implements this interface, prefer *Impl suffix
  const candidates = [];
  for (const [, record] of registry) {
    if (record.implementsInterfaces.includes(interfaceRecord.className)) {
      candidates.push(record);
    }
  }
  if (!candidates.length) return interfaceRecord;
  const impl = candidates.find(r => r.className.endsWith('Impl'));
  return impl ?? candidates[0];
}

function extractEntityFromRepo(source) {
  // JpaRepository<EntityName, IdType>
  const m = source.match(/JpaRepository\s*<\s*(\w+)\s*,/);
  return m ? m[1] : null;
}

function collectDtos(controllerSource, registry) {
  const dtos = [];
  for (const [, record] of registry) {
    if (record.kind === 'dto' && controllerSource.includes(record.className)) {
      dtos.push(record);
    }
  }
  return dtos;
}

export function buildSlice(controllerRecord, registry) {
  const services = [];
  const repositories = [];
  const entities = [];

  const injectedTypes = findInjectedTypes(controllerRecord.source);

  for (const typeName of injectedTypes) {
    let svcRecord = resolveType(typeName, registry);
    if (!svcRecord) continue;

    // Interface indirection: if no @Service annotation, find impl
    if (!svcRecord.annotations.includes('Service')) {
      svcRecord = resolveConcreteImpl(svcRecord, registry);
    }
    if (!services.some(s => s.fqn === svcRecord.fqn)) {
      services.push(svcRecord);
    }

    // Service's repository deps
    const repoTypes = findInjectedTypes(svcRecord.source);
    for (const repoTypeName of repoTypes) {
      let repoRecord = resolveType(repoTypeName, registry);
      if (!repoRecord) continue;
      if (!repoRecord.annotations.includes('Repository') && !repoRecord.extendsClass?.includes('JpaRepository')) continue;
      if (!repositories.some(r => r.fqn === repoRecord.fqn)) {
        repositories.push(repoRecord);
      }

      // Entity from repo
      const entityName = extractEntityFromRepo(repoRecord.source);
      if (entityName) {
        const entityRecord = resolveType(entityName, registry);
        if (entityRecord && !entities.some(e => e.fqn === entityRecord.fqn)) {
          entities.push(entityRecord);
        }
      }
    }
  }

  const dtos = collectDtos(controllerRecord.source, registry);

  return {
    controller: controllerRecord,
    services,
    repositories,
    entities,
    dtos,
  };
}
