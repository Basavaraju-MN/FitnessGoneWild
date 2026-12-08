import { label } from './format';
import { bookedViaText } from './components/booking';
import { cameFromText } from './components/CameFrom';

/**
 * Bookings list → Excel (.xlsx): the bookings as shown (filters and search),
 * one row each, with the customer's name and mobile in their own columns,
 * travel start and end dates, and the money in steps:
 *   trip amount (without GST) + GST = amount before coupon − coupon = total.
 * Real dates and numbers (Excel can sort, filter and add them up), a total
 * row with formulas, the header row frozen and filter buttons on it.
 */

const BRAND = 'FF0F3D36';
const HEAD_FILL = 'FFDAE5F8';
const RUPEES = '"₹"#,##0.00';
const border = {
  top: { style: 'thin', color: { argb: 'FFD9DEE4' } },
  left: { style: 'thin', color: { argb: 'FFD9DEE4' } },
  bottom: { style: 'thin', color: { argb: 'FFD9DEE4' } },
  right: { style: 'thin', color: { argb: 'FFD9DEE4' } },
};

// "2026-12-05" / "2026-12-05 16:24:00" (India time, as the server sends it)
// → an Excel date showing exactly that day and time
function excelDate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(String(value || ''));
  if (!m) return null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)));
}
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const yesNo = (n) => (Number(n) > 0 ? Number(n) : 0);

