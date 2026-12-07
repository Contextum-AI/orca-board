// Builds orca_board/static/vendor/d3.js from entry.js: one readable script that defines the global `d3` with
// only the functions the board uses, then records its sha256 in VENDOR.json. Run from this folder:
// npm ci && node build.mjs, then python3 dev/sync_plugin.py to copy it into the plugin folder.
//
// Readable means ordinary source, as a person would write it: esbuild bundles the pinned d3 modules with every
// kind of minification off (no whitespace stripping, no identifier mangling, no syntax rewriting), and Prettier
// (pinned too) lays out the long expressions d3 writes on one line, with its default settings. Both tools are
// deterministic, so CI rebuilds the file and fails when it differs from the committed one.
import { build } from 'esbuild'
import { format } from 'prettier'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const here = new URL('./', import.meta.url)
const vendor = new URL('../../orca_board/static/vendor/', import.meta.url)
const pkg = JSON.parse(readFileSync(new URL('package.json', here), 'utf8'))
const versionOf = (n) => JSON.parse(readFileSync(new URL(`node_modules/${n}/package.json`, here), 'utf8')).version
const modules = Object.fromEntries(
  Object.keys(pkg.devDependencies)
    .filter((n) => n.startsWith('d3-'))
    .map((n) => [n, versionOf(n)])
)
const list = Object.entries(modules).map(([n, v]) => `${n}@${v}`).join(', ')
const tools = ['esbuild', 'prettier'].map((n) => `${n}@${versionOf(n)}`).join(', ')

const out = await build({
  // Paths in the bundle's module comments are relative to this folder, wherever the script runs from.
  absWorkingDir: fileURLToPath(here),
  entryPoints: ['entry.js'],
  bundle: true,
  write: false,
  format: 'iife',
  globalName: 'd3',
  target: 'es2018',
  charset: 'utf8',
  minifyWhitespace: false,
  minifyIdentifiers: false,
  minifySyntax: false,
  legalComments: 'none',
  banner: {
    js: [
      '// d3 v7 subset for Orca Board, built by dev/d3/build.mjs: not minified, formatted with Prettier.',
      `// ${list}`,
      `// Built with ${tools}.`,
      '// Copyright Mike Bostock. ISC License: see LICENSE-d3 beside this file.'
    ].join('\n')
  }
})
const code = await format(out.outputFiles[0].text, { parser: 'babel', endOfLine: 'lf' })
writeFileSync(new URL('d3.js', vendor), code)
const meta = {
  'd3.js': {
    package: 'd3',
    version: '7',
    modules,
    license: 'ISC',
    license_file: 'LICENSE-d3',
    build: 'dev/d3/build.mjs',
    sha256: createHash('sha256').update(code).digest('hex')
  }
}
writeFileSync(new URL('VENDOR.json', vendor), JSON.stringify(meta, null, 2) + '\n')
const bytes = Buffer.byteLength(code)
const lines = code.split('\n')
const longest = Math.max(...lines.map((l) => l.length))
console.log(`wrote vendor/d3.js (${bytes} bytes, ${lines.length - 1} lines, longest ${longest} characters): ${list}`)
