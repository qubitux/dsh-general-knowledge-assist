import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

// Package metadata used to obtain the module loader plugin id.
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
// Repository root directory used to compute stable POSIX module keys across `src/client` and shared `utils`.
const repoRootDir = fileURLToPath(new URL('..', import.meta.url))
// Root directory containing client-side TypeScript/TSX source modules.
const clientRootDir = fileURLToPath(new URL('../src/client', import.meta.url))
// Browser-safe shared utility files imported by client components.
const sharedClientUtils = [
  fileURLToPath(new URL('../utils/getModels.ts', import.meta.url)),
]
// Output directory for compiled client bundle artifacts.
const libDir = fileURLToPath(new URL('../lib', import.meta.url))

// Recursively collects all non-declaration .ts/.tsx files under a directory.
function collectClientFiles(dir) {
  // Accumulated list of absolute file paths.
  const files = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    // Absolute path of the current directory entry.
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...collectClientFiles(fullPath))
    } else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      files.push(fullPath)
    }
  }
  return files
}

// All browser-bundled source files including `src/client/**/*` and shared browser-safe utilities.
const bundleSourceFiles = [
  ...collectClientFiles(clientRootDir),
  ...sharedClientUtils,
]

// Transpiles all client modules into CommonJS entries keyed by repo-root-relative POSIX module IDs.
const moduleEntries = bundleSourceFiles.map((filePath) => {
  // Extensionless POSIX relative module key (e.g. "./src/client/index", "./utils/getModels").
  const relKey = './' + path.relative(repoRootDir, filePath).replace(/\\/g, '/').replace(/\.(ts|tsx)$/, '')
  // Raw TypeScript/TSX source text.
  const source = readFileSync(filePath, 'utf8')
  // Transpiled CommonJS output text.
  const { outputText } = ts.transpileModule(source, {
    fileName: filePath,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  })
  // Strip leading strict directive since the outer bundle factory already runs in strict mode.
  const body = outputText.replace(/^"use strict";\r?\n/, '')
  return `  ${JSON.stringify(relKey)}: function (require, module, exports) {\n${body}\n  }`
})

// Self-contained browser module bundle compatible with DSH window.__ModuleLoader__.
const bundle = `window.__ModuleLoader__.load({ id: ${JSON.stringify(pkg.name)}, factory: (hostRequire) => {
"use strict";
const __modules__ = {
${moduleEntries.join(',\n')}
};
const __cache__ = {};
function __resolve__(fromKey, request) {
  if (!request.startsWith('.')) return null;
  const baseParts = fromKey.split('/').slice(1, -1);
  const reqParts = request.replace(/\\.(?:[cm]?js|tsx?)$/, '').split('/');
  for (const part of reqParts) {
    if (!part || part === '.') continue;
    if (part === '..') baseParts.pop();
    else baseParts.push(part);
  }
  const normalized = './' + baseParts.join('/');
  if (Object.prototype.hasOwnProperty.call(__modules__, normalized)) return normalized;
  if (Object.prototype.hasOwnProperty.call(__modules__, normalized + '/index')) return normalized + '/index';
  return null;
}
function __load__(key) {
  if (__cache__[key]) return __cache__[key].exports;
  const module = { exports: {} };
  __cache__[key] = module;
  const localRequire = (request) => {
    const resolved = __resolve__(key, request);
    return resolved ? __load__(resolved) : hostRequire(request);
  };
  __modules__[key](localRequire, module, module.exports);
  return module.exports;
}
return __load__("./src/client/index");
} });
`

mkdirSync(libDir, { recursive: true })
writeFileSync(path.join(libDir, 'client.js'), bundle)
