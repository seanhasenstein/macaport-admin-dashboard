/*
 * Checks the figures at the top of a store page (utils/storeStats.ts): that
 * the money lines add up to what cards were charged, that refunds, legacy
 * canceled orders and member-benefit adjustments land on the right lines,
 * and the item, outstanding and store-window counts.
 *
 * Synthetic orders only. It reads no database, so it is safe to run anywhere:
 *
 *   yarn check:store-stats
 *
 * Run it after any change to utils/storeStats.ts or to the helpers it reads
 * orders through in utils/memberBenefit.ts.
 */
// "Days ago" counts are calendar days where the viewer is, so the run is
// pinned to one time zone to keep the expected numbers fixed.
process.env.TZ = 'America/Chicago';

const assert = require('assert');
const compileForCheck = require('./lib/compileForCheck');

const build = compileForCheck('check-store-stats', [
  'utils/storeStats.ts',
  'utils/statsRange.ts',
  'utils/allStoresStats.ts',
]);
const {
  presetRange,
  isRangePreset,
  choiceRange,
  asRangeChoice,
  centralDay,
} = require(build + '/utils/statsRange.js');
const { allStoresStats } = require(build + '/utils/allStoresStats.js');
const {
  storeStats,
  ordersInScope,
  statsYears,
  outstandingWork,
  storeWindow,
  itemStats,
  linesInView,
  itemsCsv,
  sortSizes,
  unitsInView,
  orderFacts,
  salesBy,
  personalizationStats,
  personalizationCsv,
  salesTrend,
  trendBucketStart,
  trendCsv,
  personalizationSales,
} = require(build + '/utils/storeStats.js');

const item = (id, price, quantity, status) => ({
  id,
  price,
  quantity,
  itemTotal: price * quantity,
  personalizationAddons: [],
  sku: { size: { price } },
  status: { current: status, meta: {} },
});
const order = (id, createdAt, over) => ({
  orderId: id,
  orderStatus: 'Shipped',
  items: [],
  refund: { status: 'None', amount: 0 },
  meta: { receiptPrinted: true },
  createdAt,
  ...over,
});
const itemized = m =>
  m.merchandise +
  m.priceCuts +
  m.credits +
  m.waived +
  m.shipping +
  m.salesTax +
  m.notItemized;

// A: plain order, two shirts, shipped.
const A = order('A', '2025-03-01T12:00:00Z', {
  items: [item('a1', 2000, 2, 'Shipped')],
  summary: {
    subtotal: 4000,
    adjustments: [],
    shipping: 500,
    salesTax: 220,
    total: 4720,
    stripeFee: 167,
  },
});
// B: a discount and a credit, one of three shirts sent back, part refunded
// and still unfulfilled.
const B = order('B', '2026-11-20T12:00:00Z', {
  orderStatus: 'Unfulfilled',
  items: [item('b1', 2000, 3, 'Unfulfilled')],
  summary: {
    subtotal: 6000,
    adjustments: [
      { kind: 'discount', label: 'Promo', amount: -1000 },
      { kind: 'credit', label: 'Credit', amount: -2000 },
    ],
    shipping: 0,
    salesTax: 275,
    total: 3275,
    stripeFee: 125,
  },
  refund: {
    status: 'Partial',
    amount: 1055,
    card: 1055,
    stripeRefunded: 1055,
    returnedItems: [{ id: 'b1', quantity: 1 }],
  },
});
// C: canceled by the old cancel, which zeroed the totals and kept the charge
// only as the refund.
const C = order('C', '2025-06-10T12:00:00Z', {
  orderStatus: 'Canceled',
  items: [item('c1', 2500, 1, 'Canceled')],
  summary: { subtotal: 0, shipping: 0, salesTax: 0, total: 0, stripeFee: 0 },
  refund: { status: 'Full', amount: 2638 },
});
// D: a legacy staff credit with no adjustments list, and a small balance
// waived on a newer order.
const D = order('D', '2026-01-05T12:00:00Z', {
  items: [item('d1', 3000, 1, 'Shipped')],
  summary: {
    subtotal: 3000,
    shipping: 0,
    salesTax: 165,
    total: 665,
    stripeFee: 49,
  },
  sheboyganLutheranStaffDiscount: { id: 's', email: 'a@b.c', discount: 2500 },
});
const E = order('E', '2026-02-05T12:00:00Z', {
  items: [item('e1', 1000, 1, 'Shipped')],
  summary: {
    subtotal: 1000,
    adjustments: [
      { kind: 'credit', label: 'Credit', amount: -1030 },
      { kind: 'waived', label: 'Small balance waived', amount: -25 },
    ],
    shipping: 0,
    salesTax: 55,
    waived: 25,
    total: 0,
    stripeFee: 0,
  },
});

const all = [A, B, C, D, E];
const s = storeStats(all);
const m = s.money;

assert.strictEqual(itemized(m), m.charged);
assert.strictEqual(m.charged, 4720 + 3275 + 2638 + 665 + 0);
assert.strictEqual(m.merchandise, 4000 + 6000 + 0 + 3000 + 1000);
assert.strictEqual(m.priceCuts, -1000);
assert.strictEqual(m.credits, -2000 - 2500 - 1030);
assert.strictEqual(m.waived, -25);
assert.strictEqual(m.shipping, 500);
assert.strictEqual(m.salesTax, 220 + 275 + 165 + 55);
assert.strictEqual(m.notItemized, 2638);
assert.strictEqual(m.refunded, 1055 + 2638);
assert.strictEqual(m.netSales, m.charged - m.refunded);
assert.strictEqual(m.stripeFees, 167 + 125 + 49);
assert.strictEqual(m.netAfterFees, m.netSales - m.stripeFees);
console.log(
  'money: lines add up to the charge; refunds, fees and legacy orders land right'
);

assert.strictEqual(s.orders, 5);
assert.strictEqual(s.canceledOrders, 1);
assert.strictEqual(s.averageOrder, Math.round(m.netSales / 4));
// One of B's three waiting shirts was paid back, so two are still to make;
// with C's canceled line that is two removed.
assert.strictEqual(s.units, 2 + 2 + 0 + 1 + 1);
assert.strictEqual(s.unitsRemoved, 1 + 1);
console.log('counts: orders, canceled, average and items');

