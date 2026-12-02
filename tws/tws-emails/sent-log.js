'use strict';
// Remembers which emails were already sent so nobody gets the same email twice.
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, 'data');
const caches = new Map();

function logFile() {
  if (process.env.EMAIL_LOG_FILE) return path.resolve(process.env.EMAIL_LOG_FILE);
  if (process.env.DATA_DIR) return path.join(path.resolve(process.env.DATA_DIR), 'email-sent-log.json');
  return path.join(DIR, 'sent-log.json');
}

function load() {
  const file = logFile();
  if (caches.has(file)) return caches.get(file);
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    data = {};
  }
  caches.set(file, data);
  return data;
}

function hasSent(key) {
  return Boolean(load()[key]);
}

function markSent(key) {
  const file = logFile();
  const log = load();
  log[key] = new Date().toISOString();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(log, null, 2));
}

module.exports = { hasSent, markSent };
