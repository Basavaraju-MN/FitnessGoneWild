const nodemailer = require('nodemailer');
const { ticketsText } = require('../components/coupon/couponRules');

// Gmail account that sends the emails (GMAIL_APP_PASSWORD is a Google
// "App password", not the normal Gmail password).
const GMAIL_USER = process.env.GMAIL_USER;
const GMAIL_APP_PASSWORD = process.env.GMAIL_APP_PASSWORD;

// Who gets admin alerts; comma separated for several people
const ADMIN_EMAIL = process.env.ADMIN_EMAIL;

// Brevo (brevo.com): emails over its web API (HTTPS). Render's free plan
// blocks the email ports Gmail needs, so with BREVO_API_KEY set Brevo sends.
//   BREVO_API_KEY  Brevo → SMTP & API → API keys
//   MAIL_FROM      a sender verified in Brevo (Senders); default GMAIL_USER
const BREVO_API_KEY = String(process.env.BREVO_API_KEY || '').trim();
const MAIL_FROM = String(process.env.MAIL_FROM || GMAIL_USER || '').trim();

const addresses = (list) => String(list || '').split(',').map((e) => e.trim()).filter(Boolean).map((email) => ({ email }));

// The same sendMail({ from, to, cc, replyTo, subject, text, html, attachments }) as nodemailer
// (attachments: [{ filename, content: Buffer }])
const brevo = {
  async sendMail({ to, cc, replyTo, subject, text, html, attachments }) {
    const ccList = addresses(cc);
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        sender: { name: 'The Fitness Gone Wild', email: MAIL_FROM },
        to: addresses(to),
        ...(ccList.length ? { cc: ccList } : {}),
        ...(replyTo ? { replyTo: { email: replyTo } } : {}),
        subject,
        textContent: text,
        htmlContent: html,
        ...(attachments?.length ? {
          attachment: attachments.map((a) => ({ name: a.filename, content: Buffer.from(a.content).toString('base64') })),
        } : {}),
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new Error(`Brevo ${response.status}: ${body.slice(0, 300)}`);
    }
    return response.json().catch(() => ({}));
  },
};

let transporter = null;

function getTransporter() {
  if (BREVO_API_KEY && MAIL_FROM) return brevo;
  if (!GMAIL_USER || !GMAIL_APP_PASSWORD) return null;

  if (!transporter) {
    transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: { user: GMAIL_USER, pass: GMAIL_APP_PASSWORD },
    });
  }
  return transporter;
}

const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/**
 * Emails the admin when someone downloads a brochure.
 * Returns false (and logs why) instead of throwing, so it never
 * affects the visitor's download.
 */
async function sendBrochureDownloadAlert({ name, phone, email, tripName }) {
  const mailer = getTransporter();

  if (!mailer || !ADMIN_EMAIL) {
    console.warn('Brochure alert email skipped: ADMIN_EMAIL, or BREVO_API_KEY (or GMAIL_USER + GMAIL_APP_PASSWORD), not set');
    return false;
  }

  const digits = String(phone || '').replace(/\D/g, '');
  const whatsapp = `https://wa.me/${digits.length === 10 ? `91${digits}` : digits}`;
  const when = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });

  try {
    await mailer.sendMail({
      from: `"The Fitness Gone Wild" <${GMAIL_USER}>`,
      to: ADMIN_EMAIL,
      subject: `New brochure download: ${name} · ${tripName}`,
      text: [
        'Someone downloaded a brochure on the website.',
        '',
        `Name:  ${name}`,
        `Phone: ${phone}`,
        `Email: ${email || '—'}`,
        `Trek:  ${tripName}`,
        `Time:  ${when}`,
        '',
        `WhatsApp: ${whatsapp}`,
      ].join('\n'),
      html: `
        <div style="font-family:Arial,sans-serif;color:#16211E;max-width:520px">
          <h2 style="color:#0F3D36;margin:0 0 6px">New brochure download</h2>
          <p style="margin:0 0 16px;color:#56655F">Follow up while they are interested.</p>
          <table style="border-collapse:collapse;width:100%">
            <tr><td style="padding:6px 0;color:#56655F;width:80px">Name</td><td><b>${escapeHtml(name)}</b></td></tr>
            <tr><td style="padding:6px 0;color:#56655F">Phone</td><td><b>${escapeHtml(phone)}</b></td></tr>
            <tr><td style="padding:6px 0;color:#56655F">Email</td><td>${escapeHtml(email || '—')}</td></tr>
            <tr><td style="padding:6px 0;color:#56655F">Trek</td><td>${escapeHtml(tripName)}</td></tr>
            <tr><td style="padding:6px 0;color:#56655F">Time</td><td>${escapeHtml(when)}</td></tr>
          </table>
          <p style="margin:20px 0 0">
            <a href="${whatsapp}" style="background:#E4881F;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:bold">Message on WhatsApp</a>
          </p>
        </div>`,
    });
    return true;
  } catch (error) {
    console.error('Brochure alert email failed:', error?.message || error);
    return false;
  }
}

