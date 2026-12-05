import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

function descendants(root: ts.Node): ts.Node[] {
  const nodes: ts.Node[] = [];
  function visit(node: ts.Node): void { nodes.push(node); ts.forEachChild(node, visit); }
  visit(root);
  return nodes;
}
const named = (node: ts.Node | undefined, name: string) => node !== undefined && ts.isIdentifier(node) && node.text === name;
function call(node: ts.Node | undefined, name: string): ts.CallExpression | undefined {
  return node && ts.isCallExpression(node) && named(node.expression, name) ? node : undefined;
}
function member(node: ts.Node | undefined, object: string, key: string): boolean {
  return !!node && ts.isPropertyAccessExpression(node) && named(node.expression, object) && named(node.name, key);
}
function property(object: ts.Node | undefined, key: string): ts.Expression | undefined {
  if (!object || !ts.isObjectLiteralExpression(object)) return;
  const p = object.properties.find(p => p.name && named(p.name, key));
  if (p && ts.isShorthandPropertyAssignment(p)) return p.name;
  if (p && ts.isPropertyAssignment(p)) return p.initializer;
}

function forwardsProbeOptions(probe: ts.Expression | undefined): boolean {
  if (named(probe, 'probeUrl')) return true;
  if (!probe || !ts.isArrowFunction(probe)) return false;
  const calls = descendants(probe.body).filter(ts.isCallExpression).filter(c => named(c.expression, 'probeUrl'));
  const args = calls[0]?.arguments;
  const params = probe.parameters;
  // probeUrl receives options in position five. A rest parameter can carry that argument too.
  if (calls.length !== 1 || !args || args.length !== params.length) return false;
  if (params.length < 5 && !params.at(-1)?.dotDotDotToken) return false;
  return params.every((param, i) => {
    const arg = args[i];
    if (!arg || !ts.isIdentifier(param.name)) return false;
    return param.dotDotDotToken
      ? ts.isSpreadElement(arg) && named(arg.expression, param.name.text)
      : named(arg, param.name.text);
  });
}

function forwardsRetainedJobs(retain: ts.Expression | undefined, store: string): boolean {
  if (!retain) return false;
  if (member(retain, store, 'retain')) return true;
  if (ts.isCallExpression(retain) && ts.isPropertyAccessExpression(retain.expression)) {
    const bind = retain.expression;
    return named(bind.name, 'bind') && member(bind.expression, store, 'retain')
      && retain.arguments.length === 1 && named(retain.arguments[0], store);
  }
  if (!ts.isArrowFunction(retain) || retain.parameters.length !== 1 || !ts.isCallExpression(retain.body)) return false;
  const param = retain.parameters[0]!;
  return ts.isIdentifier(param.name) && !param.dotDotDotToken && member(retain.body.expression, store, 'retain')
    && retain.body.arguments.length === 1 && named(retain.body.arguments[0], param.name.text);
}

