const express = require('express');

const controller = require('../controller/controller');
const { requireAuth, requireModule, requireTrekLead, requireStaff } = require('../middleware/auth');

const router = express.Router();

// can('bookings') = only roles that may open the Bookings section
const can = requireModule;
// Either of two screens is enough (e.g. vendors are used in Trip Coordination too)
const canAny = (...modules) => (req, res, next) => {
  const ok = modules.some((m) => require('../components/permission/permissionManager').rolesFor(m).includes(req.admin?.role));
  return ok ? next() : requireModule(modules[0])(req, res, next);
};

// Guides and pickup points have their own menus; categories are managed
// from the Treks & Trips screen
const MASTER_MODULES = { guides: 'guides', 'pickup-points': 'pickup-points', categories: 'packages', 'lead-statuses': 'enquiries', regions: 'regions', 'departure-cities': 'regions' };
const canMaster = (req, res, next) => requireModule(MASTER_MODULES[req.params.type] || 'none')(req, res, next);

/* ---------- Public ---------- */
router.post('/auth/login', controller.login);
router.post('/auth/logout', controller.logout);
// Google sends the browser back here; the signed state ties it to an admin
router.get('/google/callback', controller.googleCallback);

/* ---------- Everything below needs a logged-in admin ---------- */
router.use(requireAuth);

router.get('/auth/me', controller.me);
router.post('/auth/change-password', controller.changePassword);

router.get('/lookups', requireStaff, controller.getLookups);
router.get('/dashboard', can('dashboard'), controller.getDashboard);
router.get('/notifications', requireStaff, controller.getNotifications);

// Trek Lead portal (guides with a login): read-only, only their own trips
router.get('/lead/dashboard', requireTrekLead, controller.getLeadDashboard);
router.get('/lead/trips', requireTrekLead, controller.getLeadTrips);
router.get('/lead/trips/:id', requireTrekLead, controller.getLeadTrip);
router.get('/lead/customers', requireTrekLead, controller.getLeadCustomers);
router.get('/lead/bookings/:id', requireTrekLead, controller.getLeadBooking);
// Collect balance through PhonePe (QR / link); the payment is verified with PhonePe
router.post('/lead/bookings/:id/collect', requireTrekLead, controller.collectLeadBalance);
// Cash the guide received (all or part of the balance)
router.post('/lead/bookings/:id/cash', requireTrekLead, controller.recordLeadCash);
// Trip expenses the guide spent (with a bill photo); changeable until reviewed
router.get('/lead/trips/:id/expenses', requireTrekLead, controller.getLeadExpenses);
router.post('/lead/trips/:id/expenses', requireTrekLead, controller.addLeadExpense);
router.put('/lead/expenses/:id', requireTrekLead, controller.updateLeadExpense);
router.delete('/lead/expenses/:id', requireTrekLead, controller.deleteLeadExpense);
router.get('/lead/expenses/:id/receipt', requireTrekLead, controller.getLeadExpenseReceipt);
// The guide's batches (Batch Creation): customers and the batch's expenses
router.get('/lead/batches', requireTrekLead, controller.getLeadBatches);
// The guide's own referred bookings and commission (My Referrals)
router.get('/lead/referrals', requireTrekLead, controller.getLeadReferrals);
router.get('/lead/batches/:id', requireTrekLead, controller.getLeadBatch);
router.get('/lead/batches/:id/expenses', requireTrekLead, controller.getLeadBatchExpenses);
router.post('/lead/batches/:id/expenses', requireTrekLead, controller.addLeadBatchExpense);
router.get('/lead/collections/:orderId', requireTrekLead, controller.getLeadCollection);

router.get('/trips', can('packages'), controller.getTrips);
// Terms & policies: treks to copy from, and one trek's sections
router.get('/trip-terms-sources', can('packages'), controller.getTermsSources);
router.get('/trips/:id/terms', can('packages'), controller.getTripTerms);
router.get('/trips/:id', can('packages'), controller.getTrip);
router.post('/trips', can('packages'), controller.createTrip);
router.put('/trips/:id', can('packages'), controller.updateTrip);
router.post('/trips/:id/images', can('packages'), controller.uploadTripImage);
router.delete('/trips/:id/images/:number', can('packages'), controller.deleteTripImage);

// Brochures screen (PDFs on Hostinger)
router.get('/brochures', can('brochures'), controller.getBrochures);
router.post('/trips/:id/brochure', can('brochures'), controller.uploadTripBrochure);
router.delete('/trips/:id/brochure', can('brochures'), controller.deleteTripBrochure);

