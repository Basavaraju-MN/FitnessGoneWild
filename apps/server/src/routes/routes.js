const express = require('express');

const router = express.Router();


// router.post(
//   '/:action',
//   phonepeController.processPhonePe
// );

const controller = require('../controller/controller');


router.get('/trek-category', controller.getTrekCategories);

router.get('/site-filters', controller.getSiteFilters);

router.get('/get-all-trek-details', controller.getTrekDetails);

router.get('/featured-trips', controller.getFeaturedTrips);

router.get('/trek', controller.getTrekBySlug);

router.get('/reviews', controller.getReviews);

router.get('/hero', controller.getHero);

// About page: texts, founder and team (edited in the admin)
router.get('/about', controller.getAbout);

router.get('/why-us', controller.getWhyUs);

router.get('/faq', controller.getFaq);

// Christmas / New Year effects: on, off or by the dates (admin → Settings)
router.get('/festive', controller.getFestive);

router.get('/pickup-points', controller.getPickupPoints);

// Booking dates of a trek (Trip Coordination), open or sold out
router.get('/trek-dates', controller.getTrekDates);

// Coupons: offers shown for a trek, and "Apply" on the booking pop-up
router.get('/coupons', controller.getCoupons);
router.post('/coupons/check', controller.checkCoupon);

router.get('/trip-terms', controller.getTripTerms);

router.post('/trip-interest', controller.createTripInterest);

router.post('/brochure-download', controller.downloadBroucher)

router.post('/create-payment', controller.createPhonePePayment);

router.get('/payment-status/:merchantOrderId', controller.checkPhonePePaymentStatus);

router.post('/webhook', controller.phonePeWebhook);

router.post('/payment-success', controller.paymentSuccess);

module.exports = router;