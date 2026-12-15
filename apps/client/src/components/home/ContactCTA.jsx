import { WHATSAPP_CHAT_URL } from '../../utils/whatsapp';
export default function ContactCTA() {
  return (
    <section className="cta" id="contact">
      <div className="cta-inner">
        <h2>Still deciding? Ask us anything.</h2>
        <p>Send us where you want to go and when you're free. We'll tell you honestly whether the trip suits you.</p>
        <div className="cta-actions">
          <a className="btn btn-lg" href={WHATSAPP_CHAT_URL} target="_blank" rel="noreferrer"><span className="cta-long">Message us on </span>WhatsApp</a>
          <a className="btn-ghost" href="tel:+918762350551">+91 87623 50551</a>
        </div>
      </div>
    </section>
  );
}
