// Our WhatsApp (connected to AiSensy): one place for the number and links.
// Change the number here and every WhatsApp button of the website follows.

export const WHATSAPP_NUMBER = '918217338071';

// Plain "chat with us" (no message): the AiSensy link, so AiSensy knows the
// chat came from the website
export const WHATSAPP_CHAT_URL = `https://wa.aisensy.com/+${WHATSAPP_NUMBER}`;

// With a ready message ("Hi, I am interested in booking Netravati…"): the
// AiSensy link drops the message, so these open the same number directly
export const whatsappUrl = (text) =>
  (text ? `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(text)}` : WHATSAPP_CHAT_URL);

// Is this link a chat with us? (Meta Pixel "Contact")
export const isOurWhatsApp = (href = '') =>
  href.includes(`wa.me/${WHATSAPP_NUMBER}`) || href.includes(`wa.aisensy.com/+${WHATSAPP_NUMBER}`);
