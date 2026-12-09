// Festive effects switch (admin → Settings → Festive effects):
//   auto       by the dates (Christmas 1–25 Dec, New Year 26 Dec – 6 Jan)
//   christmas  Christmas now (snow, lights, Santa hat, tree)
//   newyear    New Year now (confetti, lights, countdown / fireworks)
//   off        nothing
// and the Christmas music (Jingle Bells): on / off.
// Kept in the settings table (setting_key 'festive_mode' / 'festive_music');
// read by the website (GET /api/festive), cached like the other website data.
const { executeQuery } = require('../db/connection');

const MODES = ['auto', 'christmas', 'newyear', 'off'];
const KEY = 'festive_mode';
const MUSIC = ['on', 'off'];
const MUSIC_KEY = 'festive_music';

const queries = {
  get: 'SELECT setting_key AS k, setting_value AS v FROM settings WHERE setting_key IN (?, ?)',
  // The rows are added once (existing databases do not have them yet)
  add: `INSERT INTO settings (setting_key, setting_value, label)
        SELECT ?, ?, ?
        WHERE NOT EXISTS (SELECT 1 FROM settings WHERE setting_key = ?)`,
};

async function ensureSetting() {
  await executeQuery(queries.add, [KEY, 'auto', 'Festive effects on the website', KEY]);
  await executeQuery(queries.add, [MUSIC_KEY, 'on', 'Christmas music on the website', MUSIC_KEY]);
}

// { mode: 'auto' | 'christmas' | 'newyear' | 'off', music: 'on' | 'off' }
async function getFestive() {
  const rows = await executeQuery(queries.get, [KEY, MUSIC_KEY]).catch(() => []);
  const value = (key) => String(rows.find((r) => r.k === key)?.v || '').toLowerCase();
  const mode = value(KEY);
  const music = value(MUSIC_KEY);
  return {
    mode: MODES.includes(mode) ? mode : 'auto',
    music: MUSIC.includes(music) ? music : 'on',
  };
}

const getFestiveMode = async () => (await getFestive()).mode;

module.exports = { MODES, KEY, MUSIC, MUSIC_KEY, ensureSetting, getFestive, getFestiveMode };
