// Assemble the static site that gets published to GitHub Pages.
//
//   node tools/build-site.mjs [outDir]
//
// Copies only what the browser needs: index.html, css/, src/ and the processed
// sprite strips. Tests, tools, docs, screenshots and raw art stay out of the
// artifact. Writes .nojekyll so Pages serves the files verbatim.
//
// The required-file check is driven by the asset manifest itself, so the deploy
// can never ask for a sprite the game no longer ships (the v1 sheet names went
// stale here and broke the Pages build).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ASSETS } from '../src/render/sprites.js';
import { SOUND_PATHS } from '../src/ui/audio.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.resolve(ROOT, process.argv[2] || '_site');

const FILES = ['index.html', '.nojekyll'];
const DIRS = ['css', 'src', 'assets/sprites'];

function copyFile(rel) {
  const from = path.join(ROOT, rel);
  const to = path.join(OUT, rel);
  if (!fs.existsSync(from)) return;
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

function copyDir(rel) {
  const from = path.join(ROOT, rel);
  if (!fs.existsSync(from)) return;
  fs.mkdirSync(path.join(OUT, rel), { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const childRel = path.join(rel, entry.name);
    if (entry.isDirectory()) copyDir(childRel);
    else if (entry.isFile() && !entry.name.startsWith('.')) copyFile(childRel);
  }
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

for (const rel of FILES) copyFile(rel);
for (const rel of DIRS) copyDir(rel);
for (const rel of Object.values(SOUND_PATHS)) copyFile(rel);

/** Manifest paths are URL-style ('assets/sprites/x.png'); make them OS paths. */
function normalize(rel) {
  return rel.split('/').join(path.sep);
}

// index.html, the stylesheet, the entry module and every sprite the manifest
// names must be in the artifact.
const required = [
  'index.html',
  'css/style.css',
  'src/main.js',
  ...Object.values(ASSETS).map(normalize),
  ...Object.values(SOUND_PATHS).map(normalize),
];
const missing = required.filter((rel) => !fs.existsSync(path.join(OUT, rel)));
if (missing.length) {
  console.error(`build-site: missing from artifact: ${missing.join(', ')}`);
  process.exit(1);
}

let count = 0;
let bytes = 0;
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else {
      count++;
      bytes += fs.statSync(full).size;
    }
  }
};
walk(OUT);
console.log(`build-site: ${count} files, ${(bytes / 1024 / 1024).toFixed(2)} MB -> ${path.relative(ROOT, OUT) || '.'}`);