// Each order on its own adds up too.
for (const o of all) {
  const one = storeStats([o]).money;
  assert.strictEqual(itemized(one), one.charged, o.orderId);
}
assert.strictEqual(storeStats([]).averageOrder, 0);
assert.strictEqual(storeStats([C]).averageOrder, 0);
console.log('edge cases: single orders, no orders, only canceled orders');

assert.deepStrictEqual(statsYears(all), [2026, 2025]);
assert.deepStrictEqual(
  ordersInScope(all, 2025).map(o => o.orderId),
  ['A', 'C']
);
assert.strictEqual(ordersInScope(all, 'all').length, 5);
assert.strictEqual(
  storeStats(ordersInScope(all, 2025)).money.netSales +
    storeStats(ordersInScope(all, 2026)).money.netSales,
  m.netSales
);
console.log('scope: years split the orders and their sales add back up');

// Items by product and SKU. Quantities count in full: three of one SKU are
// three. Canceled lines and returned quantities are left out of the units.
const line = (id, product, color, size, quantity, status, over) => ({
  id,
  name: product,
  price: 2000,
  quantity,
  itemTotal: 2000 * quantity,
  personalizationAddons: [],
  sku: {
    storeProductId: product,
    color: { label: color },
    size: { label: size, price: 2000 },
  },
  status: { current: status, meta: {} },
  ...over,
});
const noMoney = {
  summary: { subtotal: 0, shipping: 0, salesTax: 0, total: 0, stripeFee: 0 },
};
const itemOrders = [
  order('I1', '2026-05-01T12:00:00Z', {
    ...noMoney,
    items: [
      line('i1', 'tee', 'Black', 'M', 3, 'Shipped'),
      line('i2', 'tee', 'Black', 'L', 2, 'Unfulfilled', {
        personalizationAddons: [{ id: 'p' }],
      }),
      line('i3', 'hoodie', 'Gray', 'M', 1, 'Fulfilled', {
        merchandiseCode: 'HD-9',
      }),
    ],
    refund: {
      status: 'Partial',
      amount: 2000,
      card: 2000,
      stripeRefunded: 2000,
      returnedItems: [{ id: 'i1', quantity: 1 }],
    },
  }),
  order('I2', '2026-05-02T12:00:00Z', {
    ...noMoney,
    items: [
      line('i4', 'tee', 'Black', 'M', 4, 'Backordered'),
      line('i5', 'tee', 'White', 'S', 2, 'Canceled'),
      // One of two free: the line total is what was charged for it.
      line('i6', 'hoodie', 'Gray', 'S', 2, 'Shipped', { itemTotal: 2000 }),
    ],
  }),
];
const listedProducts = [
  {
    id: 'tee',
    name: 'Tee',
    merchandiseCode: 'MC-100',
    colors: [{ label: 'White' }, { label: 'Black' }],
    sizes: [{ label: 'S' }, { label: 'M' }, { label: 'L' }],
  },
];
listedProducts.push({ id: 'mug', name: 'Mug', colors: [], sizes: [] });
const it = itemStats(itemOrders, listedProducts);
assert.deepStrictEqual(it.unsold, [
  { id: 'mug', name: 'Mug', merchandiseCode: '' },
]);
assert.deepStrictEqual(
  it.products.map(p => p.id),
  ['tee', 'hoodie']
);
const tee = it.products[0];
assert.strictEqual(tee.units, 2 + 2 + 4);
assert.strictEqual(tee.removed, 1 + 2);
assert.strictEqual(tee.shipped, 2);
assert.strictEqual(tee.unfulfilled, 2);
assert.strictEqual(tee.backordered, 4);
assert.strictEqual(tee.fulfilled, 0);
assert.strictEqual(tee.personalized, 2);
assert.strictEqual(tee.sales, 8 * 2000);
// Colors and sizes keep the store product's order. White only has a
// canceled line, so it is listed with nothing sold.
assert.deepStrictEqual(
  tee.colors.map(c => c.label),
  ['White', 'Black']
);
assert.deepStrictEqual(tee.sizes, ['S', 'M', 'L']);
// White was only ever canceled, so it counts as a color with no sales.
assert.deepStrictEqual(tee.unsoldColors, [{ label: 'White', hex: '' }]);
// S only has that canceled line.
assert.deepStrictEqual(tee.unsoldSizes, ['S']);
const sku = (p, color, size) =>
  p.skus.find(k => k.color === color && k.size === size);
