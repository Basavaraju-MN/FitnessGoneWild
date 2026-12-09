import { useEffect, useRef, useState, lazy, Suspense } from 'react';
import '../../styles/trekcard.css'
import RichText from '../common/RichText';
import FadeImage from '../common/FadeImage';
// Loaded when a visitor opens it, so the home page starts faster
const BookingModal = lazy(() => import('../booking/BookingModal'));
import { API_BASE_URL, getDownloadFileName } from '../../api/treks';
import { trackBrochureLead, trackContact } from '../../utils/metaPixel';
import { getTrafficSource } from '../../utils/trafficSource';
import useTrekImages, { FALLBACK_IMAGE } from '../../hooks/useTrekImages';
import usePhotoRatio from '../../hooks/usePhotoRatio';
import { MapPin } from 'lucide-react';
import { fromLabel, usePlaces } from '../../context/PlacesContext';
import { whatsappUrl } from '../../utils/whatsapp';
import {
  getDisplayPrice,
  showsDifficulty,
  showsDistance,
  tripWord,
} from '../../utils/tripPricing';

const formatDisplayPrice = (price) => {
  const numericPrice = Number(price || 0);

  return new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(numericPrice);
};

const getPriceNote = (trip) => {
  const rawNote = trip?.price_note || 'per person';

  if (typeof rawNote !== 'string') {
    return 'per person';
  }

  const cleaned = rawNote
    .replace(/\bwith transportation\b/gi, '')
    .replace(/\btransportation included\b/gi, '')
    .replace(/\btransport included\b/gi, '')
    .replace(/\bwithout transportation\b/gi, '')
    .replace(/[,\-]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return cleaned || 'per person';
};

export default function TrekCard({ trek, onClick }) {
  const { city } = usePlaces();
  const from = fromLabel(trek, city);
  const [currentImage, setCurrentImage] = useState(0);
  const [isVisible, setIsVisible] = useState(false);

  // Brochure modal state
  const [showBrochureModal, setShowBrochureModal] = useState(false);
  // "Book Now" on the card: the booking pop-up, without opening the trek page
  const [showBooking, setShowBooking] = useState(false);
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [isDownloading, setIsDownloading] = useState(false);
  const [brochureError, setBrochureError] = useState('');

  const cardRef = useRef(null);
  // Photos change by themselves only while the mouse is over the card (the
  // arrows always work), so a visitor does not download every trek photo
  const [hovered, setHovered] = useState(false);


  // The trek's photos, in order (cover first)
  // Cards are at most ~420px wide: a smaller, compressed copy of each photo
  const images = useTrekImages(trek, 420);
  // Cover photo shape for the photo box on phones (read once the card is near
  // the screen); never taller than 3:2, so the card stays short on a phone
  const ratio = usePhotoRatio(images[0], isVisible, 1.5);

  /*
   * Reset image when trek changes.
   */
  useEffect(() => {
    setCurrentImage(0);
  }, [trek.slug, images.length]);

  /*
   * Detect when card is visible.
   */
  useEffect(() => {
    const card = cardRef.current;

    if (!card || !('IntersectionObserver' in window)) {
      setIsVisible(true);
      return undefined;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        setIsVisible(entry.isIntersecting);
      },
      {
        rootMargin: '200px 0px',
      }
    );

    observer.observe(card);

    return () => observer.disconnect();
  }, []);

  /*
   * Automatic slideshow while the mouse is over the card: the first photo
   * changes soon after, then every 2 seconds (each one fades in).
   */
  useEffect(() => {
    if (images.length <= 1 || !isVisible || !hovered) {
      return undefined;
    }

    const next = () => setCurrentImage((previous) => (previous + 1) % images.length);
    let interval;
    const first = setTimeout(() => {
      next();
      interval = setInterval(next, 2000);
    }, 900);

    return () => {
      clearTimeout(first);
      clearInterval(interval);
    };
  }, [trek.slug, isVisible, images.length, hovered]);

  /*
   * Previous image.
   */
  const handlePrevious = () => {
    setCurrentImage((previous) => {
      if (previous === 0) {
        return images.length - 1;
      }

      return previous - 1;
    });
  };

  /*
   * Next image.
   */
  const handleNext = () => {
    setCurrentImage((previous) => {
      return (previous + 1) % images.length;
    });
  };

  /*
   * Open brochure modal.
   */
  const handleBrochure = () => {
    setName('');
    setMobile('');
    setBrochureError('');
    setShowBrochureModal(true);
  };

  const handleWhatsApp = () => {
    trackContact('whatsapp', trek);
    const message =
      `Hi, I am interested in booking ${trek.name}.`;

    window.open(
      whatsappUrl(message),
      '_blank',
      'noopener,noreferrer'
    );
  };

  /*
   * Close brochure modal.
   */
  const handleCloseBrochureModal = () => {
    if (isDownloading) {
      return;
    }

    setShowBrochureModal(false);
    setName('');
    setMobile('');
    setBrochureError('');
  };

  /*
   * Download brochure.
   *
   * Only trip_id, name and mobile are sent.
   *
   * The backend should find the trip and brochure details
   * using trip_id.
   */
  const handleBrochureDownload = async (event) => {
    event.preventDefault();

    setBrochureError('');

    const trimmedName = name.trim();
    const trimmedMobile = mobile.trim();

    /*
     * Name validation.
     */
    if (!trimmedName) {
      setBrochureError('Please enter your name.');
      return;
    }

    /*
     * Mobile validation.
     */
    if (!/^[6-9]\d{9}$/.test(trimmedMobile)) {
      setBrochureError(
        'Please enter a valid 10-digit mobile number.'
      );
      return;
    }

    /*
     * Trip ID validation.
     */
    if (!trek?.id) {
      setBrochureError(
        `Unable to identify this ${tripWord(trek)}. Please try again.`
      );
      return;
    }

    try {
      setIsDownloading(true);

      const response = await fetch(
        `${API_BASE_URL}/brochure-download`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            trip_id: trek.id,
            name: trimmedName,
            phone: trimmedMobile,
            email: null,
            city: null,
            ...getTrafficSource(),
          }),
        }
      );

      /*
       * Backend returns JSON only for errors.
       */
      if (!response.ok) {
        let errorMessage =
          'Unable to download brochure.';

        try {
          const errorData = await response.json();

          errorMessage =
            errorData.message || errorMessage;
        } catch {
          // Response is not JSON
        }

        throw new Error(errorMessage);
      }

      /*
       * Backend returns the actual PDF.
       */
      const blob = await response.blob();

      /*
       * Get filename from backend response.
       */
      const contentDisposition =
        response.headers.get('Content-Disposition');

      const fileName = getDownloadFileName(
        contentDisposition,
        `${trek.name || 'brochure'}.pdf`
      );

      /*
       * Create temporary download URL.
       */
      const downloadUrl =
        window.URL.createObjectURL(blob);

      const link = document.createElement('a');

      link.href = downloadUrl;
      link.download = fileName;

      document.body.appendChild(link);

      link.click();

      link.remove();

      window.URL.revokeObjectURL(downloadUrl);

      /*
       * Close modal after successful download.
       */
      setShowBrochureModal(false);
      trackBrochureLead(trek);
      setName('');
      setMobile('');
      setBrochureError('');

    } catch (error) {
      console.error(
        'Brochure download error:',
        error
      );

      setBrochureError(
        error.message ||
        'Something went wrong. Please try again.'
      );
    } finally {
      setIsDownloading(false);
    }
  };

  /*
   * Image fallback when even the first image is missing.
   */
  const handleImageError = (event) => {
    event.currentTarget.onerror = null;
    event.currentTarget.src = FALLBACK_IMAGE;
  };

  return (
    <>
      <article
        className="trek-card"
        ref={cardRef}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onClick={onClick}
        role="button"
        tabIndex={0}
        style={{ cursor: 'pointer' }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            onClick();
          }
        }}
      >
        {/* ========================= */}
        {/* IMAGE SLIDESHOW */}
        {/* ========================= */}

        {/* --photo: blurred fill behind the whole photo on phones (CSS) */}
        <div className="thumb" style={{ '--photo': `url("${images[currentImage] ?? images[0]}")`, '--ratio': ratio || undefined }}>
          <FadeImage
            src={images[currentImage] ?? images[0]}
            alt={trek.name}
            loading="lazy"
            decoding="async"
            fetchPriority="low"
            style={{ cursor: 'default' }}
            onError={handleImageError}
            onClick={(event) => {
              event.stopPropagation();
            }}
          />

          {/* Badge */}
          {trek.badge_text && (
            <span
              className={`tag ${trek.badge_style === 'amber'
                  ? 'tag-hot'
                  : ''
                }`}
            >
              {trek.badge_text}
            </span>
          )}

          {/* Previous button */}
          {images.length > 1 && (
            <button
              type="button"
              className="trek-slider-btn trek-slider-btn-prev"
              style={{ cursor: 'pointer' }}
              onClick={(event) => {
                event.stopPropagation();
                handlePrevious();
              }}
              aria-label="Previous image"
            >
              ‹
            </button>
          )}

          {/* Next button */}
          {images.length > 1 && (
            <button
              type="button"
              className="trek-slider-btn trek-slider-btn-next"
              style={{ cursor: 'pointer' }}
              onClick={(event) => {
                event.stopPropagation();
                handleNext();
              }}
              aria-label="Next image"
            >
              ›
            </button>
          )}

          {/* Dots */}
          {images.length > 1 && (
            <div className="trek-slider-dots">
              {images.map((image, index) => (
                <button
                  key={image}
                  type="button"
                  className={`trek-slider-dot ${currentImage === index
                      ? 'active'
                      : ''
                    }`}
                  style={{ cursor: 'pointer' }}
                  onClick={(event) => {
                    event.stopPropagation();
                    setCurrentImage(index);
                  }}
                  aria-label={`Go to image ${index + 1
                    }`}
                />
              ))}
            </div>
          )}
        </div>

        {/* ========================= */}
        {/* CARD CONTENT */}
        {/* ========================= */}

        <div className="card-body">
          {trek.region && <span className="card-region">{trek.region.name}</span>}
          <h3>{trek.name}</h3>

          <RichText className="card-blurb" html={trek.blurb} />

          <div className="info">
            {from && (
              <span className="info-from">
                <MapPin size={12} aria-hidden="true" /> From {from}
              </span>
            )}
            <span>{trek.duration_label}</span>
            {showsDifficulty(trek) && <span>{trek.difficulty}</span>}
            {showsDistance(trek) && <span>{trek.distance_label}</span>}
          </div>

          {/* Price, then Enquiry + Book Now, brochure underneath */}
          <div className="price-row">
            <div className="price">
              <strong>
                ₹
                {formatDisplayPrice(
                  getDisplayPrice(trek)
                )}
              </strong>

              <small>{getPriceNote(trek)}</small>
            </div>
          </div>

          <div className="card-actions">
            <button
              type="button"
              className="enquiry-btn"
              onClick={(event) => {
                event.stopPropagation();
                handleWhatsApp();
              }}
            >
              Enquiry ↗
            </button>

            {/* Opens the booking pop-up straight away. Not for "Featured only"
                trips (same rule as canBook on the trek page) */}
            {(Number(trek.is_featured) !== 1 || Number(trek.featured_in_category) === 1) && (
            <button
              type="button"
              className="book-btn"
              onClick={(event) => {
                event.stopPropagation();
                setShowBooking(true);
              }}
            >
              Book Now ↗
            </button>
            )}
          </div>

          <button
            className="outline brochure-btn"
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              handleBrochure();
            }}
          >
            {/* Phones show just "↓ Brochure" (beside the price) */}
            ↓ <span className="brochure-word">Download brochure</span><span className="brochure-short">Brochure</span>
          </button>
        </div>
      </article>

      {/* ========================= */}
      {/* BROCHURE MODAL */}
      {/* ========================= */}

      {showBrochureModal && (
        <div
          className="brochure-modal-overlay"
          onClick={handleCloseBrochureModal}
        >
          <div
            className="brochure-modal"
            onClick={(event) =>
              event.stopPropagation()
            }
          >
            {/* Close */}
            <button
              type="button"
              className="brochure-modal-close"
              onClick={handleCloseBrochureModal}
              disabled={isDownloading}
              aria-label="Close"
            >
              ×
            </button>

            {/* Header */}
            <div className="brochure-modal-header">
              <h2>Download Brochure</h2>

              <p>
                Enter your details to download the{' '}
                <strong>{trek.name}</strong> brochure.
              </p>
            </div>

            {/* Form */}
            <form
              className="brochure-form"
              onSubmit={handleBrochureDownload}
            >
              {/* Name */}
              <div className="brochure-form-group">
                <label
                  htmlFor={`brochure-name-${trek.id}`}
                >
                  Name
                </label>

                <input
                  id={`brochure-name-${trek.id}`}
                  type="text"
                  value={name}
                  onChange={(event) =>
                    setName(event.target.value)
                  }
                  placeholder="Enter your name"
                  disabled={isDownloading}
                  autoComplete="name"
                  required
                />
              </div>

              {/* Mobile */}
              <div className="brochure-form-group">
                <label
                  htmlFor={`brochure-mobile-${trek.id}`}
                >
                  Mobile Number
                </label>

                <input
                  id={`brochure-mobile-${trek.id}`}
                  type="tel"
                  value={mobile}
                  onChange={(event) => {
                    const value =
                      event.target.value
                        .replace(/\D/g, '')
                        .slice(0, 10);

                    setMobile(value);
                  }}
                  placeholder="Enter 10-digit mobile number"
                  disabled={isDownloading}
                  maxLength={10}
                  inputMode="numeric"
                  autoComplete="tel"
                  required
                />
              </div>

              {/* Error */}
              {brochureError && (
                <div
                  className="brochure-form-error"
                  role="alert"
                >
                  {brochureError}
                </div>
              )}

              {/* Download */}
              <button
                type="submit"
                className="brochure-download-btn"
                disabled={isDownloading}
              >
                {isDownloading
                  ? 'Downloading...'
                  : 'Download Brochure'}
              </button>
            </form>
          </div>
        </div>
      )}

      {showBooking && (
        <Suspense fallback={null}>
        <BookingModal trek={trek} onClose={() => setShowBooking(false)} />
        </Suspense>
      )}
    </>
  );
}