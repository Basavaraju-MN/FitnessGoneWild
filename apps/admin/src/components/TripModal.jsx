import { useEffect, useRef, useState } from 'react';

import { api } from '../api';
import { siteUrl } from '../assets';
import { CachedImg } from '../imageCache';
import { useAdmin } from '../context';
import { useToast } from './ui';
import { saveTrekInBrochureList } from '../pages/Brochures';
import RichTextEditor, { plainText } from './RichTextEditor';
import TermsEditor, { termsProblem } from './TermsEditor';
import SearchSelect from './SearchSelect';

const MAX_PHOTOS = 5;
const PHOTO_MAX_WIDTH = 1280;
const MIN_PICKUP_POINTS = 2;
const BLURB_MAX = 300; // characters of text (formatting not counted)

const STEPS = [
  { title: 'Trek details', hint: 'Name, price, category' },
  { title: 'Description & itinerary', hint: 'The trek page text' },
  { title: 'Inclusions & pickup', hint: 'What is included, where we pick up' },
  { title: 'Photos', hint: 'Cover and slideshow' },
  { title: 'Terms & policies', hint: 'Shown in the trek page tab' },
];

const DIFFICULTIES = ['Easy', 'Moderate', 'Hard'];

const slugify = (text) =>
  String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

// "2 days" -> 2, "1 Day" -> 1 (saved as duration_days)
const daysFrom = (label) => Math.max(1, parseInt(String(label || '').match(/\d+/)?.[0] || '1', 10));

const emptyPickup = (cityId = '') => ({ name: '', address: '', city_id: cityId });
const emptyPriceOption = () => ({ label: '', price: '' });

// Shrinks a photo to PHOTO_MAX_WIDTH wide WebP (about 30% lighter than JPEG,
// same look) so the website stays fast; JPEG if the browser cannot make WebP
function resizePhoto(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, PHOTO_MAX_WIDTH / img.width);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const context = canvas.getContext('2d');
      context.imageSmoothingQuality = 'high';
      context.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      const webp = canvas.toDataURL('image/webp', 0.78);
      resolve(webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('This file is not a photo the browser can read'));
    };
    img.src = url;
  });
}

/* ---------- Drop zone (click or drag a file onto it) ---------- */
function DropZone({ accept, onFile, className = '', children }) {
  const inputRef = useRef(null);
  const [over, setOver] = useState(false);

  return (
    <div
      className={`dropzone ${over ? 'over' : ''} ${className}`}
      role="button"
      tabIndex={0}
      onClick={() => inputRef.current?.click()}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && inputRef.current?.click()}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const file = e.dataTransfer.files?.[0];
        if (file) onFile(file);
      }}
    >
      {children}
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onFile(file);
          e.target.value = '';
        }}
      />
    </div>
  );
}

/**
 * Centered pop-up to add or edit a trip, in 4 steps. Everything is saved
 * together when you press Save:
 *   details, inclusions/exclusions, pickup points -> database
 *   photos   -> database (trip_photos, by trip id + position), shown at /trip-photo/<id>/<position> (1 = cover)
 * Brochures have their own screen (Brochures).
 */
