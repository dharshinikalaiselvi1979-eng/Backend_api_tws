'use strict';
require('./load-env');

// Live session reminders. Plain text only (no card):
//   1. "Today you have a live session at ..."   sent on the day of the session, from DAY_OF_REMINDER_HOUR
//   2. "Your live session starts in 30 minutes" sent 30 minutes before the start
// Each member gets each reminder once.

const { sendMail } = require('./mailer');
const { hasSent, markSent } = require('./sent-log');
const { getUpcomingSessions } = require('./sessions');
const { firstName } = require('./templates');

const LEAD_MINUTES = 30;

function safeTimezone(tz) {
  const candidate = String(tz || '').trim() || 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate }).format(new Date());
    return candidate;
  } catch {
    return 'UTC';
  }
}

function defaultTimezone() {
  return safeTimezone(process.env.SESSION_TIMEZONE || 'UTC');
}

function dayOfHour() {
  const n = Number(process.env.DAY_OF_REMINDER_HOUR);
  return Number.isFinite(n) ? n : 8;
}

const US_TIMEZONE = 'America/Chicago';
const INDIA_TIMEZONE = 'Asia/Kolkata';

function formatDualSessionTimes(dateInput) {
  const start = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(start.getTime())) {
    return {
      us: 'TBD',
      india: 'TBD',
      usTime: 'TBD',
      indiaTime: 'TBD',
      lines: ['US: TBD', 'India: TBD'],
      block: 'US: TBD\nIndia: TBD',
      inline: 'US: TBD | India: TBD',
    };
  }
  const baseOpts = { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true };
  const us = new Intl.DateTimeFormat('en-US', { timeZone: US_TIMEZONE, ...baseOpts, timeZoneName: 'short' }).format(start);
  const india = new Intl.DateTimeFormat('en-US', { timeZone: INDIA_TIMEZONE, ...baseOpts }).format(start) + ' IST';
  const usTime = new Intl.DateTimeFormat('en-US', { timeZone: US_TIMEZONE, hour: 'numeric', minute: '2-digit', hour12: true, timeZoneName: 'short' }).format(start);
  const indiaTime = new Intl.DateTimeFormat('en-US', { timeZone: INDIA_TIMEZONE, hour: 'numeric', minute: '2-digit', hour12: true }).format(start) + ' IST';
  return {
    us,
    india,
    usTime,
    indiaTime,
    lines: [`US: ${us}`, `India: ${india}`],
    block: `US: ${us}\nIndia: ${india}`,
    inline: `US: ${us} | India: ${india}`,
  };
}

// Calendar date and hour of `date` as seen in time zone `tz`
function localParts(date, tz) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: safeTimezone(tz),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type).value;
  return { day: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) };
}

// kind: 'day' (morning of the session) or 'soon' (30 minutes before)
function buildReminder(kind, session, member, _tz) {
  const start = new Date(session.startsAt);
  const times = formatDualSessionTimes(start);
  const first = firstName(member.name);
  const title = session.title || 'Live session';
  const join = session.joinUrl ? ['', `Join here: ${session.joinUrl}`] : [];
  const sign = ['', 'See you there,', 'Trader WorkStation'];

  if (kind === 'day') {
    return {
      subject: `Today: your live session is at ${times.usTime} / ${times.indiaTime}`,
      text: [
        `Hi ${first},`,
        '',
        'Today you have a live session.',
        '',
        `Session: ${title}`,
        ...times.lines,
        ...join,
        ...sign,
      ].join('\n'),
    };
  }
  return {
    subject: `Starting in ${LEAD_MINUTES} minutes: ${title}`,
    text: [
      `Hi ${first},`,
      '',
      `Your live session starts in ${LEAD_MINUTES} minutes.`,
      '',
      `Session: ${title}`,
      ...times.lines,
      ...join,
      '',
      'Tip: join a couple of minutes early so you do not miss the start.',
      ...sign,
    ].join('\n'),
  };
}

async function sendOnce(key, to, message) {
  if (hasSent(key)) return;
  await sendMail({ to, subject: message.subject, text: message.text }); // no html = no card
  await markSent(key);
}

// Looks at all upcoming sessions and sends whatever is due right now.
async function tick(now = new Date()) {
  const sessions = await getUpcomingSessions();
  for (const session of sessions) {
    const start = new Date(session.startsAt);
    if (Number.isNaN(start.getTime()) || start <= now) continue; // bad date or already started
    const minutesLeft = (start - now) / 60000;

    for (const member of session.members || []) {
      if (!member || !member.email) continue;
      try {
        const tz = member.timezone || session.timezone || defaultTimezone();

        if (minutesLeft <= LEAD_MINUTES) {
          await sendOnce(`live-soon:${session.id}:${member.email}`, member.email, buildReminder('soon', session, member, tz));
        } else {
          const nowLocal = localParts(now, tz);
          const startLocal = localParts(start, tz);
          if (nowLocal.day === startLocal.day && nowLocal.hour >= dayOfHour()) {
            await sendOnce(`live-day:${session.id}:${member.email}`, member.email, buildReminder('day', session, member, tz));
          }
        }
      } catch (err) {
        console.error(`[reminders] could not email ${member.email} for ${session.id}:`, err.message);
      }
    }
  }
}

// Checks once a minute. Call this once when your server starts.
function startReminders(intervalMs = 60 * 1000) {
  const run = () => tick().catch((err) => console.error('[reminders]', err));
  run();
  return setInterval(run, intervalMs);
}

module.exports = { startReminders, tick, buildReminder, formatDualSessionTimes };
