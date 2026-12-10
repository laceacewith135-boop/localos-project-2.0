#!/usr/bin/env node
const fs = require('fs');
const zlib = require('zlib');
const path = require('path');

function loadChunks(prefix, count) {
  let s = '';
  for (let i = 0; i < count; i++) {
    s += fs.readFileSync(path.join(__dirname, `restore_${prefix}_${i}.b64`), 'utf8').trim();
  }
  return zlib.inflateSync(Buffer.from(s, 'base64')).toString('utf8');
}

const root = path.join(__dirname, '..');
fs.writeFileSync(path.join(root, 'src/lib/design-engine.ts'), loadChunks('de', 5));
fs.writeFileSync(path.join(root, 'src/components/website-studio/SiteRenderer.tsx'), loadChunks('sr', 3));
console.log('Restored design-engine.ts and SiteRenderer.tsx');