assert.strictEqual(sku(tee, 'Black', 'M').units, 6);
assert.strictEqual(sku(tee, 'Black', 'M').shipped, 2);
assert.strictEqual(sku(tee, 'Black', 'M').backordered, 4);
assert.strictEqual(sku(tee, 'Black', 'M').removed, 1);
assert.strictEqual(sku(tee, 'Black', 'L').personalized, 2);
assert.strictEqual(sku(tee, 'White', 'S').units, 0);
assert.strictEqual(sku(tee, 'White', 'S').removed, 2);
assert.strictEqual(unitsInView(tee, 'all'), 8);
assert.strictEqual(unitsInView(tee, 'backordered'), 4);
assert.strictEqual(tee.merchandiseCode, 'MC-100');
const hoodie = it.products[1];
assert.strictEqual(hoodie.merchandiseCode, 'HD-9');
assert.strictEqual(hoodie.units, 3);
assert.strictEqual(hoodie.sales, 2000 + 2000);
// The store does not list the hoodie, so its sizes go in the usual run.
assert.deepStrictEqual(hoodie.sizes, ['S', 'M']);
assert.deepStrictEqual(
  sortSizes(['One Size', 'xl', 'YM', '2XL', 'S', 'Tall', 'XXL']),
  ['YM', 'S', 'xl', '2XL', 'XXL', 'One Size', 'Tall']
);
assert.strictEqual(it.totals.units, storeStats(itemOrders).units);
assert.strictEqual(it.totals.removed, storeStats(itemOrders).unitsRemoved);
for (const c of [it.totals, ...it.products]) {
  assert.strictEqual(
    c.unfulfilled + c.backordered + c.fulfilled + c.shipped,
    c.units
  );
}
for (const p of it.products) {
  for (const key of ['units', 'removed', 'shipped', 'personalized', 'sales']) {
    assert.strictEqual(
      p.skus.reduce((a, k) => a + k[key], 0),
      p[key],
      p.id + ' ' + key
    );
  }
}
const csv = itemsCsv(it.products).split('\r\n');
assert.strictEqual(csv.length, 1 + 3 + 2);
assert.strictEqual(
  csv[0],
  'Product,Merchandise code,Artwork ID,Color,Size,Sold,Unfulfilled,Backordered,Fulfilled,Shipped,Personalized,Canceled or returned'
);
assert.strictEqual(csv[1], 'tee,MC-100,,White,S,0,0,0,0,0,0,2');
assert.strictEqual(csv[2], 'tee,MC-100,,Black,M,6,0,4,0,2,0,1');
assert.strictEqual(
  itemsCsv([{ name: 'Tee, "V" neck', skus: [{ color: 'Black', size: 'M' }] }])
    .split('\r\n')[1]
    .slice(0, 21),
  '"Tee, ""V"" neck",,,B'
);
// Colors and sizes nobody ordered get a row of zeros; ones that already have
// a row (only canceled) do not get a second.
assert.deepStrictEqual(
  itemsCsv([
    {
      name: 'Cap',
      skus: [{ color: 'Black', size: 'M', units: 0 }],
      unsoldColors: [{ label: 'Black' }, { label: 'Red' }],
      unsoldSizes: ['M', '3XL'],
    },
  ])
    .split('\r\n')
    .slice(2),
  ['Cap,,,Red,,0,0,0,0,0,0,0', 'Cap,,,,3XL,0,0,0,0,0,0,0']
);
assert.strictEqual(itemStats(all).totals.units, s.units);
console.log('items: per product and SKU, matching the items sold total; CSV');

const withEmail = (o, email) => ({ ...o, customer: { email } });
const facts = orderFacts([
  withEmail(A, 'One@x.com'),
  withEmail(B, 'one@x.com '),
  withEmail(C, 'two@x.com'),
  withEmail(D, 'three@x.com'),
]);
assert.strictEqual(facts.customers, 3);
assert.strictEqual(facts.repeatCustomers, 1);
assert.strictEqual(facts.refunded, 2);
assert.strictEqual(facts.withBenefit, 2);
assert.strictEqual(facts.first.toISOString(), '2025-03-01T12:00:00.000Z');
assert.strictEqual(facts.last.toISOString(), '2026-11-20T12:00:00.000Z');
assert.strictEqual(orderFacts([]).first, null);
const grouped = [
  { ...A, group: 'Varsity', shippingMethod: 'Primary' },
  { ...B, group: 'JV', shippingMethod: 'Direct' },
  { ...C, group: 'Varsity', shippingMethod: 'Primary' },
  { ...D, group: '', shippingMethod: 'Direct' },
];
const byGroup = salesBy(grouped, o => o.group || 'No group');
assert.deepStrictEqual(
  byGroup.map(g => [g.label, g.orders, g.units, g.netSales]),
  [
    ['Varsity', 2, 2, 4720],
    ['JV', 1, 2, 3275 - 1055],
    ['No group', 1, 1, 665],
  ]
);
assert.strictEqual(
  byGroup.reduce((a, g) => a + g.netSales, 0),
  storeStats(grouped).money.netSales
);
assert.strictEqual(
  salesBy(grouped, o => o.shippingMethod).reduce((a, g) => a + g.orders, 0),
  4
);
console.log('splits: by group and shipping, adding up to net sales');
console.log('order facts: customers, repeats, refunds, benefits and dates');

// F: shipped, but its card refund has not been made in Stripe yet.
const F = order('F', '2026-03-01T12:00:00Z', {
  items: [item('f1', 2000, 1, 'Shipped')],
  summary: {
    subtotal: 2000,
    adjustments: [],
    shipping: 0,
    salesTax: 110,
    total: 2110,
    stripeFee: 91,
  },
  refund: { status: 'Partial', amount: 500, card: 500, stripeRefunded: 0 },
});
const now = new Date('2026-12-07T15:00:00Z');
assert.deepStrictEqual(outstandingWork([...all, F], now), {
  count: 2,
  toFulfil: 1,
  refunds: 1,
  oldestDays: 17,
});
assert.deepStrictEqual(outstandingWork([A, F], now), {
  count: 1,
  toFulfil: 0,
  refunds: 1,
  oldestDays: null,
});
console.log('outstanding: count, split, and the oldest wait');

const w = (openDate, closeDate) => storeWindow({ openDate, closeDate }, now);
assert.deepStrictEqual(w('2026-12-10T15:00:00Z', '2026-12-20T15:00:00Z'), {
  label: 'Opens in',
  value: '3 days',
  phrase: 'Opens in 3 days',
  // Within a week: the time is given, in Central.
  at: 'Thu, Dec. 10 at 9:00 AM CST',
});
assert.deepStrictEqual(w('2026-12-01T15:00:00Z', '2026-12-08T15:00:00Z'), {
  label: 'Closes in',
  value: '1 day',
  phrase: 'Closes in 1 day',
  at: 'Tue, Dec. 8 at 9:00 AM CST',
  urgent: true,
});
assert.deepStrictEqual(w('2026-11-01T15:00:00Z', '2026-12-02T15:00:00Z'), {
  label: 'Closed',
  value: '5 days ago',
  phrase: 'Closed 5 days ago',
});
// Long closed: the date is the value and the day count goes under it.
assert.deepStrictEqual(w('2023-11-01T15:00:00Z', '2024-01-09T15:00:00Z'), {
  label: 'Closed',
  value: 'Jan. 2024',
  phrase: 'Closed Jan. 2024',
  caption: '1,063 days ago',
});
assert.deepStrictEqual(w('2026-11-07T15:00:00Z', null), {
  label: 'Open since',
  value: 'Nov. 2026',
  phrase: 'Open since Nov. 2026',
});
assert.deepStrictEqual(w('2020-01-01T15:00:00Z', '2030-06-01T15:00:00Z'), {
  label: 'Closes in',
  value: '1,272 days',
  phrase: 'Closes in 1,272 days',
});
console.log('store window: upcoming, open, closed, long closed, permanent');

