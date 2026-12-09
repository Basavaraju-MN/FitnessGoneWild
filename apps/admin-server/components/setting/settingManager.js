// Settings screen.
// Called by controller/controller.js; reads and writes through db/dbops.js.
const dbops = require('../../db/dbops');
const {
  badRequest,
  logActivity,
} = require('../../utils/http');

const getSettings = () => dbops.getSettings();

// settings: { key: value } — only existing keys are updated
async function updateSettings(admin, settings) {
  if (!settings || typeof settings !== 'object') throw badRequest('Nothing to save');

  const keys = Object.keys(settings);
  // Festive effects: only its known choices
  const festive = require('../../../server/src/components/festive');
  if (settings[festive.KEY] !== undefined && !festive.MODES.includes(String(settings[festive.KEY]))) {
    throw badRequest('Festive effects: Auto, Christmas, New Year or Off');
  }
  if (settings[festive.MUSIC_KEY] !== undefined && !festive.MUSIC.includes(String(settings[festive.MUSIC_KEY]))) {
    throw badRequest('Christmas music: On or Off');
  }
  for (const key of keys) {
    await dbops.updateSetting(key, String(settings[key] ?? '').slice(0, 500));
  }

  await logActivity(admin, 'update', 'settings', null, keys.join(', '));
  return true;
}

module.exports = {
  getSettings,
  updateSettings,
};