function violations(source: string): string[] {
  const sf = ts.createSourceFile('index.ts', source, ts.ScriptTarget.Latest, true);
  const all = descendants(sf);
  const main = sf.statements.find(n => ts.isFunctionDeclaration(n) && named(n.name, 'main'));
  const nodes = main ? descendants(main) : [];
  const calls = nodes.filter(ts.isCallExpression);
  const arg = (name: string) => calls.find(n => named(n.expression, name))?.arguments[0];
  const life = arg('createQueueLifecycle');
  const extras = call(property(life, 'extrasFor'), 'a5Extras');
  const resolver = call(property(arg('createResolver'), 'probe'), 'resolverProbe');
  const wrappedProbe = property(resolver?.arguments[0], 'probeUrl');
  const gate = wrappedProbe && ts.isArrowFunction(wrappedProbe) ? wrappedProbe.body : undefined;
  const inner = gate && ts.isCallExpression(gate) && member(gate.expression, 'tools', 'shared') ? gate.arguments[0] : undefined;
  const hosts = nodes.filter(ts.isNewExpression).filter(e => named(e.expression, 'EngineHost'));
  const kill = property(hosts[0]?.arguments?.[0], 'killStrays');
  const exclusive = kill && ts.isArrowFunction(kill) ? kill.body : undefined;
  const sweep = exclusive && ts.isCallExpression(exclusive) && member(exclusive.expression, 'tools', 'exclusive')
    ? call(exclusive.arguments[0], 'killThenSweep') : undefined;
  const killCallback = sweep?.arguments[0];
  const killCall = killCallback && ts.isArrowFunction(killCallback) ? call(killCallback.body, 'killStrays') : undefined;
  const cookieDir = arg('createCookieFiles');
  const handlers = arg('createHandlers');
  const store = nodes.filter(ts.isVariableDeclaration).find(d => call(d.initializer, 'createOneShot'))?.name;
  const id = store && ts.isIdentifier(store) ? store.text : '';
  const start = calls.find(c => named(c.expression, 'startServer'));
  const before = nodes.filter(ts.isExpressionStatement).some(n => n.parent === (main && ts.isFunctionDeclaration(main) ? main.body : undefined)
    && ts.isCallExpression(n.expression) && member(n.expression.expression, 'cookieFiles', 'sweep') && start && n.pos < start.pos);
  const engines = nodes.filter(ts.isNewExpression).filter(e => named(e.expression, 'MediaEngine'));
  const checks = {
    noSignIn: !all.some(n => named(n, 'noSignIn')),
    extrasFor: !!extras, probe: !!resolver, killStrays: !!sweep,
    killCallback: killCall?.arguments.length === 1 && named(killCall.arguments[0], 'binDir'),
    sweepCallback: member(sweep?.arguments[1], 'cookieFiles', 'sweep'),
    shared: !!inner && ts.isArrowFunction(inner) && !!call(inner.body, 'probeUrl'),
    probeOptions: forwardsProbeOptions(wrappedProbe),
    singleton: id !== '' && calls.filter(c => named(c.expression, 'createOneShot')).length === 1,
    extrasStore: named(extras?.arguments[0], id), handlersStore: named(property(handlers, 'oneShot'), id),
    reservedDir: !!cookieDir && ts.isIdentifier(cookieDir) && named(property(handlers, 'reservedDir'), cookieDir.text),
    appDataDir: named(property(handlers, 'appDataDir'), 'userData'),
    retainStore: forwardsRetainedJobs(property(life, 'retainOneShot'), id), startupSweep: !!before,
    mediaFiles: engines.length > 0 && engines.every(e => named(property(e.arguments?.[2], 'cookieFiles'), 'cookieFiles')),
  };
  return Object.entries(checks).filter(([, ok]) => !ok).map(([label]) => label);
}