// Personalization: one line per personalized order line still on an order,
// add-ons within add-ons flattened, lines still to make first.
const addon = (label, value, location, subItems = []) => ({
  id: label,
  addon: label,
  value,
  location,
  subItems,
});
const persOrders = [
  order('P1', '2026-06-02T12:00:00Z', {
    ...noMoney,
    customer: { firstName: 'Ann', lastName: 'Lee' },
    group: 'Varsity',
    items: [
      line('p1', 'tee', 'Black', 'M', 2, 'Shipped', {
        personalizationAddons: [addon('Name', 'LEE', 'Back')],
      }),
      line('p2', 'tee', 'Black', 'L', 1, 'Canceled', {
        personalizationAddons: [addon('Name', 'GONE', 'Back')],
      }),
      line('p3', 'tee', 'White', 'S', 1, 'Shipped'),
    ],
  }),
  order('P2', '2026-06-01T12:00:00Z', {
    ...noMoney,
    customer: { firstName: 'Bo', lastName: 'Diaz' },
    items: [
      line('p4', 'tee', 'Black', 'S', 1, 'Unfulfilled', {
        personalizationAddons: [
          addon('Name', 'DIAZ, "B"', 'Back', [addon('Number', '12', 'Back')]),
        ],
      }),
    ],
  }),
];
const pers = personalizationStats(persOrders, listedProducts);
assert.deepStrictEqual(pers.totals, {
  all: 3,
  unfulfilled: 1,
  backordered: 0,
  fulfilled: 0,
  shipped: 2,
});
assert.strictEqual(pers.products.length, 1);
assert.strictEqual(pers.products[0].merchandiseCode, 'MC-100');
assert.deepStrictEqual(
  pers.products[0].lines.map(l => [l.orderId, l.status, l.quantity]),
  [
    ['P2', 'unfulfilled', 1],
    ['P1', 'shipped', 2],
  ]
);
assert.deepStrictEqual(pers.products[0].lines[0].parts, [
  { label: 'Name', value: 'DIAZ, "B"', location: 'Back' },
  { label: 'Number', value: '12', location: 'Back' },
]);
assert.strictEqual(pers.products[0].lines[1].customer, 'Ann Lee');
assert.strictEqual(pers.totals.all, itemStats(persOrders).totals.personalized);
const persCsv = personalizationCsv(pers.products).split('\r\n');
assert.strictEqual(persCsv.length, 3);
assert.strictEqual(
  persCsv[1],
  'tee,MC-100,,Black,S,1,unfulfilled,"Name: DIAZ, ""B"" [Back]; Number: 12 [Back]",P2,Bo Diaz,'
);
console.log('personalization: lines, order, totals and CSV');

// Trends: buckets are Central-time days, weeks or months, gaps included.
const at = (id, createdAt) => ({ ...A, orderId: id, createdAt });
const daily = salesTrend([
  at('t1', '2026-11-10T18:00:00Z'),
  // 03:30 UTC on the 11th is still the 10th in Central time.
  at('t2', '2026-11-11T03:30:00Z'),
  at('t3', '2026-11-13T18:00:00Z'),
]);
assert.strictEqual(daily.bucket, 'day');
assert.deepStrictEqual(
  daily.points.map(p => [p.start, p.orders, p.netSales]),
  [
    ['2026-11-10', 2, 9440],
    ['2026-11-11', 0, 0],
    ['2026-11-12', 0, 0],
    ['2026-11-13', 1, 4720],
  ]
);
assert.strictEqual(daily.points[0].units, 4);
const weekly = salesTrend([
  at('w1', '2026-08-03T18:00:00Z'),
  at('w2', '2026-11-13T18:00:00Z'),
]);
assert.strictEqual(weekly.bucket, 'week');
assert.strictEqual(weekly.points[0].start, '2026-08-02');
assert.strictEqual(weekly.points[0].label, 'Week of Aug. 2, 2026');
assert.strictEqual(weekly.points.length, 15);
const monthly = salesTrend(all);
assert.strictEqual(monthly.bucket, 'month');
assert.strictEqual(monthly.points[0].start, '2025-03-01');
assert.strictEqual(monthly.points.length, 21);
for (const trend of [daily, weekly, monthly]) {
  assert.ok(trend.points.every(p => p.tick && p.label));
}
assert.strictEqual(
  monthly.points.reduce((a, p) => a + p.netSales, 0),
  m.netSales
);
assert.strictEqual(
  monthly.points.reduce((a, p) => a + p.orders, 0),
  all.length
);
assert.strictEqual(salesTrend(all, 'day').bucket, 'day');
assert.deepStrictEqual(salesTrend([]).points, []);
console.log('trends: day, week and month buckets in Central time, adding up');

assert.strictEqual(
  trendBucketStart('2026-11-11T03:30:00Z', 'day'),
  '2026-11-10'
);
assert.strictEqual(
  trendBucketStart('2026-11-13T18:00:00Z', 'week'),
  '2026-11-08'
);
assert.strictEqual(
  trendCsv(daily.points, 'day').split('\r\n')[1],
  '2026-11-10,2,4,94.40,3.34,91.06'
);
// Each order's Stripe fee lands in the bucket the order is in.
assert.strictEqual(daily.points[0].stripeFees, 167 + 167);
assert.strictEqual(
  trendCsv(daily.points, 'day').split('\r\n')[0],
  'Day,Orders,Items,Net sales,Stripe fees,Net after Stripe fees'
);
// A negative amount stays a number: no apostrophe in front of it.
assert.strictEqual(
  trendCsv(
    [
      {
        start: '2026-11-10',
        orders: 1,
        units: 0,
        netSales: 0,
        stripeFees: 167,
      },
    ],
    'day'
  ).split('\r\n')[1],
  '2026-11-10,1,0,0.00,1.67,-1.67'
);
console.log('trends: bucket of a date, and CSV');

