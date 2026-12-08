'use strict';
require('./load-env');

const events = require('./events');
const { render, NAMES } = require('./templates');
const { startReminders, tick } = require('./reminders');
const { getUpcomingSessions, setDbProvider } = require('./sessions');

module.exports = {
  ...events,
  render,
  NAMES,
  startReminders,
  runRemindersOnce: tick,
  getUpcomingSessions,
  setDbProvider,
};

// Running "node index.js" on its own starts only the live session reminders.
if (require.main === module) {
  console.log('Live session reminders started (checking every minute). Press Ctrl+C to stop.');
  startReminders();
}