export default function TripModal({ tripId, categories, onClose, onSaved }) {
  const toast = useToast();
  const isNew = !tripId;

  const [step, setStep] = useState(0);
  const [values, setValues] = useState(null);
  const [photos, setPhotos] = useState({}); // number -> saved photo
  const [photoChanges, setPhotoChanges] = useState({}); // number -> { dataUrl } | { remove: true }
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Regions & Cities (Management menu); empty before regions_cities.sql has run
  const { lookups } = useAdmin();
  const regions = (lookups?.regions || []).filter((r) => Number(r.is_active) || String(r.id) === String(values?.region_id));
  const cities = (lookups?.departureCities || []).filter((c) => Number(c.is_active) || values?.pickup_points?.some((p) => String(p.city_id) === String(c.id)));
  const hasRegions = (lookups?.regions || []).length > 0;
  const firstCityId = cities[0]?.id || '';

  // Load the trip (or start a blank one)
  useEffect(() => {
    if (isNew) {
      setValues({
        status: 'draft', difficulty: 'Easy', badge_style: 'plain',
        category_id: categories[0]?.id || '', is_featured: 0, featured_in_category: 0,
        terms_sections: [], terms_highlights: '',
        region_id: (lookups?.regions || []).find((r) => Number(r.is_active))?.id || '',
        pickup_points: [emptyPickup(firstCityId), emptyPickup(firstCityId)],
        price_options: [],
      });
      return;
    }

    api(`/trips/${tripId}`)
      .then(({ data }) => {
        const pickups = (data.pickup_points || []).map((p) => ({ id: p.id, name: p.name, address: p.address || '', city_id: p.city_id || '' }));
        while (pickups.length < MIN_PICKUP_POINTS) pickups.push(emptyPickup(firstCityId));
        const priceOptions = (data.price_options || []).map((o) => ({ id: o.id, label: o.label, price: o.price }));
        setValues({ ...data, pickup_points: pickups, price_options: priceOptions });
        setPhotos(Object.fromEntries((data.images || []).map((img) => [img.number, img])));
      })
      .catch((err) => {
        toast(err.message, 'error');
        onClose();
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripId, isNew, categories, toast, onClose]);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && !saving && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, saving]);

  if (!values) return null;

  const set = (name, value) => setValues((v) => ({ ...v, [name]: value }));
  const slug = isNew ? slugify(values.name) : values.slug;

  const input = (name, props = {}) => (
    <input value={values[name] ?? ''} onChange={(e) => set(name, e.target.value)} {...props} />
  );

  /* ---------- Pickup points ---------- */
  const setPickup = (index, key, value) =>
    set('pickup_points', values.pickup_points.map((p, i) => (i === index ? { ...p, [key]: value } : p)));
  // A new row takes the city of the row above it
  const addPickup = () => set('pickup_points', [
    ...values.pickup_points,
    emptyPickup(values.pickup_points[values.pickup_points.length - 1]?.city_id || firstCityId),
  ]);
  const removePickup = (index) => set('pickup_points', values.pickup_points.filter((_, i) => i !== index));
  const movePickup = (index, delta) => {
    const list = [...values.pickup_points];
    const target = index + delta;
    if (target < 0 || target >= list.length) return;
    [list[index], list[target]] = [list[target], list[index]];
    set('pickup_points', list);
  };

  /* ---------- Price options ("Chennai to Chennai" ₹4,200) ---------- */
  const setPriceOption = (index, key, value) =>
    set('price_options', values.price_options.map((o, i) => (i === index ? { ...o, [key]: value } : o)));
  const addPriceOption = () => set('price_options', [...(values.price_options || []), emptyPriceOption()]);
  // Options set: their prices replace "Price per person" and With / Without transport
  const hasPriceOptions = (values.price_options || []).length > 0;
  const lowestOptionPrice = () => {
    const prices = (values.price_options || []).map((o) => Number(o.price)).filter((p) => p > 0);
    return prices.length ? Math.min(...prices) : values.price;
  };
  const removePriceOption = (index) => set('price_options', values.price_options.filter((_, i) => i !== index));

  /* ---------- Photos ---------- */
  const photoAt = (n) => {
    const change = photoChanges[n];
    if (change?.remove) return null;
    if (change?.dataUrl) return change.dataUrl;
    return photos[n] ? siteUrl(photos[n].url) : null;
  };

  const pickPhoto = async (n, file) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      toast('Please choose a JPG, PNG or WebP photo', 'error');
      return;
    }
    try {
      setPhotoChanges((c) => ({ ...c, [n]: { dataUrl: null } }));
      const dataUrl = await resizePhoto(file);
      setPhotoChanges((c) => ({ ...c, [n]: { dataUrl } }));
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const removePhoto = (n) =>
    setPhotoChanges((c) => {
      const next = { ...c };
      if (photos[n]) next[n] = { remove: true };
      else delete next[n];
      return next;
    });

  /* ---------- Checks per step ---------- */
  const problemIn = (index) => {
    if (index === 0) {
      if (!String(values.name || '').trim()) return 'Enter the trek name';
      if (!plainText(values.blurb)) return 'Enter a short description';
      if (plainText(values.blurb).length > BLURB_MAX) return `Short description: keep it under ${BLURB_MAX} characters (now ${plainText(values.blurb).length})`;
      if (!values.category_id) return 'Choose a category';
      if (hasRegions && !values.region_id) return 'Choose a region';
      if (!String(values.duration_label || '').trim()) return 'Enter the duration, e.g. 2 days';
      if (!hasPriceOptions && (values.price === '' || values.price === undefined || values.price === null)) return 'Enter the price per person';
      if (isNew && !slug) return 'The trek name needs some letters or numbers (used for the web address)';
      const filled = (values.price_options || []).filter((o) => String(o.label || '').trim() || String(o.price ?? '') !== '');
      if (filled.some((o) => !String(o.label || '').trim())) return 'Give every price option a name, e.g. Chennai to Chennai';
      if (filled.some((o) => !(Number(o.price) > 0))) return 'Enter the price of every price option';
    }
    if (index === 2) {
      const named = values.pickup_points.filter((p) => String(p.name || '').trim());
      if (named.length < MIN_PICKUP_POINTS) return `Add at least ${MIN_PICKUP_POINTS} pickup points`;
      if (cities.length && named.some((p) => !p.city_id)) return 'Choose the departure city of every pickup point';
    }
    if (index === 4) return termsProblem(values.terms_sections);
    return '';
  };

  const goTo = (target) => {
    // Moving forward checks the steps you are leaving
    for (let i = step; i < target; i += 1) {
      const problem = problemIn(i);
      if (problem) {
        setStep(i);
        setError(problem);
        return;
      }
    }
    setError('');
    setStep(target);
  };

  const save = async () => {
    for (let i = 0; i < STEPS.length; i += 1) {
      const problem = problemIn(i);
      if (problem) {
        setStep(i);
        setError(problem);
        return;
      }
    }

    setSaving(true);
    setError('');

    const body = {
      ...values,
      duration_days: daysFrom(values.duration_label),
      // With price options the base price is the cheapest option (cards, lists)
      price: hasPriceOptions ? lowestOptionPrice() : values.price,
      pickup_points: values.pickup_points.filter((p) => String(p.name || '').trim()),
      price_options: (values.price_options || []).filter((o) => String(o.label || '').trim()),
      terms_sections: (values.terms_sections || [])
        .map((t) => ({ title: String(t.title || '').trim(), body: t.body || '' }))
        .filter((t) => t.title || plainText(t.body)),
      terms_highlights: values.terms_highlights || '',
    };
    if (isNew) body.slug = slug;
    else delete body.slug; // existing trips keep their web address and folders

    try {
      let id = tripId;
      if (isNew) {
        ({ data: { id } } = await api('/trips', { method: 'POST', body }));
      } else {
        await api(`/trips/${id}`, { method: 'PUT', body });
      }

      for (const [n, change] of Object.entries(photoChanges)) {
        if (change.remove) {
          await api(`/trips/${id}/images/${n}`, { method: 'DELETE' });
        } else if (change.dataUrl) {
          await api(`/trips/${id}/images`, { method: 'POST', body: { number: Number(n), dataUrl: change.dataUrl } });
        }
      }

      // The Brochures screen shows the new or renamed trek without reading Hostinger
      saveTrekInBrochureList({ id: Number(id), name: values.name, status: values.status, ...(isNew ? { slug } : {}) });

      toast(isNew ? 'Trip added. Add its brochure on the Brochures screen.' : 'Trip saved');
      onSaved(id);
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  };

  const cover = photoAt(1);
  const isLast = step === STEPS.length - 1;

  return (
    <div className="trip-modal-bg" onMouseDown={(e) => e.target === e.currentTarget && !saving && onClose()}>
      <div className="trip-modal" role="dialog" aria-label={isNew ? 'Add new trip' : `Edit ${values.name}`}>
        <div className="trip-modal-head">
          <div>
            <h2>{isNew ? 'Add new trip' : values.name}</h2>
            <small>{isNew ? 'Fill in each step, then save' : 'Change anything, then save'}</small>
          </div>
          <button type="button" className="btn alt" onClick={onClose} disabled={saving} aria-label="Close">✕</button>
        </div>

        {/* ---------- Steps ---------- */}
        <ol className="trip-steps">
          {STEPS.map((s, i) => (
            <li key={s.title}>
              <button
                type="button"
                className={`${i === step ? 'active' : ''} ${i < step ? 'done' : ''}`}
                onClick={() => goTo(i)}
                disabled={saving}
              >
                <span className="step-num">{i < step ? '✓' : i + 1}</span>
                <span className="step-text">
                  <b>{s.title}</b>
                  <small>{s.hint}</small>
                </span>
              </button>
            </li>
          ))}
        </ol>

        <div className="trip-modal-body">
          {/* ===== Step 1: details ===== */}
          {step === 0 && (
            <div className="trip-step-grid">
              <div className="field full">
                <label>Trek name *</label>
                {input('name', { autoFocus: true, placeholder: 'Kudremukh Peak Trek' })}
              </div>

              <div className="field full">
                <label>Other names people search</label>
                {input('search_names', { placeholder: 'Netravathi, Nethravathi Peak', maxLength: 200 })}
                <small className="muted">
                  Other spellings or names, separated by commas. Shown on the trek page so Google finds it for these words too.
                </small>
              </div>

              <div className="field full">
                <label>Short description *</label>
                <RichTextEditor
                  simple
                  value={values.blurb ?? ''}
                  onChange={(html) => set('blurb', html)}
                  placeholder="Shown on the trek card and at the top of the trek page"
                />
                <small>Up to {BLURB_MAX} characters · now {plainText(values.blurb).length}</small>
              </div>

              <div className="field">
                <label>Category *</label>
                <SearchSelect
                  value={values.category_id ?? ''}
                  onChange={(value) => set('category_id', value)}
                  allowEmpty={false}
                  options={categories.map((c) => ({ value: c.id, label: c.name }))}
                />
              </div>
              {hasRegions && (
                <div className="field">
                  <label>Region *</label>
                  <SearchSelect
                    value={values.region_id ?? ''}
                    onChange={(value) => set('region_id', value)}
                    options={regions.map((r) => ({ value: r.id, label: r.name }))}
                  />
                  <small>“Select region” on the website</small>
                </div>
              )}
              <div className="field">
                <label>Difficulty</label>
                <select value={values.difficulty ?? 'Easy'} onChange={(e) => set('difficulty', e.target.value)}>
                  {DIFFICULTIES.map((d) => <option key={d}>{d}</option>)}
                </select>
              </div>

              <div className="field">
                <label>Duration *</label>
                {input('duration_label', { placeholder: '2 days' })}
              </div>
              <div className="field">
                <label>Distance or stay</label>
                {input('distance_label', { placeholder: '14 km' })}
              </div>

              {/* With price options the tickets carry their own prices,
                  so these manual prices are not needed */}
              {!hasPriceOptions && (
                <div className="field">
                  <label>Price per person (₹) *</label>
                  {input('price', { type: 'number', min: 0, step: '0.01' })}
                </div>
              )}
              <div className="field">
                <label>Price note</label>
                {input('price_note', { placeholder: 'per person, transport incl.' })}
              </div>
              <div className="field">
                <label>Reserve slot amount per ticket (₹) <span className="muted">(optional)</span></label>
                {input('advance_per_ticket', { type: 'number', min: 0, step: '1', placeholder: '1500 (default)' })}
                <small className="muted">
                  Leave empty to use the default ₹1,500. Enter an amount to use that for this trip instead (+5% GST). 0 = no reserving.
                </small>
              </div>

              {!hasPriceOptions && (
                <>
                  <div className="field">
                    <label>Without transport (₹)</label>
                    {input('without_transport_price', { type: 'number', min: 0, step: '0.01' })}
                  </div>
                  <div className="field">
                    <label>With transport (₹)</label>
                    {input('with_transport_price', { type: 'number', min: 0, step: '0.01' })}
                  </div>
                </>
              )}

              <div className="field full">
                <label>Price options <span className="muted">(optional)</span></label>
                {(values.price_options || []).length > 0 && (
                  <div className="pickup-list">
                    {values.price_options.map((o, i) => (
                      <div key={o.id || `new-${i}`} className="pickup-row">
                        <span className="pickup-num">{i + 1}</span>
                        <input
                          value={o.label}
                          onChange={(e) => setPriceOption(i, 'label', e.target.value)}
                          placeholder="Name, e.g. Bangalore to Bangalore"
                        />
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={o.price ?? ''}
                          onChange={(e) => setPriceOption(i, 'price', e.target.value)}
                          placeholder="Price per person (₹)"
                        />
                        <div className="pickup-actions">
                          <button type="button" className="remove" onClick={() => removePriceOption(i)} aria-label="Remove price option" title="Remove">✕</button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                <button type="button" className="add-pickup" onClick={addPriceOption}>＋ Add price option</button>
                <small>
                  {(values.price_options || []).length
                    ? 'The booking form shows only these tickets instead of With / Without transport, so those prices are not needed (the cheapest option is shown on the trek card). Name a ticket “Without transport” (or “No transport”) when it has no transport; every other ticket counts as with transport.'
                    : 'None: the booking form shows With transport and Without transport with the prices above. Add options for tickets like “Bangalore to Bangalore”, “Chennai to Chennai”.'}
                </small>
              </div>

              <div className="field">
                <label>Corner badge</label>
                {input('badge_text', { placeholder: 'Best for first-timers' })}
              </div>
              <div className="field">
                <label>Badge style</label>
                <select value={values.badge_style ?? 'plain'} onChange={(e) => set('badge_style', e.target.value)}>
                  <option value="plain">Plain white</option>
                  <option value="amber">Orange</option>
                </select>
              </div>

              <div className="field">
                <label>Status</label>
                <select value={values.status ?? 'draft'} onChange={(e) => set('status', e.target.value)}>
                  <option value="published">Published (live on website)</option>
                  <option value="draft">Draft</option>
                  <option value="archived">Archived</option>
                </select>
              </div>
              <div className="field">
                <label>Web address (automatic)</label>
                <input value={slug || ''} disabled placeholder="Filled from the trek name" />
              </div>

              <div className="field check full featured-row">
                <label>
                  <input
                    type="checkbox"
                    checked={Boolean(Number(values.is_featured))}
                    onChange={(e) => set('is_featured', e.target.checked ? 1 : 0)}
                  />
                  ★ Show in Featured trips
                </label>
              </div>
              {Boolean(Number(values.is_featured)) && (
                <>
                  <div className="field check full">
                    <label>
                      <input
                        type="checkbox"
                        checked={Boolean(Number(values.featured_in_category))}
                        onChange={(e) => set('featured_in_category', e.target.checked ? 1 : 0)}
                      />
                      Also show in its category
                    </label>
                    <small className="muted">
                      Ticked: shown in Featured trips and in its category tab. Not ticked: only in Featured trips.
                    </small>
                  </div>
                  <div className="field">
                    <label>Featured label</label>
                    {input('featured_label', { placeholder: 'Most booked' })}
                  </div>
                  <div className="field">
                    <label>Featured order</label>
                    {input('featured_order', { type: 'number', min: 0 })}
                  </div>
                </>
              )}
            </div>
          )}

          {/* ===== Step 2: description & itinerary ===== */}
          {step === 1 && (
            <div className="trip-step-grid">
              <div className="field full">
                <label>Description</label>
                <RichTextEditor
                  value={values.description ?? ''}
                  onChange={(html) => set('description', html)}
                  placeholder="About the trek: what makes it special, the trail, the views…"
                  height={300}
                />
              </div>
              <div className="field full">
                <label>Itinerary</label>
                <RichTextEditor
                  value={values.itinerary ?? ''}
                  onChange={(html) => set('itinerary', html)}
                  placeholder="Day 1 — 10:00 PM Pickup from Bangalore…"
                  height={380}
                />
              </div>
            </div>
          )}

          {/* ===== Step 3: inclusions, exclusions, pickup points ===== */}
          {step === 2 && (
            <div className="trip-step-grid">
              <div className="field">
                <label>✓ Inclusions</label>
                <textarea
                  rows={8}
                  value={values.inclusions ?? ''}
                  onChange={(e) => set('inclusions', e.target.value)}
                  placeholder={'Return transport from Bangalore\nHomestay on sharing basis\nAll meals (veg)'}
                />
                <small>One item per line</small>
              </div>
              <div className="field">
                <label>✕ Exclusions</label>
                <textarea
                  rows={8}
                  value={values.exclusions ?? ''}
                  onChange={(e) => set('exclusions', e.target.value)}
                  placeholder={'Personal expenses\nMeals not listed above'}
                />
                <small>One item per line</small>
              </div>

              <div className="field full">
                <label>Pickup points * <span className="muted">(at least {MIN_PICKUP_POINTS}, in pickup order)</span></label>
                <div className="pickup-list">
                  {values.pickup_points.map((p, i) => (
                    <div key={p.id || `new-${i}`} className="pickup-row">
                      <span className="pickup-num">{i + 1}</span>
                      {cities.length > 0 && (
                        <SearchSelect
                          className="pickup-city"
                          value={p.city_id ?? ''}
                          onChange={(value) => setPickup(i, 'city_id', value)}
                          ariaLabel="Departure city"
                          placeholder="City…"
                          options={cities.map((c) => ({ value: c.id, label: c.name }))}
                        />
                      )}
                      <input
                        value={p.name}
                        onChange={(e) => setPickup(i, 'name', e.target.value)}
                        placeholder="Name, e.g. Indiranagar"
                      />
                      <input
                        value={p.address}
                        onChange={(e) => setPickup(i, 'address', e.target.value)}
                        placeholder="Landmark, e.g. Karachi Bakery"
                      />
                      <div className="pickup-actions">
                        <button type="button" onClick={() => movePickup(i, -1)} disabled={i === 0} aria-label="Move up">↑</button>
                        <button type="button" onClick={() => movePickup(i, 1)} disabled={i === values.pickup_points.length - 1} aria-label="Move down">↓</button>
                        <button
                          type="button"
                          className="remove"
                          onClick={() => removePickup(i)}
                          disabled={values.pickup_points.length <= MIN_PICKUP_POINTS}
                          aria-label="Remove pickup point"
                          title={values.pickup_points.length <= MIN_PICKUP_POINTS ? `At least ${MIN_PICKUP_POINTS} needed` : 'Remove'}
                        >
                          ✕
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                <button type="button" className="add-pickup" onClick={addPickup}>＋ Add pickup point</button>
                <small>Shown in the website booking form for this trek. The name is saved with each booking.{cities.length > 0 && ' The trek shows as leaving from every city used here.'}</small>
              </div>
            </div>
          )}

          {/* ===== Step 4: photos ===== */}
          {step === 3 && (
            <div className="trip-step-grid">
              <div className="field full">
                <label>Cover photo</label>
                <DropZone accept="image/jpeg,image/png,image/webp" onFile={(f) => pickPhoto(1, f)} className="cover-drop">
                  {cover ? (
                    <>
                      <CachedImg src={cover} alt="Cover" />
                      <span className="drop-change">Click or drop to change</span>
                    </>
                  ) : (
                    <div className="drop-empty">
                      <b>Drop a photo here</b>
                      <span>or click to choose · JPG, PNG or WebP · landscape works best</span>
                    </div>
                  )}
                </DropZone>
                {cover && (
                  <button type="button" className="link danger-link" onClick={() => removePhoto(1)}>Remove cover photo</button>
                )}
                <small>Photos are resized to {PHOTO_MAX_WIDTH}px wide automatically so the website stays fast.</small>
              </div>

              <div className="field full">
                <label>More photos (slideshow)</label>
                <div className="photo-slots">
                  {Array.from({ length: MAX_PHOTOS - 1 }, (_, i) => i + 2).map((n) => {
                    const src = photoAt(n);
                    return (
                      <div key={n} className="photo-slot">
                        <DropZone accept="image/jpeg,image/png,image/webp" onFile={(f) => pickPhoto(n, f)} className="slot-drop">
                          {src ? <CachedImg src={src} alt={`Photo ${n}`} /> : <span>＋<br />{n}</span>}
                        </DropZone>
                        {src && (
                          <button type="button" className="slot-remove" onClick={() => removePhoto(n)} aria-label={`Remove photo ${n}`}>✕</button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              <p className="muted field full">Add or change the brochure PDF on the <b>Brochures</b> screen.</p>
            </div>
          )}

          {/* ===== Step 5: terms & policies (trek page tab) ===== */}
          {step === 4 && (
            <TermsEditor
              tripId={tripId}
              sections={values.terms_sections || []}
              highlights={values.terms_highlights || ''}
              onSections={(list) => set('terms_sections', list)}
              onHighlights={(text) => set('terms_highlights', text)}
            />
          )}

          {error && <div className="error-box" style={{ marginTop: 14 }}>{error}</div>}
        </div>

        <div className="trip-modal-foot">
          <span className="muted">Step {step + 1} of {STEPS.length}</span>
          <div className="foot-buttons">
            <button type="button" className="btn alt" onClick={onClose} disabled={saving}>Cancel</button>
            {step > 0 && (
              <button type="button" className="btn alt" onClick={() => goTo(step - 1)} disabled={saving}>← Back</button>
            )}
            {!isLast && (
              <button type="button" className="btn alt" onClick={() => goTo(step + 1)} disabled={saving}>Next →</button>
            )}
            {(isLast || !isNew) && (
              <button type="button" className="btn" onClick={save} disabled={saving}>
                {saving ? 'Saving…' : isNew ? 'Add trip' : 'Save changes'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
