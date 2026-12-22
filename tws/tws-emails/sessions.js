'use strict';
// Tells the reminder system which live sessions exist and who is signed up for them.
// Reads directly from TWS database (store.json), matching the "Live session members" panel.

const fs = require('fs');
const path = require('path');

let dbProvider = null;

function setDbProvider(fn) {
  dbProvider = fn;
}

function isUnsafeReminderHost(url) {
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)|trycloudflare\.com|ngrok/i.test(String(url || '').trim());
}

function resolveReminderJoinUrl(adminJoinUrl) {
  const adm = String(adminJoinUrl || '').trim();
  if (/^https?:\/\//i.test(adm) && !isUnsafeReminderHost(adm)) return adm;
  const pub = String(process.env.PUBLIC_SITE_URL || '').trim().replace(/\/+$/, '');
  if (/^https?:\/\//i.test(pub) && !isUnsafeReminderHost(pub)) return pub + '/live.html';
  const envJoin = String(process.env.LIVE_JOIN_URL || '').trim();
  if (/^https?:\/\//i.test(envJoin) && !isUnsafeReminderHost(envJoin)) return envJoin;
  const base = String(process.env.BASE_URL || '').trim().replace(/\/+$/, '');
  if (/^https?:\/\//i.test(base) && !isUnsafeReminderHost(base)) return base + '/live.html';
  return 'https://traderworkstation.com/live.html';
}

async function getUpcomingSessions() {
  let db = null;
  if (typeof dbProvider === 'function') {
    try { db = dbProvider(); } catch (e) {}
  }
  if (!db) {
    const storePath = path.join(__dirname, '..', 'data', 'store.json');
    if (fs.existsSync(storePath)) {
      try {
        db = JSON.parse(fs.readFileSync(storePath, 'utf8'));
      } catch (e) {
        console.error('[sessions] error reading store.json:', e.message);
      }
    }
  }
  if (!db) {
    const file = path.join(__dirname, 'data', 'live-sessions.json');
    try {
      const items = JSON.parse(fs.readFileSync(file, 'utf8'));
      return Array.isArray(items) ? items.map(s => Object.assign({}, s, { joinUrl: resolveReminderJoinUrl(s && s.joinUrl) })) : [];
    } catch (e) {
      return [];
    }
  }

  const rawMembers = (db.inbox || []).filter(m => m && m.kind === 'live' && m.email);
  const sStart = x => x.start || x.startsAt || '';

  // Active / upcoming scheduled sessions
  const sessions = (db.sessions || [])
    .filter(x => !x.cancelled && sStart(x))
    .map(x => {
      const id = String(x.id);
      const members = rawMembers
        .filter(m => String(m.sessionId) === id)
        .map(m => ({
          name: m.name || '',
          email: m.email,
          timezone: m.tz || m.timezone || x.tz || undefined
        }));

      return {
        id,
        title: x.title || 'Live session with Nathan',
        startsAt: new Date(sStart(x)).toISOString(),
        joinUrl: resolveReminderJoinUrl(x.joinUrl),
        timezone: x.tz || process.env.SESSION_TIMEZONE || 'Asia/Kolkata',
        members
      };
    });

  return sessions;
}

module.exports = { getUpcomingSessions, setDbProvider };