router.get('/departures', can('coordination'), controller.getDepartures);
router.get('/departures/:id', can('coordination'), controller.getDeparture);
router.post('/departures', can('coordination'), controller.createDeparture);
router.put('/departures/:id', can('coordination'), controller.updateDeparture);
// Trip groups (Saturday / Sunday, Bus 1 / 2…): own vehicle and guides
router.post('/departures/:id/groups', can('coordination'), controller.createTripGroup);
router.put('/trip-groups/:id', can('coordination'), controller.updateTripGroup);
router.delete('/trip-groups/:id', can('coordination'), controller.deleteTripGroup);
// Batch Creation: trip groups combined (e.g. one bus), all their customers in one list
router.get('/batches', can('batches'), controller.getBatches);
router.get('/batches/groups', can('batches'), controller.getBatchableGroups);
router.get('/batches/:id', can('batches'), controller.getBatch);
router.post('/batches', can('batches'), controller.createBatch);
router.put('/batches/:id', can('batches'), controller.updateBatch);
router.delete('/batches/:id', can('batches'), controller.deleteBatch);
router.get('/batches/:id/expenses', can('batches'), controller.getBatchExpenses);
router.post('/batches/:id/expenses', can('batches'), controller.addBatchExpense);
// Expenses guides added for a trip: review (approve / reject) and bill photos
router.get('/departures/:id/expenses', can('coordination'), controller.getDepartureExpenses);

// B2B: customers exchanged with other vendors. Inside a trip (Trip Coordination)…
router.get('/departures/:id/b2b', can('coordination'), controller.getTripB2B);
router.post('/departures/:id/b2b/inbound', can('coordination'), controller.addB2BInbound);
router.post('/bookings/:id/transfer', can('coordination'), controller.transferBookingB2B);
router.post('/b2b/records/:id/settlements', canAny('coordination', 'b2b'), controller.addB2BSettlement);
router.get('/b2b/records/:id/settlements', canAny('coordination', 'b2b'), controller.getB2BSettlements);
// …vendors (picked in Trip Coordination, managed on the B2B Vendors screen)
router.get('/b2b/vendors', canAny('coordination', 'b2b'), controller.getB2BVendors);
router.post('/b2b/vendors', canAny('coordination', 'b2b'), controller.createB2BVendor);
router.put('/b2b/vendors/:id', can('b2b'), controller.updateB2BVendor);
router.get('/b2b/records', can('b2b'), controller.getB2BRecords);
// One vendor: statement, and settling everything open with them at once
router.get('/b2b/vendors/:id/statement', can('b2b'), controller.getB2BStatement);
router.post('/b2b/vendors/:id/settle', can('b2b'), controller.settleB2BVendor);
// Excel trip report: every payment received, every expense, profit / loss
router.get('/departures/:id/report', can('coordination'), controller.getDepartureReport);
router.post('/departures/:id/expenses', can('coordination'), controller.addOfficeExpense);
// An expense of a trip or of a batch: Trip Coordination or Batch Creation
router.put('/expenses/:id', can(['coordination', 'batches']), controller.updateOfficeExpense);
router.delete('/expenses/:id', can(['coordination', 'batches']), controller.deleteOfficeExpense);
router.patch('/expenses/:id', can(['coordination', 'batches']), controller.reviewExpense);
router.get('/expenses/:id/receipt', can(['coordination', 'batches']), controller.getExpenseReceipt);

router.get('/bookings', can('bookings'), controller.getBookings);
router.get('/bookings/:id', can('bookings'), controller.getBooking);
router.post('/bookings', can('bookings'), controller.createBooking);
router.patch('/bookings/:id', can('bookings'), controller.updateBooking);
// Change date: moves the booking (and its seats) to another date of the trip
router.post('/bookings/:id/move', can('bookings'), controller.moveBooking);
// Some people of the booking cancel (a refund with it needs the Payments screen too)
router.post('/bookings/:id/cancel-people', can('bookings'), controller.cancelBookingPeople);
// Co-travellers: the names of the other people on a booking
router.post('/bookings/:id/travellers', can('bookings'), controller.addBookingTraveller);
router.patch('/booking-travellers/:id', can('bookings'), controller.updateBookingTraveller);
router.delete('/booking-travellers/:id', can('bookings'), controller.removeBookingTraveller);
// Combine bookings of one trip date into a party (each keeps its own money)
router.get('/bookings/:id/party-candidates', can('bookings'), controller.getPartyCandidates);
router.post('/bookings/:id/party', can('bookings'), controller.combineBookings);
router.delete('/bookings/:id/party', can('bookings'), controller.leaveParty);