// An order with no fee on record has it worked out from the charge, as the
// orders export does: 2.9% + 30 cents.
{
  const noFee = order('nofee', '2026-11-10T18:00:00Z', {
    summary: { subtotal: 10000, shipping: 0, salesTax: 0, total: 10000 },
  });
  assert.strictEqual(storeStats([noFee]).money.stripeFees, 10000 * 0.029 + 30);
  assert.strictEqual(
    salesTrend([noFee], 'day').points[0].stripeFees,
    10000 * 0.029 + 30
  );
  // An order with no total at all counts as nothing charged, not as NaN.
  const noTotal = order('nototal', '2026-11-10T18:00:00Z', { summary: {} });
  assert.strictEqual(storeStats([noTotal]).money.charged, 0);
  assert.strictEqual(storeStats([noTotal]).money.netSales, 0);
}
// A size or color listed twice is unsold once.
{
  const twice = itemStats(
    [
      order('dup', '2026-11-10T18:00:00Z', {
        summary: { subtotal: 1000, total: 1000, stripeFee: 59 },
        items: [
          {
            ...item('i1', 1000, 1, 'Unfulfilled'),
            name: 'Cap',
            sku: {
              storeProductId: 'cap',
              color: { label: 'Black', hex: '#000' },
              size: { label: 'M' },
            },
          },
        ],
      }),
    ],
    [
      {
        id: 'cap',
        name: 'Cap',
        colors: [
          { label: 'Black', hex: '#000' },
          { label: 'Red', hex: '#f00' },
          { label: 'Red', hex: '#f00' },
        ],
        sizes: [{ label: 'M' }, { label: 'XL' }, { label: 'XL' }],
      },
    ]
  ).products[0];
  assert.deepStrictEqual(twice.unsoldSizes, ['XL']);
  assert.deepStrictEqual(
    twice.unsoldColors.map(c => c.label),
    ['Red']
  );
}
console.log('fees with none on record, a missing total, and repeated sizes');

const pLine = (id, quantity, status, over) => ({
  id,
  quantity,
  status: { current: status },
  personalizationAddons: [
    { id: 'a', price: 500, subItems: [{ id: 'b', price: 200, subItems: [] }] },
  ],
  ...over,
});
const paid = personalizationSales([
  {
    refund: { returnedItems: [{ id: 'p2', quantity: 1 }] },
    items: [
      // Recorded per unit: used as it is.
      pLine('p1', 2, 'Shipped', { personalizationTotal: 600 }),
      // Not recorded: add-ons and sub-items, less the returned unit.
      pLine('p2', 3, 'Shipped'),
      pLine('p3', 4, 'Canceled'),
      {
        id: 'p4',
        quantity: 5,
        status: { current: 'Shipped' },
        personalizationAddons: [],
      },
    ],
  },
]);
assert.deepStrictEqual(paid, { sales: 2600, units: 4, approximate: false });
assert.strictEqual(
  personalizationSales([
    {
      items: [
        {
          id: 'x',
          quantity: 1,
          status: { current: 'Shipped' },
          personalizationAddons: [{ id: 'a' }],
        },
      ],
    },
  ]).approximate,
  true
);
console.log('personalization sales: recorded, worked out, and approximate');

const stretched = salesTrend([at('s1', '2026-11-10T18:00:00Z')], 'day', {
  from: '2026-11-08T18:00:00Z',
  to: '2026-11-11T18:00:00Z',
});
assert.deepStrictEqual(
  stretched.points.map(p => [p.start, p.orders]),
  [
    ['2026-11-08', 0],
    ['2026-11-09', 0],
    ['2026-11-10', 1],
    ['2026-11-11', 0],
  ]
);
// A range inside the orders trims nothing.
assert.strictEqual(
  salesTrend(all, 'month', { from: '2026-01-01T12:00:00Z' }).points.length,
  monthly.points.length
);
console.log('trends: stretched to cover the store dates');

// An order canceled the old way that had used a credit: the credit is not
// shown against merchandise that is no longer there.
const oldCancelWithCredit = order('OC', '2025-07-01T12:00:00Z', {
  orderStatus: 'Canceled',
  items: [item('oc1', 5000, 2, 'Canceled')],
  summary: {
    subtotal: 0,
    adjustments: [{ kind: 'credit', label: 'Credit', amount: -5000 }],
    shipping: 0,
    salesTax: 0,
    total: 0,
    stripeFee: 0,
  },
  refund: { status: 'Full', amount: 5500, card: 5500, stripeRefunded: 5500 },
});
const oc = storeStats([oldCancelWithCredit]).money;
assert.strictEqual(oc.credits, 0);
assert.strictEqual(oc.notItemized, 5500);
assert.strictEqual(oc.charged, 5500);
assert.strictEqual(oc.netSales, 0);
assert.strictEqual(orderFacts([oldCancelWithCredit]).withBenefit, 0);

// A line with no total recorded counts its units and no dollars.
const noTotal = { ...item('nt1', 2000, 2, 'Shipped'), itemTotal: undefined };
const nt = itemStats([
  order('NT', '2026-01-05T12:00:00Z', {
    items: [noTotal],
    summary: { subtotal: 4000, shipping: 0, salesTax: 0, total: 4000 },
  }),
]);
assert.strictEqual(nt.totals.units, 2);
assert.strictEqual(nt.totals.sales, 0);

// Dates that cannot be read do not throw, and "today" reads as a sentence.
assert.strictEqual(w('garbage', null).value, '–');
assert.strictEqual(w('2025-01-01T12:00:00Z', 'garbage').label, 'Open since');
assert.strictEqual(w('', '').value, '–');
const closesToday = storeWindow(
  { openDate: '2025-01-01T12:00:00Z', closeDate: '2026-12-07T23:00:00Z' },
  new Date('2026-12-07T18:00:00Z')
);
// Under a day is counted in hours, then minutes.
assert.deepStrictEqual(closesToday, {
  label: 'Closes in',
  value: '5 hours',
  phrase: 'Closes in 5 hours',
  at: 'Mon, Dec. 7 at 5:00 PM CST',
  urgent: true,
});
const closesSoon = storeWindow(
  { openDate: '2025-01-01T12:00:00Z', closeDate: '2026-12-07T18:40:30Z' },
  new Date('2026-12-07T18:00:00Z')
);
assert.strictEqual(closesSoon.phrase, 'Closes in 40 minutes');
const opensTonight = storeWindow(
  { openDate: '2026-12-08T06:00:00Z', closeDate: '2026-12-20T06:00:00Z' },
  new Date('2026-12-07T18:00:00Z')
);
assert.deepStrictEqual(opensTonight, {
  label: 'Opens in',
  value: '12 hours',
  phrase: 'Opens in 12 hours',
  at: 'Tue, Dec. 8 at 12:00 AM CST',
});
// Five days out: the time shows, but it is not pressing yet.
const closesThisWeek = storeWindow(
  { openDate: '2025-01-01T12:00:00Z', closeDate: '2026-12-12T18:00:00Z' },
  new Date('2026-12-07T18:00:00Z')
);
assert.strictEqual(closesThisWeek.at, 'Sat, Dec. 12 at 12:00 PM CST');
assert.strictEqual(closesThisWeek.urgent, undefined);
// More than a week out: the date alone.
assert.strictEqual(
  w('2026-11-01T15:00:00Z', '2026-12-20T15:00:00Z').at,
  undefined
);