// "Interested" clicks are anonymous and can repeat, so at most one
// email per trip in this window (the email shows the running total).
const INTEREST_EMAIL_GAP_MS = 15 * 60 * 1000;
const lastInterestEmail = new Map(); // tripId -> time of last email

/**
 * Emails the admin when someone clicks "Interested" on a trip.
 * Returns false instead of throwing; never affects the visitor.
 */
async function sendTripInterestAlert({ tripId, tripName, total }) {
  const mailer = getTransporter();

  if (!mailer || !ADMIN_EMAIL) {
    console.warn('Interest alert email skipped: ADMIN_EMAIL, or BREVO_API_KEY (or GMAIL_USER + GMAIL_APP_PASSWORD), not set');
    return false;
  }

  const now = Date.now();
  if (now - (lastInterestEmail.get(tripId) || 0) < INTEREST_EMAIL_GAP_MS) {
    return false; // emailed about this trip recently
  }
  lastInterestEmail.set(tripId, now);

  const when = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });

  try {
    await mailer.sendMail({
      from: `"The Fitness Gone Wild" <${GMAIL_USER}>`,
      to: ADMIN_EMAIL,
      subject: `New interest: ${tripName} (${total} interested)`,
      text: [
        `Someone clicked "Interested" on ${tripName} on the website.`,
        '',
        `Trek:              ${tripName}`,
        `Interested so far: ${total}`,
        `Time:              ${when}`,
        '',
        'Visitors do not leave contact details for this button.',
        'You get at most one of these emails per trek every 15 minutes.',
      ].join('\n'),
      html: `
        <div style="font-family:Arial,sans-serif;color:#16211E;max-width:520px">
          <h2 style="color:#0F3D36;margin:0 0 6px">New interest in a trek</h2>
          <p style="margin:0 0 16px;color:#56655F">Someone clicked <b>Interested</b> on the website.</p>
          <table style="border-collapse:collapse;width:100%">
            <tr><td style="padding:6px 0;color:#56655F;width:140px">Trek</td><td><b>${escapeHtml(tripName)}</b></td></tr>
            <tr><td style="padding:6px 0;color:#56655F">Interested so far</td><td><b>${escapeHtml(total)}</b></td></tr>
            <tr><td style="padding:6px 0;color:#56655F">Time</td><td>${escapeHtml(when)}</td></tr>
          </table>
          <p style="margin:18px 0 0;color:#56655F;font-size:12px">
            Visitors do not leave contact details for this button.
            You get at most one of these emails per trek every 15 minutes.
          </p>
        </div>`,
    });
    return true;
  } catch (error) {
    console.error('Interest alert email failed:', error?.message || error);
    return false;
  }
}

const rupees = (value) =>
  `₹${Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const shortDate = (value) =>
  value
    ? new Date(`${value}T00:00:00`).toLocaleDateString('en-IN', {
        weekday: 'short', day: '2-digit', month: 'short', year: 'numeric',
      })
    : '—';

/**
 * Emails the admin when a customer completes a booking online.
 * Returns false instead of throwing; never affects the booking.
 */
async function sendBookingAlert(booking) {
  const mailer = getTransporter();

  if (!mailer || !ADMIN_EMAIL) {
    console.warn('Booking alert email skipped: ADMIN_EMAIL, or BREVO_API_KEY (or GMAIL_USER + GMAIL_APP_PASSWORD), not set');
    return false;
  }

  const {
    bookingRef, name, phone, email, tripName, startDate, endDate, isCustomTrip,
    people, withTransport, withoutTransport, ticketOptions, pickupLocation,
    tripTotal, amountPaid, balance, isAdvance, couponCode, discount,
  } = booking;

  const dates = endDate && endDate !== startDate
    ? `${shortDate(startDate)} → ${shortDate(endDate)}`
    : shortDate(startDate);
  const transport = ticketsText({ lines: ticketOptions, withTransport, withoutTransport });
  const payment = isAdvance
    ? `Advance ${rupees(amountPaid)} paid · balance ${rupees(balance)} to collect`
    : `Paid in full ${rupees(amountPaid)}`;

  const digits = String(phone || '').replace(/\D/g, '');
  const whatsapp = `https://wa.me/${digits.length === 10 ? `91${digits}` : digits}`;

  const rows = [
    ['Booking', bookingRef || '—'],
    ['Customer', name],
    ['Phone', phone],
    ['Email', email || '—'],
    ['Trek', `${tripName || '—'}${isCustomTrip ? ' (customised)' : ''}`],
    ['Dates', dates],
    ['People', `${people} (${transport || '—'})`],
    ['Pickup', pickupLocation || '—'],
    ...(couponCode && discount > 0 ? [['Coupon', `${couponCode} · − ${rupees(discount)} (after GST)`]] : []),
    ['Trip total', rupees(tripTotal)],
    ['Payment', payment],
  ];

  try {
    await mailer.sendMail({
      from: `"The Fitness Gone Wild" <${GMAIL_USER}>`,
      to: ADMIN_EMAIL,
      subject: `New booking ${bookingRef || ''}: ${name} · ${tripName || ''} · ${people} ${people === 1 ? 'person' : 'people'}`,
      text: [
        'A customer booked on the website.',
        '',
        ...rows.map(([label, value]) => `${label.padEnd(11)} ${value}`),
        '',
        `WhatsApp: ${whatsapp}`,
      ].join('\n'),
      html: `
        <div style="font-family:Arial,sans-serif;color:#16211E;max-width:560px">
          <h2 style="color:#0F3D36;margin:0 0 6px">🎉 New booking</h2>
          <p style="margin:0 0 16px;color:#56655F">A customer booked and paid on the website.</p>
          <table style="border-collapse:collapse;width:100%">
            ${rows.map(([label, value]) => `
              <tr>
                <td style="padding:6px 0;color:#56655F;width:110px;vertical-align:top">${escapeHtml(label)}</td>
                <td style="padding:6px 0"><b>${escapeHtml(value)}</b></td>
              </tr>`).join('')}
          </table>
          <p style="margin:20px 0 0">
            <a href="${whatsapp}" style="background:#E4881F;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:bold">Message on WhatsApp</a>
          </p>
        </div>`,
    });
    return true;
  } catch (error) {
    console.error('Booking alert email failed:', error?.message || error);
    return false;
  }
}

