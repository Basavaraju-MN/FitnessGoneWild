import { useEffect, useState } from 'react';
import { loadCategories, savedCategories } from '../../api/tripStore';

export default function Footer() {
  const [tripCategories, setTripCategories] = useState(savedCategories() || []);

  useEffect(() => {
    const fetchTripCategories = async () => {
      try {
        // Same request as the trips section (shared, not fetched twice)
        const categories = await loadCategories();
        setTripCategories(Array.isArray(categories) ? categories : []);
      } catch (error) {
        console.error('Failed to load footer trip categories:', error);
      }
    };

    fetchTripCategories();
  }, []);

  return (
    <footer className="site-footer">
      <div className="footer-grid">
        <div className="footer-brand">
          {/* Light box behind the logo so its dark colours show on the dark footer (global.css) */}
          <img className="footer-brand-logo" src="/images/logo-330.webp" alt="The Fitness Gone Wild" width="134" height="88" />
          <div className="footer-brand-name">
            <h3>The Fitness Gone Wild</h3>
            <p>Experience with us</p>
          </div>
          <p className="footer-note">Running treks and trips since 2018, from the Western Ghats to the Himalayas.</p>
        </div>
        <div className="footer-trips">
          <h4>Trips</h4>
          <ul>
            {tripCategories.length > 0 ? (
              tripCategories.map((category) => (
                <li key={category.id}>
                  <a href="/#trips">{category.name}</a>
                </li>
              ))
            ) : (
              <li><a href="/#trips">Trips</a></li>
            )}
          </ul>
        </div>
        <div className="footer-company">
          <h4>Company</h4>
          <ul>
            <li><a href="/about">About us</a></li>
            <li><a href="/#why">Why choose us</a></li>
            <li><a href="/#reviews">Reviews</a></li>
            <li><a href="/#faq">FAQ</a></li>
            <li><a href="/#contact">Contact</a></li>
          </ul>
        </div>
        <div className="footer-contact">
          <h4>Reach us</h4>
          <ul>
            <li><a href="tel:+918762350551">+91 87623 50551</a></li>
            <li><a href="mailto:gonewildfitness@gmail.com">gonewildfitness<wbr />@gmail.com</a></li>
            <li>Rajajinagar, Bengaluru</li>
            <li>
              <a
                href="https://instagram.com/thefitnessgonewild"
                target="_blank"
                rel="noreferrer"
              >
                Instagram
              </a>
            </li>
          </ul>
        </div>
      </div>
      <p className="copyright">© 2026 The Fitness Gone Wild · All rights reserved</p>
    </footer>
  );
}
