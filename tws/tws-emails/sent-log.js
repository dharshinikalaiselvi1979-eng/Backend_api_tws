'use strict';
// Remembers which emails were already sent so nobody gets the same email twice,
// and keeps an audit history of template sends for Admin & Nathan dashboards.
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, 'data');
const caches = new Map();
const MAX_HISTORY = 500;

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
  if (!data || typeof data !== 'object') data = {};
  caches.set(file, data);
  return data;
}

function save(log) {
  const file = logFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(log, null, 2));
}

function hasSent(key) {
  if (!key || key === '_history') return false;
  return Boolean(load()[key]);
}

function markSent(key) {
  if (!key || key === '_history') return;
  const log = load();
  log[key] = new Date().toISOString();
  save(log);
}

function recordHistory({ template, to, subject, status, error, segment }) {
  const log = load();
  if (!Array.isArray(log._history)) log._history = [];
  log._history.push({
    date: new Date().toISOString(),
    template: String(template || ''),
    recipient: String(to || ''),
    subject: String(subject || ''),
    status: String(status || 'sent'),
    error: String(error || ''),
    segment: String(segment || ''),
  });
  if (log._history.length > MAX_HISTORY) {
    log._history = log._history.slice(-MAX_HISTORY);
  }
  save(log);
}

function getHistory(template) {
  const log = load();
  const list = Array.isArray(log._history) ? log._history.slice().reverse() : [];
  if (!template) return list;
  return list.filter((e) => e.template === template);
}

module.exports = { hasSent, markSent, recordHistory, getHistory };
