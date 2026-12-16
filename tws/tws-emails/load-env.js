'use strict';
// Tiny .env reader so no extra package is needed.
// Loads local tws-emails/.env and falls back to parent tws/.env without overwriting already-loaded process.env values.
const fs = require('fs');
const path = require('path');

function loadFile(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (line.trim().startsWith('#')) continue;
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    let value = m[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}

function resolveParentEnv(parentDir) {
  const arg = process.argv.find((a) => a.startsWith('--env='));
  const rel = arg ? arg.slice(6).trim() : String(process.env.ENV_FILE || '.env').trim();
  return path.isAbsolute(rel) ? rel : path.join(parentDir, rel || '.env');
}

const parentDir = path.join(__dirname, '..');
const parentEnv = resolveParentEnv(parentDir);
if (path.basename(parentEnv) !== '.env') {
  // Custom env mode (for example --env=.env.test): never backfill from production .env or tws-emails/.env
  loadFile(parentEnv);
} else {
  loadFile(path.join(__dirname, '.env'));
  loadFile(parentEnv);
}
