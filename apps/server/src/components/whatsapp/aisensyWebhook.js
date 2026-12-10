// AiSensy → website: every WhatsApp message a customer sends to our AiSensy
// number becomes a lead in the admin's Enquiries & Leads (source: whatsapp),
// the same way as Meta's own webhook (whatsappLeads.js): one lead per number
// per 30 days, the trek named in the message, and the ad it came from.
//
// AiSensy → Developer Hub → Project Webhooks:
//   URL     https://thefitnessgonewild.in/api/aisensy/webhook
//   Topics  message.sender.user  (a customer sends us a message: the lead)
//           contact.created      (a new contact: its WhatsApp name)
//   Secret  the webhook's shared secret → Render env AISENSY_WEBHOOK_SECRET
//
// AiSensy signs each request: X-AiSensy-Signature = HMAC-SHA256(secret, body)
// in hex. It expects a 2xx within 5 s and may send a notification more than
// once (same notification id), so we answer at once, then work, skipping repeats.
const crypto = require('crypto');
const { executeQuery } = require('../../db/connection');
const { recordWhatsAppLead, localPhone } = require('./whatsappLeads');

const secret = () => String(process.env.AISENSY_WEBHOOK_SECRET || '').trim();

const queries = {
  // A lead made before we knew the customer's WhatsApp name: give it the name
  nameLead: `UPDATE enquiries SET name = ?
             WHERE phone = ? AND source = 'whatsapp' AND name = 'WhatsApp customer'
               AND received_at >= NOW() - INTERVAL 30 DAY`,
};

// Notifications already handled (AiSensy delivers "at least once")
const seen = new Map(); // id -> time
function alreadySeen(id) {
  if (!id) return false;
  const now = Date.now();
  for (const [key, at] of seen) if (now - at > 60 * 60 * 1000) seen.delete(key); else break;
  if (seen.has(id)) return true;
  seen.set(id, now);
  if (seen.size > 2000) seen.delete(seen.keys().next().value);
  return false;
}

// WhatsApp names from contact.created (the message itself has no name)
const names = new Map(); // phone digits -> name
const rememberName = (phone, name) => {
  if (!phone || !name) return;
  names.set(phone, String(name).slice(0, 120));
  if (names.size > 5000) names.delete(names.keys().next().value);
};

const digits = (value) => String(value || '').replace(/\D/g, '');

function validSignature(raw, given) {
  const key = secret();
  if (!key) return true; // not set up yet: accepted (see the warning on start)
  if (!given) return false;
  const sign = (text) => crypto.createHmac('sha256', key).update(text).digest('hex');
  const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
  const wanted = String(given).trim().replace(/^sha256=/i, '').toLowerCase();
  // AiSensy signs the body; their own example signs JSON.stringify(body), so both are accepted
  let candidates = [sign(raw)];
  try { candidates.push(sign(JSON.stringify(JSON.parse(raw.toString('utf8'))))); } catch { /* not JSON */ }
  candidates = [...new Set(candidates)];
  return candidates.some((c) => same(c, wanted));
}

// What the customer wrote, whatever shape AiSensy's message_content has
function contentText(content, type) {
  if (content == null) return '';
  if (typeof content === 'string') return content;
  const c = content;
  return String(
    c.text?.body ?? (typeof c.text === 'string' ? c.text : null)
    ?? c.body ?? c.message ?? c.caption
    ?? c.interactive?.button_reply?.title ?? c.interactive?.list_reply?.title
    ?? c.button?.text ?? c.button_reply?.title
    ?? c[String(type || '').toLowerCase()]?.caption
    ?? (type ? `(${String(type).toLowerCase()})` : '(message)')
  );
}

// An AiSensy message → the shape whatsappLeads.js knows (Meta's)
function toMetaMessage(m) {
  const content = m.message_content || {};
  const type = String(m.message_type || 'text').toLowerCase();
  return {
    from: digits(m.phone_number),
    type: 'text',
    text: { body: contentText(content, type) },
    // a click-to-WhatsApp ad (Instagram / Facebook), when AiSensy passes it on
    referral: content.referral || m.referral || undefined,
  };
}

async function handle(notification) {
  const data = notification.data || {};
  switch (notification.topic) {
    case 'contact.created': {
      const contact = data.contact || {};
      const phone = digits(contact.phone_number);
      rememberName(phone, contact.name);
      if (phone && contact.name) {
        await executeQuery(queries.nameLead, [String(contact.name).slice(0, 120), localPhone(phone)]).catch(() => {});
      }
      return;
    }
    case 'message.sender.user':
    case 'message.created': {
      const m = data.message || {};
      // message.created is also our own / broadcast messages: only the customer's
      const sender = String(m.sender || '').toUpperCase();
      if (notification.topic === 'message.created' && sender && sender !== 'USER') return;
      const message = toMetaMessage(m);
      if (!message.from) return;
      const name = names.get(message.from);
      await recordWhatsAppLead(message, name ? [{ wa_id: message.from, profile: { name } }] : []);
      return;
    }
    default:
      // other topics (status updates, campaigns, …) are not needed here
  }
}

// POST /api/aisensy/webhook (raw body: the signature is over the exact bytes)
async function receiveWebhook(req, res) {
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));
  if (!validSignature(raw, req.get('x-aisensy-signature'))) {
    console.warn('AiSensy webhook: signature did not match (check AISENSY_WEBHOOK_SECRET)');
    return res.sendStatus(401);
  }
  res.sendStatus(200); // at once: AiSensy wants an answer within 5 s

  try {
    const notification = JSON.parse(raw.toString('utf8') || '{}');
    // Every delivery in the Render log (number shortened), to see that AiSensy sends
    const m = notification.data?.message || notification.data?.contact || {};
    const who = digits(m.phone_number);
    console.log(`AiSensy webhook: ${notification.topic || 'no topic'} (attempt ${notification.delivery_attempt ?? 1})${who ? ` from …${who.slice(-4)}` : ''}${m.sender ? ` sender ${m.sender}` : ''}${m.message_type ? ` type ${m.message_type}` : ''}`);
    // Agent / tag events (to match AiSensy sales people to admin users):
    // the whole event, phone numbers shortened, so we can see what AiSensy sends
    if (/^contact\.(chat|tag|attribute)\./.test(String(notification.topic || ''))) {
      const shown = JSON.stringify(notification).replace(/\d{6,}(\d{4})/g, '…$1').slice(0, 3000);
      console.log(`AiSensy webhook detail: ${shown}`);
    }
    if (alreadySeen(notification.id)) return;
    await handle(notification);
  } catch (error) {
    console.error('AiSensy webhook failed:', error?.message || error);
  }
}

if (!secret()) {
  console.warn('AiSensy webhook: AISENSY_WEBHOOK_SECRET is not set, so requests are not verified');
}

module.exports = { receiveWebhook, contentText, toMetaMessage, validSignature };