const good = `function main() {
  const oneShot = createOneShot();
  const cookieFiles = createCookieFiles(tmpDir, deps);
  createQueueLifecycle({ extrasFor: a5Extras(oneShot), retainOneShot: jobs => oneShot.retain(jobs) });
  createResolver({ probe: resolverProbe({ probeUrl: (...a) => tools.shared(() => probeUrl(...a)) }) });
  new EngineHost({ killStrays: () => tools.exclusive(killThenSweep(() => killStrays(binDir), cookieFiles.sweep)) });
  new MediaEngine(exe, ffmpeg, { cookieFiles });
  cookieFiles.sweep();
  startServer();
  createHandlers({ oneShot, reservedDir: tmpDir, appDataDir: userData });
}`;
describe('C31 main composition', () => {
  it('accepts the complete composition', () => expect(violations(good)).toEqual([]));
  const probeWrapper = '(...a) => tools.shared(() => probeUrl(...a))';
  const probeParams = '(url, exe, fetch, timeout, options)';
  it.each([
    'probeUrl',
    `${probeParams} => tools.shared(() => probeUrl${probeParams})`,
  ])('A5-19 accepts probe option forwarding through %s', replacement => {
    expect(violations(good.replace(probeWrapper, replacement))).not.toContain('probeOptions');
  });
  it.each(['oneShot.retain', 'oneShot.retain.bind(oneShot)'])('A5-20 accepts %s', replacement => {
    expect(violations(good.replace('jobs => oneShot.retain(jobs)', replacement))).toEqual([]);
  });
  it.each([
    ['noSignIn', 'function main()', 'import { noSignIn } from "./extras"; function main()'],
    ['extrasFor', 'a5Extras(oneShot)', 'oldExtras'], ['extrasFor', 'extrasFor:', 'other:'],
    ['probe', 'probe: resolverProbe', 'other: resolverProbe'], ['probe', 'probe: resolverProbe', 'probe: other'],
    ['probeOptions', probeWrapper, `${probeParams} => tools.shared(() => probeUrl(url, exe, fetch, timeout))`],
    ['probeOptions', probeWrapper, '(url, exe, fetch, timeout) => tools.shared(() => probeUrl(url, exe, fetch, timeout))'],
    ['probeOptions', probeWrapper, `${probeParams} => tools.shared(() => probeUrl(url, exe, fetch, options, timeout))`],
    ['probeOptions', 'probeUrl(...a)', 'probeUrl(a)'],
    ['killStrays', 'new EngineHost', 'new OtherHost'], ['killStrays', 'killStrays: ()', 'strays: ()'], ['killStrays', 'killThenSweep(', 'other('],
    ['killStrays', 'tools.exclusive(', 'tools.shared('], ['shared', 'tools.shared(', 'other('],
    ['killCallback', '() => killStrays(binDir)', '() => other(binDir)'],
    ['killCallback', 'killStrays(binDir)', 'killStrays(tmpDir)'],
    ['killCallback', 'killStrays(binDir)', 'killStrays(binDir, tmpDir)'],
    ['sweepCallback', 'cookieFiles.sweep))', '() => {}))'],
    ['singleton', 'const oneShot', 'createOneShot(); const oneShot'], ['singleton', 'createOneShot()', 'other()'],
    ['extrasStore', 'a5Extras(oneShot)', 'a5Extras(other)'], ['handlersStore', 'createHandlers({ oneShot,', 'createHandlers({ oneShot: other,'],
    ['reservedDir', ', reservedDir: tmpDir', ''],
    ['reservedDir', 'reservedDir: tmpDir', 'reservedDir: binDir'],
    ['reservedDir', 'createCookieFiles(tmpDir', 'createCookieFiles(otherDir'],
    ['appDataDir', ', appDataDir: userData', ''],
    ['appDataDir', 'appDataDir: userData', 'appDataDir: tmpDir'],
    ['retainStore', 'oneShot.retain(jobs)', 'other.retain(jobs)'],
    ['retainStore', 'jobs => oneShot.retain(jobs)', '(jobs) => oneShot.retain([])'],
    ['retainStore', 'jobs => oneShot.retain(jobs)', '() => oneShot.retain([])'],
    ['retainStore', 'jobs => oneShot.retain(jobs)', 'oneShot.retain.bind(oneShot, [])'],
    ['startupSweep', 'cookieFiles.sweep();', ''], ['startupSweep', 'cookieFiles.sweep();\n  startServer();', 'startServer(); cookieFiles.sweep();'],
    ['mediaFiles', '{ cookieFiles }', '{}'], ['mediaFiles', '{ cookieFiles }', '{ cookieFiles: other }'],
  ])('detects %s on an inline source sample (%s)', (failure, from, to) => {
    expect(good).toContain(from);
    expect(violations(good.replace(from, to))).toContain(failure);
  });
  it('checks the actual composition in src/main/index.ts', () => {
    expect(violations(readFileSync('src/main/index.ts', 'utf8'))).toEqual([]);
  });

  it('wires readSync and statSync from node:fs into the cookie files without consulting job folders', () => {
    const sf = ts.createSourceFile('index.ts', readFileSync('src/main/index.ts', 'utf8'), ts.ScriptTarget.Latest, true);
    const main = sf.statements.filter(ts.isFunctionDeclaration).find(fn => named(fn.name, 'main'))!;
    const files = descendants(main).filter(ts.isCallExpression).find(c => named(c.expression, 'createCookieFiles'));
    const io = files?.arguments[1];
    expect(io && ts.isObjectLiteralExpression(io) && io.properties.some(p => named(p.name, 'jobDirs'))).toBe(false);
    const bindings = sf.statements.filter(ts.isImportDeclaration)
      .filter(decl => ts.isStringLiteral(decl.moduleSpecifier) && decl.moduleSpecifier.text === 'node:fs')
      .map(decl => decl.importClause?.namedBindings);
    for (const key of ['readSync', 'statSync']) {
      const value = property(io, key);
      expect(bindings.some(binding => binding && (ts.isNamedImports(binding)
        ? binding.elements.some(spec => named(spec.propertyName ?? spec.name, key) && named(value, spec.name.text))
        : member(value, binding.name.text, key)))).toBe(true);
    }
  });
});

it('C10 shared end clears the live slot cookie field', () => {
  const source = ts.createSourceFile('handoff.ts', readFileSync('src/main/handoff.ts', 'utf8'), ts.ScriptTarget.Latest, true);
  const factory = source.statements.filter(ts.isFunctionDeclaration).find(fn => named(fn.name, 'createHandoff'));
  const end = factory?.body?.statements.filter(ts.isFunctionDeclaration).find(fn => named(fn.name, 'end'));
  const slot = end?.parameters[0]?.name;
  const clears = end?.body?.statements.some(statement => {
    if (!ts.isExpressionStatement(statement) || !ts.isBinaryExpression(statement.expression)) return false;
    const { left, operatorToken, right } = statement.expression;
    return !!slot && ts.isIdentifier(slot) && member(left, slot.text, 'cookies')
      && operatorToken.kind === ts.SyntaxKind.EqualsToken && right.kind === ts.SyntaxKind.NullKeyword;
  });
  expect(clears).toBe(true);
});
