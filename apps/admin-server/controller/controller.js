// All admin API handlers, in the same order as routes/routes.js.
// Each one: read the request -> call the screen's manager (components/<screen>/) -> send the response.
// Errors go to next(error); app.js turns them into the JSON error reply.
const { cookieName, sessionHours, isProduction } = require('../config');
const authManager = require('../components/auth/authManager');
const dashboardManager = require('../components/dashboard/dashboardManager');
const notificationManager = require('../components/notification/notificationManager');
const lookupManager = require('../components/lookup/lookupManager');
const packageManager = require('../components/package/packageManager');
const coordinationManager = require('../components/coordination/coordinationManager');
const bookingManager = require('../components/booking/bookingManager');
const customerManager = require('../components/customer/customerManager');
const enquiryManager = require('../components/enquiry/enquiryManager');
const paymentManager = require('../components/payment/paymentManager');
const masterManager = require('../components/master/masterManager');
const userManager = require('../components/user/userManager');
const settingManager = require('../components/setting/settingManager');
const reviewManager = require('../components/review/reviewManager');
const activityManager = require('../components/activity/activityManager');
const refundManager = require('../components/refund/refundManager');
const heroManager = require('../components/hero/heroManager');
const couponManager = require('../components/coupon/couponManager');
const trekLeadManager = require('../components/trekLead/trekLeadManager');
const expenseManager = require('../components/trekLead/expenseManager');

// Session cookie: the admin is on the same site as its API
// (thefitnessgonewild.in/admin and /api/admin; localhost ports locally)
const cookieOptions = {
  httpOnly: true,
  secure: isProduction,
  sameSite: 'lax',
  path: '/',
  maxAge: sessionHours * 60 * 60 * 1000,
};

const idParam = (req) => Number(req.params.id);

/* =====================================================================
   AUTH
   ===================================================================== */

exports.login = async (req, res, next) => {
  try {
    const { user, token } = await authManager.login(req.body?.username, req.body?.password);
    res.cookie(cookieName, token, cookieOptions);
    return res.status(200).json({ success: true, message: 'Logged in', data: user });
  } catch (error) {
    return next(error);
  }
};

exports.logout = async (req, res, next) => {
  try {
    res.clearCookie(cookieName, { ...cookieOptions, maxAge: undefined });
    return res.status(200).json({ success: true, message: 'Logged out', data: true });
  } catch (error) {
    return next(error);
  }
};

exports.me = async (req, res, next) => {
  try {
    return res.status(200).json({ success: true, message: 'Current user', data: authManager.publicUser(req.admin) });
  } catch (error) {
    return next(error);
  }
};

exports.changePassword = async (req, res, next) => {
  try {
    await authManager.changePassword(req.admin, req.body || {});
    return res.status(200).json({ success: true, message: 'Password changed', data: true });
  } catch (error) {
    return next(error);
  }
};

/* =====================================================================
   DASHBOARD, NOTIFICATIONS, LOOKUPS
   ===================================================================== */