// Text that a spreadsheet would run as a formula is made plain.
const formulaCsv = personalizationCsv(
  personalizationStats([
    order('F', '2026-02-01T12:00:00Z', {
      customer: { firstName: '=cmd', lastName: 'X', email: 'f@example.com' },
      items: [
        {
          ...item('f1', 2000, 1, 'Unfulfilled'),
          name: 'Tee',
          personalizationAddons: [
            { id: 'p1', addon: 'Name', value: '=SUM(A1:A9)', subItems: [] },
          ],
        },
      ],
      summary: { subtotal: 2000, shipping: 0, salesTax: 0, total: 2000 },
    }),
  ]).products
);
assert.ok(formulaCsv.includes("'=cmd X"));
assert.ok(!/(^|,)=/m.test(formulaCsv));
console.log(
  'edge cases: old cancels with a credit, missing totals, bad dates, formula text'
);

// A line paid back in full while still waiting is still a unit to produce,
// and still on the personalization list, until it is canceled.
const queuedRefund = order('Q', '2026-03-01T12:00:00Z', {
  orderStatus: 'Unfulfilled',
  items: [
    {
      ...item('q1', 2000, 1, 'Unfulfilled'),
      name: 'Tee',
      personalizationAddons: [
        { id: 'qa', addon: 'Name', value: 'LEE', subItems: [] },
      ],
    },
    item('q2', 2000, 2, 'Shipped'),
  ],
  summary: { subtotal: 6000, shipping: 0, salesTax: 0, total: 6000 },
  refund: {
    status: 'Partial',
    amount: 4000,
    card: 4000,
    stripeRefunded: 4000,
    returnedItems: [
      { id: 'q1', quantity: 1 },
      { id: 'q2', quantity: 1 },
    ],
  },
});
const q = itemStats([queuedRefund]).totals;
assert.strictEqual(q.unfulfilled, 1);
assert.strictEqual(q.shipped, 1);
assert.strictEqual(q.units, 2);
assert.strictEqual(q.removed, 1);
assert.strictEqual(personalizationStats([queuedRefund]).products.length, 1);
// Paid back in part while waiting: fewer are being made, so those come off,
// and the count does not change when the line ships.
const partQueued = status =>
  itemStats([
    order('PQ', '2026-03-02T12:00:00Z', {
      items: [item('pq1', 2000, 3, status)],
      summary: { subtotal: 6000, shipping: 0, salesTax: 0, total: 6000 },
      refund: {
        status: 'Partial',
        amount: 2000,
        card: 2000,
        stripeRefunded: 2000,
        returnedItems: [{ id: 'pq1', quantity: 1 }],
      },
    }),
  ]).totals;
for (const status of ['Unfulfilled', 'Fulfilled', 'Shipped', undefined]) {
  assert.strictEqual(partQueued(status).units, 2);
  assert.strictEqual(partQueued(status).removed, 1);
  assert.strictEqual(partQueued(status).sales, 4000);
}
console.log('refunds: a paid-back line still waiting stays a unit to produce');

// The orders behind a count: every color and size keeps the lines its units
// are on, oldest order first, and the lines add back up to the counts.
const behind = itemStats([
  order('L2', '2026-03-05T12:00:00Z', {
    customer: { firstName: 'Pat', lastName: 'Lee' },
    group: 'Varsity',
    items: [
      line('b1', 'tee', 'Navy', 'XL', 2, 'Unfulfilled'),
      line('b2', 'tee', 'Navy', 'M', 1, 'Shipped'),
    ],
  }),
  order('L1', '2026-03-01T12:00:00Z', {
    items: [
      {
        ...line('b3', 'tee', 'Navy', 'XL', 1, 'Shipped'),
        personalizationAddons: [
          { id: 'ba', addon: 'Name', value: 'LEE', subItems: [] },
        ],
      },
      // Canceled: no units left, so it is not one of the orders behind XL.
      line('b4', 'tee', 'Navy', 'XL', 3, 'Canceled'),
    ],
  }),
]).products[0];
const navyXl = behind.skus.find(s => s.color === 'Navy' && s.size === 'XL');
assert.deepStrictEqual(
  navyXl.lines.map(l => [l.orderId, l.quantity, l.status, l.personalized]),
  [
    ['L1', 1, 'shipped', true],
    ['L2', 2, 'unfulfilled', false],
  ]
);
assert.strictEqual(navyXl.lines[1].customer, 'Pat Lee');
// What is printed goes with the line; a plain line has none.
assert.deepStrictEqual(
  navyXl.lines.map(l => l.print),
  ['LEE', '']
);
assert.strictEqual(navyXl.lines[1].group, 'Varsity');
for (const s of behind.skus) {
  const sum = view =>
    linesInView(s.lines, view).reduce((n, l) => n + l.quantity, 0);
  assert.strictEqual(sum('all'), s.units);
  assert.strictEqual(sum('unfulfilled'), s.unfulfilled);
  assert.strictEqual(sum('shipped'), s.shipped);
  assert.strictEqual(sum('personalized'), s.personalized);
}
console.log('items: the order lines behind each color and size');