export async function exportBookingsExcel(bookings, { gstPercent = 5, title = 'Bookings' } = {}) {
  const { default: ExcelJS } = await import('exceljs');
  const gst = Number(gstPercent) || 0;

  // [header, key, width, kind]  kind: money | date | datetime | int | text | phone
  const COLS = [
    ['#', 'no', 5, 'int'],
    ['Booking ID', 'ref', 16, 'text'],
    ['Booked via', 'via', 12, 'text'],
    ['Customer name', 'name', 24, 'text'],
    ['Mobile number', 'phone', 15, 'phone'],
    ['Email', 'email', 26, 'text'],
    ['Trip', 'trip', 32, 'text'],
    ['Travel start', 'start', 13, 'date'],
    ['Travel end', 'end', 13, 'date'],
    ['People', 'people', 8, 'int'],
    ['With transport', 'withT', 10, 'int'],
    ['Without transport', 'withoutT', 10, 'int'],
    ['Pickup point', 'pickup', 22, 'text'],
    ['Trip amount (without GST)', 'base', 15, 'money'],
    [`GST (${gst}%)`, 'gst', 12, 'money'],
    ['Amount before coupon', 'gross', 15, 'money'],
    ['Coupon', 'coupon', 13, 'text'],
    ['Coupon discount', 'discount', 13, 'money'],
    ['Total', 'total', 14, 'money'],
    ['Paid', 'paid', 14, 'money'],
    ['Balance', 'balance', 14, 'money'],
    ['Refunded', 'refunded', 12, 'money'],
    ['Payment', 'payment', 11, 'text'],
    ['Status', 'status', 12, 'text'],
    ['Booked on', 'bookedOn', 17, 'datetime'],
    ['Came from', 'cameFrom', 22, 'text'],
    ['Sold by', 'soldBy', 18, 'text'],
    ['Referred by', 'referredBy', 22, 'text'],
    ['Commission', 'commission', 12, 'money'],
  ];
  const letter = (key) => {
    let n = COLS.findIndex((c) => c[1] === key) + 1;
    let s = '';
    while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
    return s;
  };
  const lastCol = letter(COLS[COLS.length - 1][1]);

  const book = new ExcelJS.Workbook();
  book.creator = 'The Fitness Gone Wild';
  const sheet = book.addWorksheet('Bookings', {
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  sheet.columns = COLS.map(([, key, width]) => ({ key, width }));

  // Title + when it was made
  sheet.mergeCells(`A1:${lastCol}1`);
  const head = sheet.getCell('A1');
  head.value = `${title} · ${bookings.length} booking${bookings.length === 1 ? '' : 's'}`;
  head.font = { bold: true, size: 15, color: { argb: 'FFFFFFFF' } };
  head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BRAND } };
  head.alignment = { vertical: 'middle' };
  sheet.getRow(1).height = 26;
  sheet.mergeCells(`A2:${lastCol}2`);
  sheet.getCell('A2').value = `Exported ${new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })} · amounts in ₹ · Total = amount before coupon − coupon discount`;
  sheet.getCell('A2').font = { italic: true, color: { argb: 'FF64746D' } };

  // Column headers
  const headRow = sheet.getRow(4);
  COLS.forEach(([text], i) => {
    const cell = headRow.getCell(i + 1);
    cell.value = text;
    cell.font = { bold: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEAD_FILL } };
    cell.border = border;
    cell.alignment = { vertical: 'middle', wrapText: true };
  });
  headRow.height = 32;
  const first = headRow.number + 1;

  bookings.forEach((b, i) => {
    const total = round2(b.amount);
    const discount = round2(b.discount_amount);
    const gross = round2(total + discount); // with GST, before the coupon
    const base = round2(gross / (1 + gst / 100));
    const row = sheet.addRow({
      no: i + 1,
      ref: b.booking_ref,
      via: bookedViaText(b),
      name: b.customer_name || '',
      phone: b.customer_phone || '',
      email: b.customer_email || '',
      trip: b.trip_name || '',
      start: excelDate(b.trek_start_date),
      end: excelDate(b.trek_end_date || b.trek_start_date),
      people: Number(b.people) || 0,
      withT: yesNo(b.with_transport_people),
      withoutT: yesNo(b.without_transport_people),
      pickup: b.pickup_name || (Number(b.with_transport_people) ? '' : 'Self'),
      base,
      gst: round2(gross - base),
      gross,
      coupon: b.coupon_code || '',
      discount: discount || null,
      total,
      paid: round2(b.amount_paid),
      balance: round2(b.balance_amount),
      refunded: Number(b.refund_amount) > 0 ? round2(b.refund_amount) : null,
      payment: label(b.payment_status),
      status: label(b.status),
      bookedOn: excelDate(b.booked_at),
      cameFrom: cameFromText(b) || '',
      soldBy: b.sold_by_name || '',
      referredBy: b.referred_by ? `${b.referred_name} (${b.referred_role})` : '',
      commission: b.referred_by ? round2(b.guide_commission) : null,
    });
    row.eachCell({ includeEmpty: true }, (cell) => { cell.border = border; cell.alignment = { vertical: 'top' }; });
    COLS.forEach(([, key, , kind]) => {
      const cell = row.getCell(key);
      if (kind === 'money') cell.numFmt = RUPEES;
      if (kind === 'date') cell.numFmt = 'dd mmm yyyy';
      if (kind === 'datetime') cell.numFmt = 'dd mmm yyyy hh:mm';
      if (kind === 'phone') cell.numFmt = '@'; // as typed (no 9.87E+09)
    });
    if (Number(b.balance_amount) > 0) row.getCell('balance').font = { bold: true, color: { argb: 'FFB3261E' } };
    if (b.status === 'cancelled') row.font = { color: { argb: 'FF8A8F98' }, italic: true };
    if (i % 2) row.eachCell({ includeEmpty: true }, (cell) => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF7F9FB' } }; });
  });

  // Totals (formulas, so they stay right if the sheet is edited or filtered rows removed)
  if (bookings.length) {
    const last = first + bookings.length - 1;
    const sum = (key) => ({ formula: `SUBTOTAL(9,${letter(key)}${first}:${letter(key)}${last})` });
    const totals = sheet.addRow({
      name: 'Total (shown rows)',
      people: sum('people'), withT: sum('withT'), withoutT: sum('withoutT'),
      base: sum('base'), gst: sum('gst'), gross: sum('gross'), discount: sum('discount'),
      total: sum('total'), paid: sum('paid'), balance: sum('balance'), refunded: sum('refunded'), commission: sum('commission'),
    });
    totals.font = { bold: true };
    totals.eachCell({ includeEmpty: true }, (cell) => {
      cell.border = border;
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFF4FC' } };
    });
    COLS.forEach(([, key, , kind]) => { if (kind === 'money') totals.getCell(key).numFmt = RUPEES; });

    // Filter buttons on the header row (the totals follow the filter: SUBTOTAL)
    sheet.autoFilter = { from: `A${headRow.number}`, to: `${lastCol}${last}` };
  } else {
    sheet.addRow({ name: 'No bookings in this list.' });
  }
  // Header and the first columns stay visible while scrolling
  sheet.views = [{ state: 'frozen', ySplit: headRow.number, xSplit: 4 }];

  const buffer = await book.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  const today = new Date().toISOString().slice(0, 10);
  link.download = `FGW-${title.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}-${today}.xlsx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
