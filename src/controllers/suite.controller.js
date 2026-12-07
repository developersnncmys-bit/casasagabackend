const Suite = require('../models/Suite');
const Booking = require('../models/Booking');
const ApiError = require('../helpers/ApiError');
const catchAsync = require('../helpers/catchAsync');
const { crud } = require('../helpers/crud');
const { slugify } = require('../helpers/slug');

const base = crud(Suite, {
  name: 'Suite',
  // The client picks the URL name (sent as `id`); it becomes the document _id
  beforeCreate: async (data, req) => {
    const id = slugify(req.body.id || data.name);
    if (!id) throw ApiError.badRequest('Enter a URL name for the suite');
    if (await Suite.exists({ _id: id })) throw ApiError.conflict('Another suite already uses this URL name');
    return { ...data, _id: id };
  },
});

exports.list = base.list;
exports.getOne = base.getOne;
exports.create = base.create;
// Date prices are left alone here: the suite page may still hold an older copy of them
exports.update = catchAsync(async (req, res, next) => {
  if (req.body) delete req.body.datePrices;
  return base.update(req, res, next);
});

const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
const addDays = (d, n) => new Date(new Date(d + 'T00:00:00Z').getTime() + n * 86400000).toISOString().slice(0, 10);

/**
 * PUT /api/suites/:id/date-prices { from, to, price } — sets the nightly price of every night
 * from `from` to `to` (both included). price empty / null puts those nights back to the usual price.
 * `weekdays` (optional, 0 = Sunday … 6 = Saturday) changes only those days of the week, e.g. [5, 6].
 */
exports.setDatePrices = catchAsync(async (req, res) => {
  const { from, to = from, price, weekdays } = req.body || {};
  const days = Array.isArray(weekdays) && weekdays.length ? new Set(weekdays.map(Number)) : null;
  if (!isDay(from) || !isDay(to) || to < from) throw ApiError.badRequest('Choose the first and last night');
  if ((new Date(to) - new Date(from)) / 86400000 > 366) throw ApiError.badRequest('Choose at most a year at a time');
  const clear = price === null || price === '' || price === undefined;
  if (!clear && !(Number(price) >= 1 && Number(price) <= 1000000)) throw ApiError.badRequest('Enter a nightly price of at least ₹1');

  const suite = await Suite.findById(req.params.id);
  if (!suite) throw ApiError.notFound('Suite not found');
  const prices = new Map((suite.datePrices || []).map((p) => [p.date, p.price]));
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (days && !days.has(new Date(d + 'T00:00:00Z').getUTCDay())) continue;
    // The suite's usual price needs no entry of its own
    if (clear || Number(price) === suite.price) prices.delete(d);
    else prices.set(d, Math.round(Number(price) * 100) / 100);
  }
  // Nights more than a year past are dropped; bookings keep the prices they were made at
  const oldest = addDays(new Date().toISOString().slice(0, 10), -366);
  suite.datePrices = [...prices]
    .filter(([date]) => date >= oldest)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, p]) => ({ date, price: p }));
  await suite.save();
  res.json({ success: true, data: suite });
});

// Deleting a suite with upcoming stays would leave those bookings pointing at nothing,
// so it is refused unless the admin confirms with ?force=true ("Delete anyway" in the panel)
exports.remove = catchAsync(async (req, res, next) => {
  if (req.query.force === 'true') return base.remove(req, res, next);
  const today = new Date().toISOString().slice(0, 10);
  const upcoming = await Booking.countDocuments({
    suite: req.params.id,
    checkOut: { $gte: today },
    status: { $in: ['pending', 'confirmed', 'checked-in'] },
  });
  if (upcoming) throw ApiError.conflict(`This suite has ${upcoming} upcoming booking${upcoming > 1 ? 's' : ''} — hide it instead, or move those bookings first`);
  return base.remove(req, res, next);
});