/**
 * Booking confirmation to the customer after a paid website booking, with
 * the invoice PDF attached; ADMIN_EMAIL (the business inbox) gets a copy (CC).
 * Returns false (and logs why) instead of throwing; never affects the booking.
 */
async function sendBookingConfirmation({
  to, name, bookingRef, tripName, startDate, endDate, people, pickupLocation,
  tripTotal, amountPaid, balance, isAdvance, invoiceUrl, pdf, pdfName,
}) {
  const mailer = getTransporter();
  if (!mailer) {
    console.warn('Booking confirmation skipped: BREVO_API_KEY (or GMAIL_USER + GMAIL_APP_PASSWORD) not set');
    return false;
  }
  if (!to) return false; // no email given at booking

  const dates = endDate && endDate !== startDate
    ? `${shortDate(startDate)} → ${shortDate(endDate)}`
    : shortDate(startDate);
  const rows = [
    ['Booking ID', bookingRef || '—'],
    ['Trek', tripName || '—'],
    ['Dates', dates],
    ['People', String(people)],
    ['Pickup', pickupLocation || '—'],
    ['Trip total', `${rupees(tripTotal)} (incl. GST)`],
    ['Paid', rupees(amountPaid)],
    ...(isAdvance && balance > 0 ? [['Balance due', rupees(balance)]] : []),
  ];

  try {
    await mailer.sendMail({
      from: `"The Fitness Gone Wild" <${MAIL_FROM}>`,
      to,
      cc: ADMIN_EMAIL || undefined,
      replyTo: String(ADMIN_EMAIL || '').split(',')[0].trim() || undefined,
      subject: `Booking confirmed ${bookingRef || ''}: ${tripName || 'your trek'}`,
      text: [
        `Hi ${name},`,
        '',
        'Thank you for booking with The Fitness Gone Wild! Your booking is confirmed.',
        '',
        ...rows.map(([label, value]) => `${label.padEnd(12)} ${value}`),
        '',
        ...(invoiceUrl ? [`Your invoice: ${invoiceUrl}`] : []),
        pdf ? 'The invoice is also attached to this email.' : '',
        '',
        'Our team will contact you before the trek with the details.',
        'Questions? Just reply to this email.',
        '',
        'The Fitness Gone Wild',
      ].join('\n'),
      html: `
        <div style="font-family:Arial,sans-serif;color:#16211E;max-width:560px">
          <h2 style="color:#0F3D36;margin:0 0 6px">Your booking is confirmed 🏔️</h2>
          <p style="margin:0 0 16px;color:#56655F">Hi ${escapeHtml(name)}, thank you for booking with The Fitness Gone Wild!</p>
          <table style="border-collapse:collapse;width:100%">
            ${rows.map(([label, value]) => `
              <tr>
                <td style="padding:6px 0;color:#56655F;width:120px;vertical-align:top">${escapeHtml(label)}</td>
                <td style="padding:6px 0"><b>${escapeHtml(value)}</b></td>
              </tr>`).join('')}
          </table>
          ${invoiceUrl ? `
          <p style="margin:20px 0 0">
            <a href="${escapeHtml(invoiceUrl)}" style="background:#E4881F;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:bold">View your invoice</a>
          </p>` : ''}
          ${pdf ? '<p style="margin:12px 0 0;color:#56655F;font-size:13px">The invoice PDF is also attached to this email.</p>' : ''}
          <p style="margin:20px 0 0;color:#56655F">Our team will contact you before the trek with the details. Questions? Just reply to this email.</p>
        </div>`,
      attachments: pdf ? [{ filename: pdfName || `Invoice-${bookingRef}.pdf`, content: pdf }] : undefined,
    });
    return true;
  } catch (error) {
    console.error('Booking confirmation email failed:', error?.message || error);
    return false;
  }
}

module.exports = {
  sendBookingConfirmation,
  sendBrochureDownloadAlert,
  sendTripInterestAlert,
  sendBookingAlert,
};