// Guide Commissions: bookings guides / the team brought, their rate, payouts
router.get('/commissions', can('commissions'), controller.getCommissions);
// :key = g-<guide id> or u-<team member id>
router.get('/commissions/people/:key', can('commissions'), controller.getPersonCommissions);
router.put('/commissions/people/:key/rate', can('commissions'), controller.setCommissionRate);
router.post('/commissions/people/:key/payouts', can('commissions'), controller.createCommissionPayout);
router.delete('/commission-payouts/:id', can('commissions'), controller.deleteGuidePayout);
// Deletes the booking and its payments everywhere: needs Bookings and Payments
router.delete('/bookings/:id', can('bookings'), can('payments'), controller.deleteBooking);
router.post('/bookings/:id/payments', can('bookings'), controller.addBookingPayment);
router.post('/bookings/:id/payment-link', can('bookings'), controller.createPaymentLink);
router.get('/payment-links/:orderId', can('bookings'), controller.getPaymentLink);
router.post('/bookings/:id/invoice', can('bookings'), controller.getInvoiceLink);
router.get('/bookings/:id/invoice.pdf', can('bookings'), controller.getInvoicePdf);
router.get('/bookings/:id/invoices', can('bookings'), controller.getInvoices);
router.post('/bookings/:id/invoice/whatsapp', can('bookings'), controller.sendInvoiceWhatsApp);
router.get('/bookings/:id/whatsapp', can('bookings'), controller.getWhatsappMessages);
router.get('/whatsapp/status', can('bookings'), controller.getWhatsappStatus);
router.post('/bookings/:id/refunds', can('payments'), controller.createRefund);
router.get('/refunds', can('payments'), controller.getRefunds);
router.post('/refunds/:id/check', can('payments'), controller.checkRefund);

router.get('/activity', can('activity'), controller.getActivity);

router.get('/customers', can('customers'), controller.getCustomers);
router.get('/customers/:id', can('customers'), controller.getCustomer);
router.patch('/customers/:id', can('customers'), controller.updateCustomer);

router.get('/enquiries', can('enquiries'), controller.getEnquiries);
router.post('/enquiries', can('enquiries'), controller.createEnquiry);
router.patch('/enquiries/:id', can('enquiries'), controller.updateEnquiry);

router.get('/payments', can('payments'), controller.getPayments);
// Ask PhonePe again about a website payment and book it if it was paid
router.post('/payments/phonepe-check', can('payments'), controller.checkPhonePePayment);

router.get('/masters/:type', canMaster, controller.getMasterList);
router.post('/masters/:type', canMaster, controller.createMaster);
router.put('/masters/:type/:id', canMaster, controller.updateMaster);

router.get('/role-permissions', can('users'), controller.getRolePermissions);
router.put('/role-permissions', can('users'), controller.saveRolePermissions);

// Coupons screen (customers apply them when booking on the website)
router.get('/coupons', can('coupons'), controller.getCoupons);
router.post('/coupons', can('coupons'), controller.createCoupon);
router.put('/coupons/:id', can('coupons'), controller.updateCoupon);
router.delete('/coupons/:id', can('coupons'), controller.deleteCoupon);

router.get('/users', can('users'), controller.getUsers);
// Sales performance (Users & Roles): bookings per sales representative,
// and one representative's bookings
router.get('/users/sales', can('users'), controller.getSalesByRep);
router.get('/users/sales/bookings', can('users'), controller.getSalesBookings);
router.post('/users', can('users'), controller.createUser);
router.put('/users/:id', can('users'), controller.updateUser);
router.post('/users/:id/reset-password', can('users'), controller.resetUserPassword);

router.get('/reviews', can('reviews'), controller.getReviews);
router.patch('/reviews/:id', can('reviews'), controller.updateReview);
router.get('/google/status', can('reviews'), controller.getGoogleStatus);
router.get('/google/connect', can('reviews'), controller.getGoogleConnectUrl);
router.get('/google/locations', can('reviews'), controller.getGoogleLocations);
router.put('/google/location', can('reviews'), controller.setGoogleLocation);
router.post('/google/sync', can('reviews'), controller.syncGoogleReviews);
router.post('/google/disconnect', can('reviews'), controller.disconnectGoogle);

router.get('/hero', can('hero'), controller.getHero);
router.post('/hero', can('hero'), controller.createHero);
router.put('/hero/order', can('hero'), controller.reorderHeroes);
router.put('/hero/timing', can('hero'), controller.saveHeroTiming);
router.put('/hero/:id', can('hero'), controller.updateHero);
router.delete('/hero/:id', can('hero'), controller.deleteHero);

// About page (website /about): texts, page photos, team
router.get('/about', can('about'), controller.getAbout);
router.put('/about', can('about'), controller.saveAbout);
router.put('/about/photos/:slot', can('about'), controller.saveAboutPhoto);
router.delete('/about/photos/:slot', can('about'), controller.deleteAboutPhoto);
router.post('/about/team', can('about'), controller.createAboutMember);
router.put('/about/team/order', can('about'), controller.reorderAboutTeam);
router.put('/about/team/:id', can('about'), controller.updateAboutMember);
router.delete('/about/team/:id', can('about'), controller.deleteAboutMember);

router.get('/settings', can('settings'), controller.getSettings);
router.put('/settings', can('settings'), controller.updateSettings);

module.exports = router;
