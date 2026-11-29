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
  const store = nodes.filter(ts.isVariableDeclaration).find(d => call(d.initializer, 'createOneShot'))?.name;
  const id = store && ts.isIdentifier(store) ? store.text : '';
  const retain = property(life, 'retainOneShot');
  const retains = (n: ts.Node) => member(n, id, 'retain');
  const retained = retain && (retains(retain) || (ts.isArrowFunction(retain) && descendants(retain.body).some(n => ts.isCallExpression(n) && retains(n.expression))));
  const start = calls.find(c => named(c.expression, 'startServer'));
  const before = nodes.filter(ts.isExpressionStatement).some(n => n.parent === (main && ts.isFunctionDeclaration(main) ? main.body : undefined)
    && ts.isCallExpression(n.expression) && member(n.expression.expression, 'cookieFiles', 'sweep') && start && n.pos < start.pos);
  const engines = nodes.filter(ts.isNewExpression).filter(e => named(e.expression, 'MediaEngine'));
  const checks = {
    noSignIn: !all.some(n => named(n, 'noSignIn')),
    extrasFor: !!extras, probe: !!resolver, killStrays: !!sweep,
    shared: !!inner && ts.isArrowFunction(inner) && !!call(inner.body, 'probeUrl'),
    singleton: id !== '' && calls.filter(c => named(c.expression, 'createOneShot')).length === 1,
    extrasStore: named(extras?.arguments[0], id), handlersStore: named(property(arg('createHandlers'), 'oneShot'), id),
    retainStore: !!retained, startupSweep: !!before,
    mediaFiles: engines.length > 0 && engines.every(e => named(property(e.arguments?.[2], 'cookieFiles'), 'cookieFiles')),
  };
  return Object.entries(checks).filter(([, ok]) => !ok).map(([label]) => label);
}

const good = `function main() {
  const oneShot = createOneShot();
  createQueueLifecycle({ extrasFor: a5Extras(oneShot), retainOneShot: jobs => oneShot.retain(jobs) });
  createResolver({ probe: resolverProbe({ probeUrl: (...a) => tools.shared(() => probeUrl(...a)) }) });
  new EngineHost({ killStrays: () => tools.exclusive(killThenSweep(() => killStrays(binDir), cookieFiles.sweep)) });
  new MediaEngine(exe, ffmpeg, { cookieFiles });
  cookieFiles.sweep();
  startServer();
  createHandlers({ oneShot });
}`;
describe('C31 main composition', () => {
  it('accepts the complete composition', () => expect(violations(good)).toEqual([]));
  it.each([
    ['noSignIn', 'function main()', 'import { noSignIn } from "./extras"; function main()'],
    ['extrasFor', 'a5Extras(oneShot)', 'oldExtras'], ['extrasFor', 'extrasFor:', 'other:'],
    ['probe', 'probe: resolverProbe', 'other: resolverProbe'], ['probe', 'probe: resolverProbe', 'probe: other'],
    ['killStrays', 'new EngineHost', 'new OtherHost'], ['killStrays', 'killStrays: ()', 'strays: ()'], ['killStrays', 'killThenSweep(', 'other('],
    ['killStrays', 'tools.exclusive(', 'tools.shared('], ['shared', 'tools.shared(', 'other('],
    ['singleton', 'const oneShot', 'createOneShot(); const oneShot'], ['singleton', 'createOneShot()', 'other()'],
    ['extrasStore', 'a5Extras(oneShot)', 'a5Extras(other)'], ['handlersStore', 'createHandlers({ oneShot })', 'createHandlers({ oneShot: other })'],
    ['retainStore', 'oneShot.retain(jobs)', 'other.retain(jobs)'],
    ['startupSweep', 'cookieFiles.sweep();', ''], ['startupSweep', 'cookieFiles.sweep();\n  startServer();', 'startServer(); cookieFiles.sweep();'],
    ['mediaFiles', '{ cookieFiles }', '{}'], ['mediaFiles', '{ cookieFiles }', '{ cookieFiles: other }'],
  ])('detects %s on an inline source sample (%s)', (failure, from, to) => {
    expect(good).toContain(from);
    expect(violations(good.replace(from, to))).toContain(failure);
  });
  it('checks the actual composition in src/main/index.ts', () => {
    expect(violations(readFileSync('src/main/index.ts', 'utf8'))).toEqual([]);
  });
});
