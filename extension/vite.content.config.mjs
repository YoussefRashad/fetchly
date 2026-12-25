// Pass 2 of the extension build (A3 plan X13, DV7): content.js, a classic script (an IIFE), written into the directory
// pass 1 (vite.config.mjs) made, without emptying it. `npm run build:ext` runs pass 1, then this.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import { defineConfig } from 'vite';

const HERE = dirname(fileURLToPath(import.meta.url));
const CONTENT_FILE = 'content.js';
/**
 * NB-3: the syntax-tree nodes that make content.js a module or load one at run time: a dynamic import (a classic script
 * compiles with one, so only the tree shows it), an import statement, and every kind of export.
 */
const MODULE_NODES = new Set(['ImportExpression', 'ImportDeclaration', 'ExportNamedDeclaration', 'ExportDefaultDeclaration', 'ExportAllDeclaration']);

/**
 * NB-3: the type of the first node of MODULE_NODES in the tree `program`, or null. Walks every own enumerable value of
 * every object and array, so it does not depend on which keys a node type has; comments and the text of strings,
 * templates and regular expressions are not nodes, so they cannot trip it.
 */
function moduleNode(program) {
  const stack = [program];
  const seen = new Set();
  while (stack.length > 0) {
    const node = stack.pop();
    if (typeof node !== 'object' || node === null || seen.has(node)) continue;
    seen.add(node);
    if (!Array.isArray(node) && MODULE_NODES.has(node.type)) return node.type;
    for (const value of Object.values(node)) {
      if (typeof value === 'object' && value !== null) stack.push(value);
    }
  }
  return null;
}

/** True when the code compiles as a classic script: an import or export statement, and import.meta, are syntax errors there. */
function compilesAsScript(code) {
  try {
    new Script(code, { filename: CONTENT_FILE });
    return true;
  } catch {
    return false;
  }
}

/**
 * One input, <root>/src/content.ts, and one output, <outDir>/content.js. Fails on an import or export statement or a
 * dynamic import in content.js (found in the parsed tree, not in the text), on code that does not parse, and
 * checks that every file the emitted manifest names exists. The root and the output directory come from the resolved
 * config, so an inline `root` or `build.outDir` redirects them.
 */
function contentScript() {
  let outDir = join(HERE, 'dist');
  /**
   * NB-b: true while this build's generateBundle has failed. The bundler still runs closeBundle, whose manifest check
   * would then replace the real reason (content.js was never written). For one build only: cleared by buildStart, by
   * the start of the next generateBundle, and by the closeBundle that honours it.
   */
  let generateFailed = false;
  return {
    name: 'fetchly-content-script',
    config(user, env) {
      // As in pass 1: the input under the real path of whichever root this build uses.
      const base = realpathSync.native(resolve(user.root ?? HERE));
      return { define: { __FETCHLY_STORE__: JSON.stringify(env.mode === 'store') },
        build: { rolldownOptions: { input: { content: join(base, 'src/content.ts') } } } };
    },
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    buildStart() {
      generateFailed = false;
    },
    generateBundle(_options, bundle) {
      generateFailed = false;
      try {
        for (const file of Object.values(bundle)) {
          if (file.type !== 'chunk') continue;
          if (file.fileName !== CONTENT_FILE) this.error(`pass 2 emitted a chunk other than ${CONTENT_FILE}: ${file.fileName}`);
          // NB-3: the tree, parsed once by the bundler. Code that does not parse fails: it is never waved through unchecked.
          let program;
          try {
            program = this.parse(file.code);
          } catch (error) {
            this.error(`${CONTENT_FILE} could not be parsed: ${error instanceof Error ? error.message : String(error)}`);
          }
          // X13: a content script is loaded as a classic script; an import or export would not run. NB-b: a dynamic import
          // would load a module at run time; the content script must be self-contained.
          const found = moduleNode(program);
          if (found !== null) this.error(`${CONTENT_FILE} has ${found === 'ImportExpression' ? 'a dynamic import' : 'an import or export statement'} (${found})`);
          // import.meta is no node of MODULE_NODES; a classic script refuses it, as it refuses import and export statements.
          if (!compilesAsScript(file.code)) this.error(`${CONTENT_FILE} does not compile as a classic script`);
        }
      } catch (error) {
        // NB-b: whatever the cause, closeBundle must leave this reason in place.
        generateFailed = true;
        throw error;
      }
    },
    closeBundle() {
      // NB-b: generateBundle failed in this build; its error is the build's reason, and content.js was never written.
      if (generateFailed) {
        generateFailed = false;
        return;
      }
      // R2-7 and DV7: pass 2 writes the last file, so it checks every file the manifest names.
      const manifest = JSON.parse(readFileSync(join(outDir, 'manifest.json'), 'utf8'));
      const scripts = Array.isArray(manifest.content_scripts) ? manifest.content_scripts : [];
      const named = [...Object.values(manifest.icons ?? {}), ...Object.values(manifest.action?.default_icon ?? {}), manifest.action?.default_popup, manifest.background?.service_worker, ...scripts.flatMap((s) => (Array.isArray(s?.js) ? s.js : [undefined]))];
      for (const file of named) {
        if (typeof file !== 'string' || !existsSync(join(outDir, file))) throw new Error(`the manifest names a file the build did not produce: ${String(file)}`);
      }
    },
  };
}

export default defineConfig({
  root: HERE,
  base: './',
  publicDir: false,
  plugins: [contentScript()],
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    copyPublicDir: false,
    target: 'es2022',
    minify: false,
    sourcemap: false,
    modulePreload: { polyfill: false },
    rolldownOptions: {
      output: {
        format: 'iife',
        entryFileNames: CONTENT_FILE,
        chunkFileNames: '[name].js',
        assetFileNames: '[name][extname]',
      },
    },
  },
});
