'use strict';
// Remembers which emails were already sent so nobody gets the same email twice,
// and keeps an audit history of template sends for Admin & Nathan dashboards.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, 'data');
const caches = new Map();
const MAX_HISTORY = 500;
let pgStore = null;
let pgCache = null;

function setPgStore(store) {
  pgStore = store || null;
  if (!pgStore) pgCache = null;
}

async function hydrateSentLog() {
  if (!pgStore) return null;
  pgCache = await pgStore.loadSentLogSnapshot();
  return pgCache;
}

function logFile() {
  if (process.env.EMAIL_LOG_FILE) return path.resolve(process.env.EMAIL_LOG_FILE);
  if (process.env.DATA_DIR) return path.join(path.resolve(process.env.DATA_DIR), 'email-sent-log.json');
  return path.join(DIR, 'sent-log.json');
}

function load() {
  if (pgStore) {
    if (!pgCache) pgCache = { _history: [] };
    return pgCache;
  }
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
  if (pgStore) return;
  const file = logFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(log, null, 2));
}

function hasSent(key) {
  if (!key || key === '_history') return false;
  return Boolean(load()[key]);
}

async function markSent(key) {
  if (!key || key === '_history') return;
  const log = load();
  const sentAt = new Date().toISOString();
  log[key] = sentAt;
  if (pgStore) {
    await pgStore.markEmailSent(key, sentAt);
    return;
  }
  save(log);
}

async function recordHistory({ template, to, subject, status, error, segment }) {
  const log = load();
  if (!Array.isArray(log._history)) log._history = [];
  const entry = {
    date: new Date().toISOString(),
    template: String(template || ''),
    recipient: String(to || ''),
    subject: String(subject || ''),
    status: String(status || 'sent'),
    error: String(error || ''),
    segment: String(segment || ''),
  };
  log._history.push(entry);
  if (log._history.length > MAX_HISTORY) {
    log._history = log._history.slice(-MAX_HISTORY);
  }
  if (pgStore) {
    await pgStore.recordEmailHistory(Object.assign({ _nonce: crypto.randomBytes(6).toString('hex') }, entry));
    return;
  }
  save(log);
}

function getHistory(template) {
  const log = load();
  const list = Array.isArray(log._history) ? log._history.slice().reverse() : [];
  if (!template) return list;
  return list.filter((e) => e.template === template);
}

module.exports = { hasSent, markSent, recordHistory, getHistory, setPgStore, hydrateSentLog };
