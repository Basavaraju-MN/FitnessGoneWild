import { useEffect, useState } from 'react';

import { api, useApi } from '../api';
import { PageHead, useToast } from '../components/ui';
import FestiveSwitch from '../components/FestiveSwitch';

// Settings shown with their own control (not in the general list)
const OWN_CONTROL = ['festive_mode', 'festive_music'];

export default function Settings() {
  const toast = useToast();
  const { data, loading, error, reload } = useApi('/settings');
  const [values, setValues] = useState({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (data) {
      setValues(Object.fromEntries(data.map((s) => [s.setting_key, s.setting_value])));
    }
  }, [data]);

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      // The festive switch saves on its own
      const general = Object.fromEntries(Object.entries(values).filter(([key]) => !OWN_CONTROL.includes(key)));
      await api('/settings', { method: 'PUT', body: { settings: general } });
      toast('Settings saved');
      reload();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHead title="Settings" subtitle="Business details stored in the settings table." />

      {error && <div className="error-box">{error}</div>}
      {loading && !data && <div className="loading">Loading…</div>}

      {data && (
        <FestiveSwitch
          value={data.find((s) => s.setting_key === 'festive_mode')?.setting_value}
          music={data.find((s) => s.setting_key === 'festive_music')?.setting_value}
          onSaved={reload}
        />
      )}

      {data && (
        <div className="card">
          <div className="cardhead"><h2>General Settings</h2></div>
          <form className="form" onSubmit={save}>
            {data.length === 0 && <p className="muted full">No settings yet. Run admin_portal.sql to add the defaults.</p>}
            {data.filter((s) => !OWN_CONTROL.includes(s.setting_key)).map((setting) => (
              <div className="field" key={setting.setting_key}>
                <label htmlFor={setting.setting_key}>{setting.label}</label>
                <input
                  id={setting.setting_key}
                  value={values[setting.setting_key] ?? ''}
                  onChange={(e) => setValues((v) => ({ ...v, [setting.setting_key]: e.target.value }))}
                />
                <small>{setting.setting_key}</small>
              </div>
            ))}
            <div className="notice warn full">
              These values are stored for reference. The website still uses its own built-in prices, GST and contact details.
            </div>
            <div className="full">
              <button className="btn" disabled={saving || !data.length}>{saving ? 'Saving…' : 'Save Settings'}</button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
