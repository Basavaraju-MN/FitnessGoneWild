// Festive effects switch (admin → Settings → Festive effects):
//   auto       by the dates (Christmas 1–25 Dec, New Year 26 Dec – 6 Jan)
//   christmas  Christmas now (snow, lights, Santa hat, tree)
//   newyear    New Year now (confetti, lights, countdown / fireworks)
//   off        nothing
// Kept in the settings table (setting_key 'festive_mode'); read by the
// website (GET /api/festive), cached like the other website data.
const { executeQuery } = require('../db/connection');

const MODES = ['auto', 'christmas', 'newyear', 'off'];
const KEY = 'festive_mode';

const queries = {
  get: 'SELECT setting_value AS v FROM settings WHERE setting_key = ?',
  // The row is added once (existing databases do not have it yet)
  add: `INSERT INTO settings (setting_key, setting_value, label)
        SELECT ?, 'auto', 'Festive effects on the website'
        WHERE NOT EXISTS (SELECT 1 FROM settings WHERE setting_key = ?)`,
};

async function ensureSetting() {
  await executeQuery(queries.add, [KEY, KEY]);
}

async function getFestiveMode() {
  const [row] = await executeQuery(queries.get, [KEY]).catch(() => []);
  const mode = String(row?.v || 'auto').toLowerCase();
  return MODES.includes(mode) ? mode : 'auto';
}

module.exports = { MODES, KEY, ensureSetting, getFestiveMode };
