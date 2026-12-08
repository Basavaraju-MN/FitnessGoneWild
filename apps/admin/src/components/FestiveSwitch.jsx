import { useState } from 'react';

import { api } from '../api';
import { useToast } from './ui';

/*
 * Settings → Festive effects on the website: one tap, saved at once.
 *   Auto      by the dates (Christmas 1–25 Dec, New Year 26 Dec – 6 Jan)
 *   Christmas now: snow, header lights, Santa hat, tree, greeting
 *   New Year  now: confetti, header lights, countdown on 31 Dec, fireworks
 *   Off       nothing on the website
 * The website picks it up within about 2 minutes (its data cache).
 */
const CHOICES = [
  { value: 'auto', icon: '📅', title: 'Auto', note: 'By the dates: Christmas 1–25 Dec, New Year 26 Dec – 6 Jan' },
  { value: 'christmas', icon: '🎄', title: 'Christmas', note: 'Snow, header lights, Santa hat, tree and greeting — now' },
  { value: 'newyear', icon: '🎉', title: 'New Year', note: 'Confetti, header lights, countdown and fireworks — now' },
  { value: 'off', icon: '⏻', title: 'Off', note: 'No decorations on the website' },
];

export default function FestiveSwitch({ value, onSaved }) {
  const toast = useToast();
  const [saving, setSaving] = useState(null);
  const current = value || 'auto';

  const choose = async (next) => {
    if (next === current || saving) return;
    setSaving(next);
    try {
      await api('/settings', { method: 'PUT', body: { settings: { festive_mode: next } } });
      toast(`Festive effects: ${CHOICES.find((c) => c.value === next).title}`);
      onSaved?.();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="card festive-switch">
      <div className="cardhead">
        <div>
          <h2>Festive effects on the website</h2>
          <p>Christmas and New Year decorations. Changes show on the website within about 2 minutes.</p>
        </div>
      </div>
      <div className="festive-switch-options" role="radiogroup" aria-label="Festive effects">
        {CHOICES.map((c) => (
          <button
            key={c.value}
            type="button"
            role="radio"
            aria-checked={current === c.value}
            className={`festive-switch-option ${current === c.value ? 'on' : ''}`}
            disabled={Boolean(saving)}
            onClick={() => choose(c.value)}
          >
            <span className="festive-switch-icon" aria-hidden="true">{c.icon}</span>
            <b>{saving === c.value ? 'Saving…' : c.title}</b>
            <small>{c.note}</small>
          </button>
        ))}
      </div>
    </div>
  );
}