// The homepage's periods, in Central time. Noon Central on Dec. 8, 2026.
{
  const now = new Date('2026-12-08T18:00:00Z');
  const iso = range => [
    range.from && range.from.toISOString(),
    range.to && range.to.toISOString(),
    range.previous && range.previous.from.toISOString(),
    range.previous && range.previous.to.toISOString(),
  ];
  // Today so far against yesterday up to the same time.
  assert.deepStrictEqual(iso(presetRange('today', now)), [
    '2026-12-08T06:00:00.000Z',
    '2026-12-09T06:00:00.000Z',
    '2026-12-07T06:00:00.000Z',
    '2026-12-07T18:00:00.000Z',
  ]);
  // Seven days counting today.
  assert.deepStrictEqual(iso(presetRange('last7', now)).slice(0, 3), [
    '2026-12-02T06:00:00.000Z',
    '2026-12-09T06:00:00.000Z',
    '2026-11-25T06:00:00.000Z',
  ]);
  assert.deepStrictEqual(iso(presetRange('thisMonth', now)), [
    '2026-12-01T06:00:00.000Z',
    '2027-01-01T06:00:00.000Z',
    '2026-11-01T05:00:00.000Z',
    // As far into November as now is into December: noon on the 8th. The
    // clocks went back on November 1, and the cut still lands on noon.
    '2026-11-08T18:00:00.000Z',
  ]);
  // A finished month is compared with all of the one before it.
  assert.deepStrictEqual(iso(presetRange('lastMonth', now)), [
    '2026-11-01T05:00:00.000Z',
    '2026-12-01T06:00:00.000Z',
    '2026-10-01T05:00:00.000Z',
    '2026-11-01T05:00:00.000Z',
  ]);
  assert.deepStrictEqual(iso(presetRange('lastYear', now)).slice(0, 2), [
    '2025-01-01T06:00:00.000Z',
    '2026-01-01T06:00:00.000Z',
  ]);
  assert.deepStrictEqual(iso(presetRange('all', now)), [
    null,
    null,
    null,
    null,
  ]);
  // Late evening Central is already tomorrow in UTC; today is still the 8th.
  assert.strictEqual(
    presetRange('today', new Date('2026-12-09T04:30:00Z')).from.toISOString(),
    '2026-12-08T06:00:00.000Z'
  );
  assert.ok(isRangePreset('last30') && !isRangePreset('nope'));

  const paid = (id, createdAt, total) =>
    order(id, createdAt, {
      summary: { subtotal: total, total, stripeFee: 59 },
      items: [item(id, total, 2, 'Shipped')],
    });
  const rows = [
    {
      _id: 'a',
      name: 'Alpha',
      orders: [
        paid('a1', '2026-12-02T18:00:00Z', 5000),
        paid('a2', '2026-12-07T18:00:00Z', 3000),
        // November: the period before.
        paid('a0', '2026-11-03T18:00:00Z', 4000),
      ],
    },
    {
      _id: 'b',
      name: 'Beta',
      orders: [paid('b1', '2026-12-05T18:00:00Z', 9000)],
    },
    // Only an order from before: not a store with orders this month.
    {
      _id: 'c',
      name: 'Gamma',
      orders: [paid('c0', '2026-11-05T18:00:00Z', 100)],
    },
  ];
  const home = allStoresStats(
    rows,
    'thisMonth',
    presetRange('thisMonth', now),
    now
  );
  assert.strictEqual(home.totals.orders, 3);
  assert.strictEqual(home.totals.money.netSales, 17000);
  assert.strictEqual(home.totals.units, 6);
  assert.deepStrictEqual(
    home.stores.map(s => [s.id, s.orders, s.units, s.netSales]),
    [
      ['b', 1, 2, 9000],
      ['a', 2, 4, 8000],
    ]
  );
  const { from: beforeFrom, to: beforeTo, ...before } = home.previous;
  assert.deepStrictEqual(before, {
    orders: 2,
    units: 4,
    netSales: 4100,
    refunded: 0,
  });
  assert.strictEqual(home.refundedOrders, 0);
  // One product a store here, most garments first; ties by sales.
  assert.deepStrictEqual(
    home.products.map(p => [p.storeId, p.units, p.sales]),
    [
      ['a', 4, 16000],
      ['b', 2, 18000],
    ]
  );
  assert.strictEqual(home.productCount, 2);
  // The period's orders, newest first, each with its store and its total.
  assert.deepStrictEqual(
    home.latest.map(o => [o.orderId, o.storeId, o.storeName, o.total]),
    [
      ['a2', 'a', 'Alpha', 3000],
      ['b1', 'b', 'Beta', 9000],
      ['a1', 'a', 'Alpha', 5000],
    ]
  );
  // An unfulfilled order with its receipt printed reads as printed, and
  // an order with no name on it has an empty one, not "undefined".
  const named = allStoresStats(
    [
      {
        _id: 'a',
        name: 'Alpha',
        orders: [
          {
            ...paid('p1', '2026-12-02T18:00:00Z', 5000),
            orderStatus: 'Unfulfilled',
            meta: { receiptPrinted: true },
            customer: { firstName: ' Ann ', lastName: 'Lee' },
          },
          {
            ...paid('p2', '2026-12-03T18:00:00Z', 5000),
            orderStatus: 'Unfulfilled',
            meta: {},
            customer: undefined,
          },
        ],
      },
    ],
    'thisMonth',
    presetRange('thisMonth', now),
    now
  );
  // An old order with no summary, status or items, as the query hands it
  // over (an empty summary and no items), adds up to nothing instead of
  // stopping the whole answer.
  const bare = allStoresStats(
    [
      {
        _id: 'a',
        name: 'Alpha',
        orders: [
          {
            orderId: 'x1',
            createdAt: '2026-12-02T18:00:00Z',
            summary: {},
            refund: {},
            items: [],
          },
          paid('x2', '2026-12-03T18:00:00Z', 5000),
        ],
      },
    ],
    'thisMonth',
    presetRange('thisMonth', now),
    now
  );
  assert.strictEqual(bare.totals.orders, 2);
  assert.strictEqual(bare.totals.money.netSales, 5000);
  assert.ok(!/NaN/.test(JSON.stringify(bare)));
  assert.deepStrictEqual(
    bare.latest.map(o => [o.orderId, o.status, o.total]),
    [
      ['x2', bare.latest[0].status, 5000],
      ['x1', '', 0],
    ]
  );
  // A year still being typed is not a period.
  assert.strictEqual(
    asRangeChoice({ preset: 'custom', from: '0202-11-01', to: '2026-11-08' }),
    null
  );
  assert.deepStrictEqual(
    named.latest.map(o => [o.orderId, o.status, o.customer]),
    [
      ['p2', 'Unfulfilled', ''],
      ['p1', 'Printed', 'Ann Lee'],
    ]
  );
  // Compared with the first of last month up to the same point in it.
  assert.strictEqual(beforeFrom, '2026-11-01T05:00:00.000Z');
  assert.strictEqual(beforeTo, '2026-11-08T18:00:00.000Z');
  // Each store's own net sales less what Stripe kept on them.
  for (const s of home.stores) {
    assert.ok(s.netAfterFees > 0 && s.netAfterFees < s.netSales);
  }
  assert.strictEqual(home.trend.through, 7);
  // November's first eight days, to set against December's.
  assert.strictEqual(home.trend.before.length, 8);
  assert.strictEqual(home.trend.before[0].start, '2026-11-01');
  assert.strictEqual(
    home.trend.before.reduce((sum, p) => sum + p.netSales, 0),
    4100
  );
  assert.deepStrictEqual(
    home.stores.map(s => [s.openDate, s.closeDate]),
    [
      [null, null],
      [null, null],
    ]
  );
  // The chart runs from the first of the month to today, quiet days and all.
  assert.strictEqual(home.trend.bucket, 'day');
  assert.strictEqual(home.trend.points.length, 8);
  assert.strictEqual(home.trend.points[0].start, '2026-12-01');
  assert.strictEqual(
    home.trend.points.reduce((sum, p) => sum + p.netSales, 0),
    17000
  );
  // All time: everything, and nothing to compare with.
  const ever = allStoresStats(rows, 'all', presetRange('all', now), now);
  assert.strictEqual(ever.totals.orders, 5);
  assert.strictEqual(ever.previous, null);
  assert.deepStrictEqual(ever.trend.before, []);
  assert.strictEqual(ever.stores.length, 3);
  // Today is charted by the hour: the whole day, with the hours still to
  // come left empty.
  const day = allStoresStats(
    [
      {
        _id: 'a',
        name: 'Alpha',
        orders: [
          paid('h0', '2026-12-08T06:30:00Z', 2500),
          paid('h1', '2026-12-08T15:10:00Z', 4000),
          paid('h2', '2026-12-08T15:50:00Z', 1000),
          paid('h3', '2026-12-07T15:00:00Z', 700),
        ],
      },
    ],
    'today',
    presetRange('today', now),
    now
  );
  assert.strictEqual(day.trend.bucket, 'hour');
  assert.strictEqual(day.trend.points.length, 24);
  assert.strictEqual(day.trend.points[0].tick, '12 AM');
  assert.strictEqual(day.trend.points[0].netSales, 2500);
  assert.strictEqual(day.trend.points[9].label, '9 AM – 10 AM');
  assert.strictEqual(day.trend.points[9].orders, 2);
  assert.strictEqual(day.trend.points[9].netSales, 5000);
  // Noon Central is the thirteenth hour.
  assert.strictEqual(day.trend.through, 12);
  assert.strictEqual(
    day.trend.points.reduce((sum, p) => sum + p.netSales, 0),
    day.totals.money.netSales
  );
  assert.strictEqual(day.previous.netSales, 700);
  // Yesterday by the hour, up to noon: its 9 AM order is the tenth point.
  assert.strictEqual(day.trend.before.length, 12);
  assert.strictEqual(day.trend.before[9].netSales, 700);
  // Picked dates: both ends included, compared with as many days straight
  // before. A finished run is compared with all of them.
  const picked = choiceRange(
    { preset: 'custom', from: '2026-11-02', to: '2026-11-05' },
    now
  );
  assert.deepStrictEqual(iso(picked), [
    '2026-11-02T06:00:00.000Z',
    '2026-11-06T06:00:00.000Z',
    '2026-10-29T05:00:00.000Z',
    '2026-11-02T06:00:00.000Z',
  ]);
  // One still going is cut to the same time of day.
  assert.deepStrictEqual(
    iso(
      choiceRange(
        { preset: 'custom', from: '2026-12-07', to: '2026-12-08' },
        now
      )
    ),
    [
      '2026-12-07T06:00:00.000Z',
      '2026-12-09T06:00:00.000Z',
      '2026-12-05T06:00:00.000Z',
      '2026-12-06T18:00:00.000Z',
    ]
  );
  assert.deepStrictEqual(asRangeChoice('last7'), { preset: 'last7' });
  assert.deepStrictEqual(asRangeChoice({ preset: 'all', from: 'x' }), {
    preset: 'all',
  });
  assert.strictEqual(
    asRangeChoice({ preset: 'custom', from: '2026-02-30', to: '2026-03-01' }),
    null
  );
  assert.strictEqual(
    asRangeChoice({ preset: 'custom', from: '2026-03-02', to: '2026-03-01' }),
    null
  );
  assert.strictEqual(
    asRangeChoice({ preset: 'custom', from: '2026-03-01' }),
    null
  );
  assert.strictEqual(asRangeChoice('nonsense'), null);
  assert.strictEqual(
    centralDay(new Date('2026-12-09T03:00:00Z')),
    '2026-12-08'
  );
  // A single picked day is charted by the hour, like today.
  const oneDay = allStoresStats(
    rows,
    'custom',
    choiceRange(
      { preset: 'custom', from: '2026-12-02', to: '2026-12-02' },
      now
    ),
    now
  );
  assert.strictEqual(oneDay.preset, 'custom');
  assert.strictEqual(oneDay.trend.bucket, 'hour');
  assert.strictEqual(oneDay.trend.points.length, 24);
  assert.strictEqual(oneDay.trend.through, 23);
  assert.strictEqual(
    oneDay.trend.points.reduce((sum, p) => sum + p.orders, 0),
    oneDay.totals.orders
  );
  // Nothing in the period.
  const none = allStoresStats([], 'today', presetRange('today', now), now);
  assert.strictEqual(none.totals.orders, 0);
  assert.deepStrictEqual(none.trend.points, []);
}
console.log('homepage: periods in Central time, and all stores added up');