exports.getLookups = async (req, res, next) => {
  try {
    const data = await lookupManager.getLookups();
    return res.status(200).json({ success: true, message: 'Lookups fetched successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.getDashboard = async (req, res, next) => {
  try {
    const data = await dashboardManager.getDashboard(req.admin);
    return res.status(200).json({ success: true, message: 'Dashboard fetched successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.getNotifications = async (req, res, next) => {
  try {
    const data = await notificationManager.getNotifications(req.admin);
    return res.status(200).json({ success: true, message: 'Notifications fetched successfully', data });
  } catch (error) {
    return next(error);
  }
};

/* ---------- Trek Lead portal (guides with a login; read-only, own trips only) ---------- */

const leadAction = (work, message) => async (req, res, next) => {
  try {
    const data = await work(req);
    return res.status(200).json({ success: true, message, data });
  } catch (error) {
    return next(error);
  }
};

exports.getLeadDashboard = leadAction((req) => trekLeadManager.dashboard(req.admin), 'Dashboard fetched successfully');
exports.getLeadTrips = leadAction((req) => trekLeadManager.myTrips(req.admin), 'Trips fetched successfully');
exports.getLeadTrip = leadAction((req) => trekLeadManager.myTrip(req.admin, req.params.id), 'Trip fetched successfully');
exports.getLeadCustomers = leadAction((req) => trekLeadManager.myCustomers(req.admin), 'Customers fetched successfully');
exports.getLeadBooking = leadAction((req) => trekLeadManager.myBooking(req.admin, req.params.id), 'Booking fetched successfully');
exports.collectLeadBalance = leadAction((req) => trekLeadManager.collectBalance(req.admin, req.params.id, req.body || {}), 'Payment page created');
exports.recordLeadCash = leadAction((req) => trekLeadManager.recordCash(req.admin, req.params.id, req.body || {}), 'Cash payment recorded');

// Trip expenses (guide)
exports.getLeadExpenses = leadAction((req) => expenseManager.tripExpenses(req.admin, req.params.id), 'Expenses fetched');
exports.addLeadExpense = leadAction((req) => expenseManager.addExpense(req.admin, req.params.id, req.body || {}), 'Expense added');
exports.updateLeadExpense = leadAction((req) => expenseManager.updateExpense(req.admin, req.params.id, req.body || {}), 'Expense updated');
exports.deleteLeadExpense = leadAction((req) => expenseManager.deleteExpense(req.admin, req.params.id), 'Expense deleted');
exports.getLeadExpenseReceipt = (req, res, next) => expenseManager.myReceipt(req.admin, res, req.params.id).catch(next);
// The guide's batches (Batch Creation)
exports.getLeadBatches = leadAction((req) => trekLeadManager.myBatches(req.admin), 'Batches fetched');
exports.getLeadBatch = leadAction((req) => trekLeadManager.myBatch(req.admin, req.params.id), 'Batch fetched');
exports.getLeadBatchExpenses = leadAction((req) => expenseManager.batchExpensesOfGuide(req.admin, req.params.id), 'Expenses fetched');
exports.addLeadBatchExpense = leadAction((req) => expenseManager.addBatchExpenseOfGuide(req.admin, req.params.id, req.body || {}), 'Expense added');
// Office: a batch's expenses and money
exports.getBatchExpenses = leadAction((req) => expenseManager.batchExpenses(req.params.id), 'Expenses fetched');
exports.addBatchExpense = leadAction((req) => expenseManager.addOfficeBatchExpense(req.admin, req.params.id, req.body || {}), 'Expense added');

// Trip expenses (office, Trip Coordination)
exports.getDepartureExpenses = leadAction((req) => expenseManager.departureExpenses(req.params.id), 'Expenses fetched');
// B2B (customers exchanged with other vendors)
const b2bManager = require('../components/b2b/b2bManager');
exports.getTripB2B = leadAction((req) => b2bManager.tripB2B(req.params.id), 'B2B fetched');
exports.addB2BInbound = leadAction((req) => b2bManager.addInbound(req.admin, req.params.id, req.body || {}), 'Customer added from the vendor');
exports.transferBookingB2B = leadAction((req) => b2bManager.transferOut(req.admin, req.params.id, req.body || {}), 'Transferred to the vendor');
exports.addB2BSettlement = leadAction((req) => b2bManager.addSettlement(req.admin, req.params.id, req.body || {}), 'Settlement recorded');
exports.getB2BSettlements = leadAction((req) => b2bManager.getSettlements(req.params.id), 'Settlements fetched');
exports.getB2BVendors = leadAction(() => b2bManager.getVendors(), 'Vendors fetched');
exports.createB2BVendor = leadAction((req) => b2bManager.createVendor(req.admin, req.body || {}), 'Vendor added');
exports.updateB2BVendor = leadAction((req) => b2bManager.updateVendor(req.admin, req.params.id, req.body || {}), 'Vendor updated');
exports.getB2BRecords = leadAction(() => b2bManager.allRecords(), 'B2B records fetched');
exports.getB2BStatement = leadAction((req) => b2bManager.vendorStatement(req.params.id), 'Statement fetched');
exports.settleB2BVendor = leadAction((req) => b2bManager.settleVendor(req.admin, req.params.id, req.body || {}), 'Settled with the vendor');

exports.getDepartureReport = leadAction((req) => expenseManager.tripReport(req.params.id), 'Trip report fetched');
exports.reviewExpense = leadAction((req) => expenseManager.reviewExpense(req.admin, req.params.id, req.body || {}), 'Expense updated');
exports.addOfficeExpense = leadAction((req) => expenseManager.addOfficeExpense(req.admin, req.params.id, req.body || {}), 'Expense added');
exports.updateOfficeExpense = leadAction((req) => expenseManager.updateOfficeExpense(req.admin, req.params.id, req.body || {}), 'Expense updated');
exports.deleteOfficeExpense = leadAction((req) => expenseManager.deleteOfficeExpense(req.admin, req.params.id), 'Expense deleted');
exports.getExpenseReceipt = (req, res, next) => expenseManager.officeReceipt(res, req.params.id).catch(next);
exports.getLeadCollection = leadAction((req) => trekLeadManager.collectionStatus(req.admin, req.params.orderId), 'Payment status fetched');
// Office: PhonePe link for a booking's balance, sent to the customer on WhatsApp
exports.createPaymentLink = leadAction((req) => trekLeadManager.officePaymentLink(req.admin, req.params.id, req.body || {}), 'Payment link created');
exports.getPaymentLink = leadAction((req) => trekLeadManager.officePaymentLinkStatus(req.admin, req.params.orderId), 'Payment status fetched');

/* =====================================================================
   PACKAGES & TRIPS
   ===================================================================== */

exports.getTrips = async (req, res, next) => {
  try {
    const data = await packageManager.getTrips();
    return res.status(200).json({ success: true, message: 'Trips fetched successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.getTrip = async (req, res, next) => {
  try {
    const data = await packageManager.getTrip(idParam(req));
    return res.status(200).json({ success: true, message: 'Trip fetched successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.createTrip = async (req, res, next) => {
  try {
    const data = await packageManager.createTrip(req.admin, req.body || {});
    return res.status(200).json({ success: true, message: 'Trip created successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.updateTrip = async (req, res, next) => {
  try {
    const data = await packageManager.updateTrip(req.admin, idParam(req), req.body || {});
    return res.status(200).json({ success: true, message: 'Trip updated successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.uploadTripImage = async (req, res, next) => {
  try {
    const data = await packageManager.uploadTripImage(req.admin, idParam(req), req.body || {});
    return res.status(200).json({ success: true, message: 'Photo saved successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.deleteTripImage = async (req, res, next) => {
  try {
    const data = await packageManager.deleteTripImage(req.admin, idParam(req), Number(req.params.number));
    return res.status(200).json({ success: true, message: 'Photo removed successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.uploadTripBrochure = async (req, res, next) => {
  try {
    const data = await packageManager.uploadTripBrochure(req.admin, idParam(req), req.body || {});
    return res.status(200).json({ success: true, message: 'Brochure saved successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.deleteTripBrochure = async (req, res, next) => {
  try {
    const data = await packageManager.deleteTripBrochure(req.admin, idParam(req));
    return res.status(200).json({ success: true, message: 'Brochure removed successfully', data });
  } catch (error) {
    return next(error);
  }
};

/* =====================================================================
   TRIP COORDINATION (departures)
   ===================================================================== */

exports.getDepartures = async (req, res, next) => {
  try {
    const data = await coordinationManager.getDepartures({ when: req.query.when, tripId: req.query.trip_id });
    return res.status(200).json({ success: true, message: 'Trip coordinations fetched successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.getDeparture = async (req, res, next) => {
  try {
    const data = await coordinationManager.getDeparture(idParam(req));
    return res.status(200).json({ success: true, message: 'Trip coordination fetched successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.createDeparture = async (req, res, next) => {
  try {
    const data = await coordinationManager.createDeparture(req.admin, req.body || {});
    return res.status(200).json({ success: true, message: 'Trip coordination created successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.updateDeparture = async (req, res, next) => {
  try {
    const data = await coordinationManager.updateDeparture(req.admin, idParam(req), req.body || {});
    return res.status(200).json({ success: true, message: 'Trip coordination updated successfully', data });
  } catch (error) {
    return next(error);
  }
};

/* =====================================================================
   BOOKINGS
   ===================================================================== */

exports.getSalesByRep = async (req, res, next) => {
  try {
    const data = await bookingManager.getSalesByRep({ from: req.query.from, to: req.query.to });
    return res.status(200).json({ success: true, message: 'Sales by representative fetched successfully', data });
  } catch (error) {
    return next(error);
  }
};

/* =====================================================================
   COUPONS
   ===================================================================== */

exports.getCoupons = async (req, res, next) => {
  try {
    const data = await couponManager.getCoupons();
    return res.status(200).json({ success: true, message: 'Coupons fetched successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.createCoupon = async (req, res, next) => {
  try {
    const data = await couponManager.createCoupon(req.admin, req.body || {});
    return res.status(200).json({ success: true, message: 'Coupon created successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.updateCoupon = async (req, res, next) => {
  try {
    const data = await couponManager.updateCoupon(req.admin, idParam(req), req.body || {});
    return res.status(200).json({ success: true, message: 'Coupon updated successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.deleteCoupon = async (req, res, next) => {
  try {
    await couponManager.deleteCoupon(req.admin, idParam(req));
    return res.status(200).json({ success: true, message: 'Coupon deleted successfully' });
  } catch (error) {
    return next(error);
  }
};

exports.getSalesBookings = async (req, res, next) => {
  try {
    const data = await bookingManager.getSalesBookings({ soldBy: req.query.sold_by, from: req.query.from, to: req.query.to });
    return res.status(200).json({ success: true, message: 'Bookings fetched successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.getBookings = async (req, res, next) => {
  try {
    const data = await bookingManager.getBookings({
      departureId: req.query.departure_id,
      customerId: req.query.customer_id,
    });
    return res.status(200).json({ success: true, message: 'Bookings fetched successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.getBooking = async (req, res, next) => {
  try {
    const data = await bookingManager.getBooking(idParam(req));
    return res.status(200).json({ success: true, message: 'Booking fetched successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.createBooking = async (req, res, next) => {
  try {
    const data = await bookingManager.createBooking(req.admin, req.body || {});
    return res.status(200).json({ success: true, message: 'Booking created successfully', data });
  } catch (error) {
    return next(error);
  }
};

// Co-travellers of a booking (the other people the customer booked for)
const travellers = require('../components/booking/travellers');
exports.addBookingTraveller = async (req, res, next) => {
  try {
    const data = await travellers.addTraveller(req.admin, idParam(req), req.body || {});
    return res.status(200).json({ success: true, message: 'Traveller added', data });
  } catch (error) {
    return next(error);
  }
};
exports.updateBookingTraveller = async (req, res, next) => {
  try {
    const data = await travellers.updateTraveller(req.admin, idParam(req), req.body || {});
    return res.status(200).json({ success: true, message: 'Traveller updated', data });
  } catch (error) {
    return next(error);
  }
};
exports.removeBookingTraveller = async (req, res, next) => {
  try {
    const data = await travellers.removeTraveller(req.admin, idParam(req));
    return res.status(200).json({ success: true, message: 'Traveller removed', data });
  } catch (error) {
    return next(error);
  }
};

// Combined bookings ("party"): bookings of one trip date travelling together
const party = require('../components/booking/party');
exports.getPartyCandidates = async (req, res, next) => {
  try {
    const data = await party.candidates(idParam(req));
    return res.status(200).json({ success: true, message: 'Bookings fetched', data });
  } catch (error) {
    return next(error);
  }
};
exports.combineBookings = async (req, res, next) => {
  try {
    const data = await party.combine(req.admin, idParam(req), Number(req.body?.booking_id));
    return res.status(200).json({ success: true, message: 'Bookings combined', data });
  } catch (error) {
    return next(error);
  }
};
exports.leaveParty = async (req, res, next) => {
  try {
    const data = await party.leave(req.admin, idParam(req));
    return res.status(200).json({ success: true, message: 'Removed from the party', data });
  } catch (error) {
    return next(error);
  }
};

// Guide commissions (bookings a guide brought, and paying them)
const commission = require('../components/commission/commissionManager');
const handle = (work, message) => async (req, res, next) => {
  try {
    const data = await work(req);
    return res.status(200).json({ success: true, message, data });
  } catch (error) {
    return next(error);
  }
};
exports.getCommissions = handle(() => commission.summary(), 'Commissions fetched');
// :key = 'g-7' (a guide) or 'u-3' (a team member)
exports.getPersonCommissions = handle((req) => commission.personDetail(req.params.key), 'Commissions fetched');
exports.setCommissionRate = handle((req) => commission.setRate(req.admin, req.params.key, req.body || {}), 'Commission rate saved');
exports.createCommissionPayout = handle((req) => commission.createPayout(req.admin, req.params.key, req.body || {}), 'Payout saved');
exports.deleteGuidePayout = handle((req) => commission.deletePayout(req.admin, idParam(req)), 'Payout undone');
exports.getLeadReferrals = handle((req) => commission.myReferrals(req.admin), 'Referrals fetched');

exports.deleteBooking = async (req, res, next) => {
  try {
    const data = await bookingManager.deleteBooking(req.admin, idParam(req), req.body || {});
    return res.status(200).json({ success: true, message: 'Booking deleted', data });
  } catch (error) {
    return next(error);
  }
};

exports.updateBooking = async (req, res, next) => {
  try {
    const data = await bookingManager.updateBooking(req.admin, idParam(req), req.body || {});
    return res.status(200).json({ success: true, message: 'Booking updated successfully', data });
  } catch (error) {
    return next(error);
  }
};

// Change date: the booking moves to another date of the same trip
/* Trip groups (Trip Coordination): Saturday / Sunday, Bus 1 / Bus 2… */
const tripGroups = require('../components/coordination/tripGroups');
exports.createTripGroup = async (req, res, next) => {
  try {
    const data = await tripGroups.createGroup(req.admin, idParam(req), req.body || {});
    return res.status(201).json({ success: true, message: 'Group added', data });
  } catch (error) {
    return next(error);
  }
};
exports.updateTripGroup = async (req, res, next) => {
  try {
    const data = await tripGroups.updateGroup(req.admin, idParam(req), req.body || {});
    return res.status(200).json({ success: true, message: 'Group saved', data });
  } catch (error) {
    return next(error);
  }
};
exports.deleteTripGroup = async (req, res, next) => {
  try {
    const data = await tripGroups.deleteGroup(req.admin, idParam(req));
    return res.status(200).json({ success: true, message: 'Group deleted', data });
  } catch (error) {
    return next(error);
  }
};

/* Batch Creation: trip groups combined (e.g. one bus) */
const batchManager = require('../components/batch/batchManager');
exports.getBatches = async (req, res, next) => {
  try {
    const data = await batchManager.listBatches();
    return res.status(200).json({ success: true, message: 'Batches fetched', data });
  } catch (error) {
    return next(error);
  }
};
exports.getBatchableGroups = async (req, res, next) => {
  try {
    const data = await batchManager.batchableGroups(req.query.batch_id);
    return res.status(200).json({ success: true, message: 'Groups fetched', data });
  } catch (error) {
    return next(error);
  }
};
exports.getBatch = async (req, res, next) => {
  try {
    const data = await batchManager.getBatch(idParam(req));
    return res.status(200).json({ success: true, message: 'Batch fetched', data });
  } catch (error) {
    return next(error);
  }
};
exports.createBatch = async (req, res, next) => {
  try {
    const data = await batchManager.createBatch(req.admin, req.body || {});
    return res.status(201).json({ success: true, message: 'Batch created', data });
  } catch (error) {
    return next(error);
  }
};
exports.updateBatch = async (req, res, next) => {
  try {
    const data = await batchManager.updateBatch(req.admin, idParam(req), req.body || {});
    return res.status(200).json({ success: true, message: 'Batch saved', data });
  } catch (error) {
    return next(error);
  }
};
exports.deleteBatch = async (req, res, next) => {
  try {
    const data = await batchManager.deleteBatch(req.admin, idParam(req));
    return res.status(200).json({ success: true, message: 'Batch deleted', data });
  } catch (error) {
    return next(error);
  }
};

// Some of the booking's people cancel (fewer people, new total, refund)
exports.cancelBookingPeople = async (req, res, next) => {
  try {
    const data = await bookingManager.cancelPeople(req.admin, idParam(req), req.body || {});
    return res.status(200).json({ success: true, message: 'People cancelled', data });
  } catch (error) {
    return next(error);
  }
};

exports.moveBooking = async (req, res, next) => {
  try {
    const data = await bookingManager.moveBooking(req.admin, idParam(req), req.body || {});
    return res.status(200).json({ success: true, message: 'Booking date changed', data });
  } catch (error) {
    return next(error);
  }
};

exports.addBookingPayment = async (req, res, next) => {
  try {
    const data = await bookingManager.addBookingPayment(req.admin, idParam(req), req.body || {});
    return res.status(200).json({ success: true, message: 'Payment recorded successfully', data });
  } catch (error) {
    return next(error);
  }
};

/* =====================================================================
   REFUNDS
   ===================================================================== */

exports.getRefunds = async (req, res, next) => {
  try {
    const data = await refundManager.getRefunds();
    return res.status(200).json({ success: true, message: 'Refunds fetched successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.createRefund = async (req, res, next) => {
  try {
    const data = await refundManager.createRefund(req.admin, idParam(req), req.body || {});
    return res.status(200).json({ success: true, message: 'Refund started successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.checkRefund = async (req, res, next) => {
  try {
    const data = await refundManager.checkRefund(idParam(req));
    return res.status(200).json({ success: true, message: 'Refund status checked', data });
  } catch (error) {
    return next(error);
  }
};

/* =====================================================================
   ACTIVITY LOG
   ===================================================================== */

exports.getActivity = async (req, res, next) => {
  try {
    const data = await activityManager.getActivity(req.query.type);
    return res.status(200).json({ success: true, message: 'Activity fetched successfully', data });
  } catch (error) {
    return next(error);
  }
};

/* =====================================================================
   CUSTOMERS
   ===================================================================== */

exports.getCustomers = async (req, res, next) => {
  try {
    const data = await customerManager.getCustomers();
    return res.status(200).json({ success: true, message: 'Customers fetched successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.getCustomer = async (req, res, next) => {
  try {
    const data = await customerManager.getCustomer(idParam(req));
    return res.status(200).json({ success: true, message: 'Customer fetched successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.updateCustomer = async (req, res, next) => {
  try {
    const data = await customerManager.updateCustomer(req.admin, idParam(req), req.body || {});
    return res.status(200).json({ success: true, message: 'Customer updated successfully', data });
  } catch (error) {
    return next(error);
  }
};

/* =====================================================================
   ENQUIRIES
   ===================================================================== */

exports.getEnquiries = async (req, res, next) => {
  try {
    const data = await enquiryManager.getEnquiries();
    return res.status(200).json({ success: true, message: 'Enquiries fetched successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.createEnquiry = async (req, res, next) => {
  try {
    const data = await enquiryManager.createEnquiry(req.admin, req.body || {});
    return res.status(200).json({ success: true, message: 'Enquiry created successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.updateEnquiry = async (req, res, next) => {
  try {
    const data = await enquiryManager.updateEnquiry(req.admin, idParam(req), req.body || {});
    return res.status(200).json({ success: true, message: 'Enquiry updated successfully', data });
  } catch (error) {
    return next(error);
  }
};

/* =====================================================================
   PAYMENTS
   ===================================================================== */

exports.checkPhonePePayment = async (req, res, next) => {
  try {
    const data = await paymentManager.checkPhonePePayment(req.admin, req.body?.merchant_order_id);
    return res.status(200).json({ success: true, message: 'Checked with PhonePe', data });
  } catch (error) {
    return next(error);
  }
};

exports.getPayments = async (req, res, next) => {
  try {
    const { data, stats } = await paymentManager.getPayments();
    return res.status(200).json({ success: true, message: 'Payments fetched successfully', data, stats });
  } catch (error) {
    return next(error);
  }
};

/* =====================================================================
   MASTER DATA
   ===================================================================== */

exports.getMasterList = async (req, res, next) => {
  try {
    const data = await masterManager.getMasterList(req.params.type);
    return res.status(200).json({ success: true, message: 'Master data fetched successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.createMaster = async (req, res, next) => {
  try {
    const data = await masterManager.createMaster(req.admin, req.params.type, req.body || {});
    return res.status(200).json({ success: true, message: 'Record created successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.updateMaster = async (req, res, next) => {
  try {
    const data = await masterManager.updateMaster(req.admin, req.params.type, idParam(req), req.body || {});
    return res.status(200).json({ success: true, message: 'Record updated successfully', data });
  } catch (error) {
    return next(error);
  }
};

/* =====================================================================
   USERS & ROLES
   ===================================================================== */

exports.getUsers = async (req, res, next) => {
  try {
    const data = await userManager.getUsers();
    return res.status(200).json({ success: true, message: 'Users fetched successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.createUser = async (req, res, next) => {
  try {
    const data = await userManager.createUser(req.admin, req.body || {});
    return res.status(200).json({ success: true, message: 'User created successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.updateUser = async (req, res, next) => {
  try {
    const data = await userManager.updateUser(req.admin, idParam(req), req.body || {});
    return res.status(200).json({ success: true, message: 'User updated successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.resetUserPassword = async (req, res, next) => {
  try {
    const data = await userManager.resetUserPassword(req.admin, idParam(req), req.body || {});
    return res.status(200).json({ success: true, message: 'Password reset successfully', data });
  } catch (error) {
    return next(error);
  }
};

/* =====================================================================
   ROLE PERMISSIONS (which role sees which screen)
   ===================================================================== */

const permissionManager = require('../components/permission/permissionManager');

exports.getRolePermissions = async (req, res, next) => {
  try {
    const data = await permissionManager.getMatrix();
    return res.status(200).json({ success: true, message: 'Role permissions fetched', data });
  } catch (error) {
    return next(error);
  }
};

exports.saveRolePermissions = async (req, res, next) => {
  try {
    const data = await permissionManager.saveMatrix(req.admin, req.body || {});
    return res.status(200).json({ success: true, message: 'Role permissions saved', data });
  } catch (error) {
    return next(error);
  }
};

/* =====================================================================
   SETTINGS
   ===================================================================== */

exports.getSettings = async (req, res, next) => {
  try {
    const data = await settingManager.getSettings();
    return res.status(200).json({ success: true, message: 'Settings fetched successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.updateSettings = async (req, res, next) => {
  try {
    const data = await settingManager.updateSettings(req.admin, req.body?.settings);
    return res.status(200).json({ success: true, message: 'Settings saved successfully', data });
  } catch (error) {
    return next(error);
  }
};

/* =====================================================================
   REVIEWS (website + Google Business Profile)
   ===================================================================== */

exports.getReviews = async (req, res, next) => {
  try {
    const data = await reviewManager.getReviews();
    return res.status(200).json({ success: true, message: 'Reviews fetched successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.updateReview = async (req, res, next) => {
  try {
    const data = await reviewManager.updateReview(req.admin, idParam(req), req.body || {});
    return res.status(200).json({ success: true, message: 'Review updated successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.getGoogleStatus = async (req, res, next) => {
  try {
    const data = await reviewManager.getGoogleStatus(req);
    return res.status(200).json({ success: true, message: 'Google status fetched successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.getGoogleConnectUrl = async (req, res, next) => {
  try {
    const url = reviewManager.getGoogleConnectUrl(req, req.admin);
    return res.status(200).json({ success: true, message: 'Google sign-in link created', data: { url } });
  } catch (error) {
    return next(error);
  }
};

// Google redirects the browser here after sign-in (not a JSON call)
exports.googleCallback = async (req, res) => {
  const next = await reviewManager.finishGoogleConnect(req);
  return res.redirect(next);
};

exports.getGoogleLocations = async (req, res, next) => {
  try {
    const data = await reviewManager.getGoogleLocations();
    return res.status(200).json({ success: true, message: 'Google locations fetched successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.setGoogleLocation = async (req, res, next) => {
  try {
    const data = await reviewManager.setGoogleLocation(req.admin, req.body || {});
    return res.status(200).json({ success: true, message: 'Google location saved and synced', data });
  } catch (error) {
    return next(error);
  }
};

exports.syncGoogleReviews = async (req, res, next) => {
  try {
    const data = await reviewManager.syncGoogleReviews();
    return res.status(200).json({ success: true, message: 'Google reviews synced', data });
  } catch (error) {
    return next(error);
  }
};

exports.disconnectGoogle = async (req, res, next) => {
  try {
    await reviewManager.disconnectGoogle(req.admin);
    return res.status(200).json({ success: true, message: 'Google disconnected', data: true });
  } catch (error) {
    return next(error);
  }
};

/* =====================================================================
   WEBSITE HERO
   ===================================================================== */

exports.getHero = async (req, res, next) => {
  try {
    const data = await heroManager.getHero();
    return res.status(200).json({ success: true, message: 'Hero fetched successfully', data });
  } catch (error) {
    return next(error);
  }
};

exports.createHero = async (req, res, next) => {
  try {
    const data = await heroManager.createHero(req.admin, req.body || {});
    return res.status(200).json({ success: true, message: 'Hero created', data });
  } catch (error) {
    return next(error);
  }
};

exports.updateHero = async (req, res, next) => {
  try {
    const data = await heroManager.updateHero(req.admin, idParam(req), req.body || {});
    return res.status(200).json({ success: true, message: 'Hero saved', data });
  } catch (error) {
    return next(error);
  }
};

exports.deleteHero = async (req, res, next) => {
  try {
    await heroManager.deleteHero(req.admin, idParam(req));
    return res.status(200).json({ success: true, message: 'Hero deleted', data: true });
  } catch (error) {
    return next(error);
  }
};

exports.reorderHeroes = async (req, res, next) => {
  try {
    const data = await heroManager.reorderHeroes(req.admin, req.body?.ids || []);
    return res.status(200).json({ success: true, message: 'Order saved', data });
  } catch (error) {
    return next(error);
  }
};

exports.saveHeroTiming = async (req, res, next) => {
  try {
    const data = await heroManager.saveHeroTiming(req.admin, req.body || {});
    return res.status(200).json({ success: true, message: 'Saved', data });
  } catch (error) {
    return next(error);
  }
};

/* =====================================================================
   INVOICE (WhatsApp)
   ===================================================================== */

exports.getInvoiceLink = async (req, res, next) => {
  try {
    const data = await bookingManager.getInvoiceLink(req.admin, idParam(req), { send: Boolean(req.body?.send) });
    return res.status(200).json({ success: true, message: 'Invoice link ready', data });
  } catch (error) {
    return next(error);
  }
};

exports.getInvoicePdf = async (req, res, next) => {
  try {
    const { fileName, pdf } = await bookingManager.getInvoicePdf(req.admin, idParam(req));
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${fileName}"` });
    return res.send(pdf);
  } catch (error) {
    return next(error);
  }
};

exports.getInvoices = async (req, res, next) => {
  try {
    const data = await bookingManager.getInvoices(idParam(req));
    return res.status(200).json({ success: true, message: 'Invoices fetched successfully', data });
  } catch (error) {
    return next(error);
  }
};

/* =====================================================================
   WHATSAPP BUSINESS API (invoice as an attachment)
   ===================================================================== */

exports.sendInvoiceWhatsApp = async (req, res, next) => {
  try {
    const data = await bookingManager.sendInvoiceWhatsApp(req.admin, idParam(req));
    return res.status(200).json({ success: true, message: 'Invoice sent on WhatsApp', data });
  } catch (error) {
    return next(error);
  }
};

exports.getWhatsappMessages = async (req, res, next) => {
  try {
    const data = await bookingManager.getWhatsappMessages(idParam(req));
    return res.status(200).json({ success: true, message: 'Messages fetched', data });
  } catch (error) {
    return next(error);
  }
};

exports.getWhatsappStatus = async (req, res, next) => {
  try {
    return res.status(200).json({ success: true, message: 'WhatsApp status', data: bookingManager.getWhatsappStatus() });
  } catch (error) {
    return next(error);
  }
};

exports.getTermsSources = async (req, res, next) => {
  try {
    const data = await packageManager.getTermsSources();
    return res.status(200).json({ success: true, message: 'Treks with terms fetched', data });
  } catch (error) {
    return next(error);
  }
};

exports.getTripTerms = async (req, res, next) => {
  try {
    const data = await packageManager.getTripTerms(idParam(req));
    return res.status(200).json({ success: true, message: 'Trek terms fetched', data });
  } catch (error) {
    return next(error);
  }
};

exports.getBrochures = async (req, res, next) => {
  try {
    const data = await packageManager.getBrochures({ fresh: req.query.fresh === '1' });
    return res.status(200).json({ success: true, message: 'Brochures fetched successfully', data });
  } catch (error) {
    return next(error);
  }
};

/* =====================================================================
   ABOUT PAGE
   ===================================================================== */

const aboutManager = require('../components/about/aboutManager');

// Every About Page action answers with the whole page (texts, photos, team)
const aboutAction = (run, message) => async (req, res, next) => {
  try {
    const data = await run(req);
    return res.status(200).json({ success: true, message, data });
  } catch (error) {
    return next(error);
  }
};

exports.getAbout = aboutAction(() => aboutManager.getAbout(), 'About page fetched successfully');
exports.saveAbout = aboutAction((req) => aboutManager.saveContent(req.admin, req.body || {}), 'About page saved');
exports.saveAboutPhoto = aboutAction((req) => aboutManager.savePagePhoto(req.admin, req.params.slot, req.body || {}), 'Photo saved');
exports.deleteAboutPhoto = aboutAction((req) => aboutManager.deletePagePhoto(req.admin, req.params.slot), 'Photo removed');
exports.createAboutMember = aboutAction((req) => aboutManager.createMember(req.admin, req.body || {}), 'Team member added');
exports.updateAboutMember = aboutAction((req) => aboutManager.updateMember(req.admin, idParam(req), req.body || {}), 'Team member saved');
exports.deleteAboutMember = aboutAction((req) => aboutManager.deleteMember(req.admin, idParam(req)), 'Team member removed');
exports.reorderAboutTeam = aboutAction((req) => aboutManager.reorderTeam(req.admin, req.body?.ids || []), 'Order saved');
