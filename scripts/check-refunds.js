/*
 * Checks the refund arithmetic and what the customer's refund email says
 * about it: how a refund splits between the card and a member's credit, the
 * lines it is made of, shipping kept or re-priced, second refunds, old
 * orders, and which items a refund takes off the order.
 *
 * Synthetic orders only. It reads no database and sends no email, so it is
 * safe to run anywhere:
 *
 *   yarn check:refunds
 *
 * Each section prints one line when it passes; a failed assertion stops the
 * run with a non-zero exit. Run it after any change to utils/refund.ts,
 * utils/refundEmail.ts, utils/refundResult.ts or core/pricing.
 */
const assert = require('assert');
const compileForCheck = require('./lib/compileForCheck');

const build = compileForCheck('check-refunds', [
  'utils/refund.ts',
  'utils/refundEmail.ts',
  'utils/refundResult.ts',
]);
const { computeRefund, applyChoices } = require(build + '/utils/refund.js');
const { refundEmail, refundEmailContent } = require(build +
  '/utils/refundEmail.js');

const item = (id, price, quantity, status) => ({
  id,
  name: 'Item ' + id,
  price,
  quantity,
  itemTotal: price * quantity,
  personalizationAddons: [],
  sku: {
    storeProductId: 'sp-' + id,
    color: { label: 'Black' },
    size: { label: 'M' },
  },
  status: { current: status, meta: {} },
});
const shipping = { price: 1000, freeMinimum: 5000 };
const items1 = id => ({ mode: 'items', returnedItems: [{ id, quantity: 1 }] });
const sums = b =>
  assert.strictEqual(b.items + b.benefit + b.salesTax + b.shipping, b.total);

// A: credit order, one unshipped item, $10 shipping.
const A = {
  orderId: 'A',
  items: [item('a1', 2000, 1, 'Unfulfilled')],
  shippingMethod: 'Direct',
  summary: {
    subtotal: 2000,
    salesTax: 110,
    shipping: 1000,
    total: 2940,
    adjustments: [{ kind: 'credit', label: 'Staff Credit', amount: -170 }],
  },
  benefit: {
    benefitId: 'b',
    type: 'credit',
    email: 'm@example.com',
    used: 170,
    remainingAfter: 0,
  },
  refund: { status: 'None', amount: 0 },
  customer: {},
};
const ctxA = { order: A, benefit: null, shipping };
let s = computeRefund(ctxA, { ...items1('a1'), shipping: 'reprice' });
assert.deepStrictEqual(s.breakdown, {
  items: 2000,
  benefit: 0,
  salesTax: 110,
  shipping: 1000,
  shippingKept: 0,
  total: 3110,
});
assert.strictEqual(s.breakdown.total, s.card + s.creditRestored);
sums(s.breakdown);
s = computeRefund(ctxA, { ...items1('a1'), shipping: 'keep' });
assert.deepStrictEqual(s.breakdown, {
  items: 2000,
  benefit: 0,
  salesTax: 110,
  shipping: 0,
  shippingKept: 1000,
  total: 2110,
});
let mail = refundEmail({
  orderId: 'A',
  storeName: 'Test',
  ...refundEmailContent(A, s),
});
assert.ok(
  mail.text.includes('- Shipping: Not refunded') &&
    mail.text.includes('- Refund total: $21.10')
);
// Credit not restored: the lines no longer come to what the customer gets, so the email leaves them out.
s = applyChoices(
  computeRefund(ctxA, { ...items1('a1'), shipping: 'reprice' }),
  { restoreCredit: false, restock: [] }
);
assert.strictEqual(refundEmailContent(A, s).breakdown, undefined);
console.log(
  'A ok: credit order. reprice 20.00 + 1.10 + 10.00 = 31.10; keep = 21.10 with "Shipping: Not refunded"; left out when credit is not restored'
);

// B: two $30 shipped items, free shipping earned. Returning one drops under the minimum.
const B = {
  orderId: 'B',
  items: [item('b1', 3000, 1, 'Shipped'), item('b2', 3000, 1, 'Shipped')],
  shippingMethod: 'Direct',
  summary: {
    subtotal: 6000,
    salesTax: 330,
    shipping: 0,
    total: 6330,
    adjustments: [],
  },
  refund: { status: 'None', amount: 0 },
  customer: {},
};
const ctxB = { order: B, benefit: null, shipping };
s = computeRefund(ctxB, { ...items1('b1'), shipping: 'reprice' });
assert.deepStrictEqual(s.breakdown, {
  items: 3000,
  benefit: 0,
  salesTax: 165,
  shipping: -1000,
  shippingKept: 1000,
  total: 2165,
});
assert.strictEqual(s.breakdown.total, s.card);
mail = refundEmail({
  orderId: 'B',
  storeName: 'Test',
  ...refundEmailContent(B, s),
});
assert.ok(/free shipping minimum: -\$10\.00/.test(mail.text));
s = computeRefund(ctxB, { ...items1('b1'), shipping: 'keep' });
assert.deepStrictEqual(s.breakdown, {
  items: 3000,
  benefit: 0,
  salesTax: 165,
  shipping: 0,
  shippingKept: 0,
  total: 3165,
});
mail = refundEmail({
  orderId: 'B',
  storeName: 'Test',
  ...refundEmailContent(B, s),
});
assert.ok(
  !mail.text.includes('Shipping'),
  'no shipping was ever charged, so the email does not mention it'
);
console.log(
  'B ok: under the free minimum. reprice 30.00 + 1.65 - 10.00 = 21.65; keep = 31.65 with no shipping line'
);

// B2: a second refund on B. The first kept shipping; the second takes the other item.
const B2 = {
  ...B,
  refund: {
    status: 'Partial',
    amount: 3165,
    card: 3165,
    returnedItems: [{ id: 'b1', quantity: 1 }],
    shipping: 'keep',
  },
};
s = computeRefund(
  { order: B2, benefit: null, shipping },
  { ...items1('b2'), shipping: 'keep' }
);
assert.deepStrictEqual(
  [s.card, s.breakdown && s.breakdown.total],
  [3165, 3165]
);
sums(s.breakdown);
// An amount refund already on the order: the before no longer reproduces, so there is no breakdown.
const B3 = { ...B, refund: { status: 'Partial', amount: 500, card: 500 } };
s = computeRefund(
  { order: B3, benefit: null, shipping },
  { ...items1('b1'), shipping: 'keep' }
);
assert.strictEqual(s.breakdown, null);
console.log(
  'B2 ok: second refund adds up on its own; an earlier amount refund turns the breakdown off'
);

// C: $10 discount on a $40 shipped item with $10 shipping; full return, shipping re-priced.
const C = {
  orderId: 'C',
  items: [item('c1', 4000, 1, 'Shipped')],
  shippingMethod: 'Direct',
  summary: {
    subtotal: 4000,
    salesTax: 165,
    shipping: 1000,
    total: 4165,
    adjustments: [{ kind: 'discount', label: 'Promo', amount: -1000 }],
  },
  benefit: {
    benefitId: 'b',
    type: 'discount',
    email: 'm@example.com',
    used: 1000,
    remainingAfter: 0,
  },
  refund: { status: 'None', amount: 0 },
  customer: {},
};
s = computeRefund(
  { order: C, benefit: null, shipping },
  { ...items1('c1'), shipping: 'reprice' }
);
assert.deepStrictEqual(s.breakdown, {
  items: 4000,
  benefit: -1000,
  salesTax: 165,
  shipping: 1000,
  shippingKept: 0,
  total: 4165,
});
assert.strictEqual(s.breakdown.total, s.card);
mail = refundEmail({
  orderId: 'C',
  storeName: 'Test',
  ...refundEmailContent(C, s, '  Sorry about that.\nSecond line <b>  '),
});
assert.ok(mail.text.includes('- Promo: -$10.00'));
assert.ok(
  mail.html.includes('Sorry about that.<br />Second line &lt;b&gt;'),
  'the note is escaped and keeps its line break'
);
console.log(
  'C ok: discount order 40.00 - 10.00 + 1.65 + 10.00 = 41.65; customer note escaped'
);

// An order whose saved totals do not match re-pricing (an old order): no breakdown, refund unchanged.
const O = { ...B, summary: { ...B.summary, salesTax: 300, total: 6300 } };
s = computeRefund(
  { order: O, benefit: null, shipping },
  { ...items1('b1'), shipping: 'keep' }
);
assert.strictEqual(s.breakdown, null);
// Amount mode never has one.
assert.strictEqual(
  computeRefund(ctxA, { mode: 'amount', amount: 500 }).breakdown,
  null
);

// Item amounts: each row carries quantity × price and what it comes to,
// and the rows add up to the "Items" line. Two of three returned.
const D = {
  orderId: 'D',
  items: [
    { ...item('d1', 2500, 3, 'Shipped') },
    item('d2', 1500, 1, 'Shipped'),
  ],
  shippingMethod: 'Direct',
  summary: {
    subtotal: 9000,
    salesTax: 495,
    shipping: 0,
    total: 9495,
    adjustments: [],
  },
  refund: { status: 'None', amount: 0 },
  customer: {},
};
s = computeRefund(
  { order: D, benefit: null, shipping },
  {
    mode: 'items',
    returnedItems: [
      { id: 'd1', quantity: 2 },
      { id: 'd2', quantity: 1 },
    ],
    shipping: 'keep',
  }
);
let content = refundEmailContent(D, s);
assert.ok(s.breakdown, "an order priced by today's rules has a breakdown");
assert.deepStrictEqual(
  content.items.map(i => i.price),
  [2500, 1500]
);
assert.strictEqual(
  content.items.reduce((t, i) => t + i.price * i.quantity, 0),
  content.breakdown.items
);
mail = refundEmail({ orderId: 'D', storeName: 'Test', ...content });
assert.ok(
  mail.text.includes('2 × $25.00 = $50.00') &&
    mail.text.includes('1 × $15.00 = $15.00') &&
    mail.text.includes('- Items: $65.00')
);
assert.ok(
  mail.html.includes('$50.00<br />') &&
    mail.html.includes('2 × $25.00') &&
    !mail.html.includes('Qty 2')
);
// No breakdown, no prices: the rows fall back to the quantity alone.
content = refundEmailContent(
  A,
  applyChoices(computeRefund(ctxA, { ...items1('a1'), shipping: 'reprice' }), {
    restoreCredit: false,
    restock: [],
  })
);
assert.ok(content.items.every(i => !('price' in i)));
mail = refundEmail({ orderId: 'A', storeName: 'Test', ...content });
assert.ok(
  mail.text.includes(', qty 1') &&
    mail.html.includes('Qty 1') &&
    !mail.text.includes('×')
);
// An older record: a breakdown but items without prices still reads as before.
mail = refundEmail({
  orderId: 'D',
  storeName: 'Test',
  ...refundEmailContent(D, s),
  items: [{ name: 'Tee', detail: 'White · L', quantity: 2 }],
});
assert.ok(mail.html.includes('Qty 2') && mail.text.includes(', qty 2'));
console.log(
  'D ok: item rows show quantity × price and the amount, add up to Items, and fall back to the quantity without a breakdown'
);

// matchesCharge: orders priced by today's rules say so; one taxed after its
// credit (an earlier rule) does not, and reports what today's rules make of it.
assert.strictEqual(
  computeRefund(ctxA, { ...items1('a1'), shipping: 'reprice' }).matchesCharge,
  true
);
assert.strictEqual(
  computeRefund(
    { order: D, benefit: null, shipping },
    {
      mode: 'items',
      returnedItems: [{ id: 'd1', quantity: 1 }],
      shipping: 'keep',
    }
  ).matchesCharge,
  true
);
const OLD = {
  orderId: 'OLD',
  items: [item('o1', 2000, 2, 'Unfulfilled')],
  shippingMethod: 'Store Pickup',
  // taxed on 40.00 - 10.00 credit = 30.00 -> 1.65; today's rules tax the full 40.00 -> 2.20
  summary: {
    subtotal: 4000,
    salesTax: 165,
    shipping: 0,
    total: 3165,
    adjustments: [{ kind: 'credit', label: 'Staff Credit', amount: -1000 }],
  },
  benefit: {
    benefitId: 'b',
    type: 'credit',
    email: 'm@example.com',
    used: 1000,
    remainingAfter: 0,
  },
  refund: { status: 'None', amount: 0 },
  customer: {},
};
s = computeRefund(
  { order: OLD, benefit: null, shipping },
  {
    mode: 'items',
    returnedItems: [{ id: 'o1', quantity: 1 }],
    shipping: 'reprice',
  }
);
assert.deepStrictEqual(
  [s.matchesCharge, s.pricedAsPlaced, s.full, s.breakdown],
  [false, 3220, false, null]
);
s = computeRefund(
  { order: OLD, benefit: null, shipping },
  {
    mode: 'items',
    returnedItems: [{ id: 'o1', quantity: 2 }],
    shipping: 'reprice',
  }
);
assert.deepStrictEqual([s.full, s.card, s.creditRestored], [true, 3165, 1000]);
console.log(
  "E ok: matchesCharge true for orders priced by today's rules, false with today's total for one taxed after its credit; its full return still gives back exactly what was paid"
);
// F: a member's credit that does not cover the order, so the card pays the
// rest. $65 hoodie + 2 x $25 tees = 115.00, tax 6.33, $75.00 credit, card 46.33.
const F = {
  orderId: 'F',
  items: [
    item('f1', 6500, 1, 'Unfulfilled'),
    item('f2', 2500, 2, 'Unfulfilled'),
  ],
  shippingMethod: 'Store Pickup',
  summary: {
    subtotal: 11500,
    salesTax: 633,
    shipping: 0,
    total: 4633,
    adjustments: [{ kind: 'credit', label: 'Staff Credit', amount: -7500 }],
  },
  benefit: {
    benefitId: 'b',
    type: 'credit',
    email: 'm@example.com',
    used: 7500,
    remainingAfter: 0,
  },
  refund: { status: 'None', amount: 0 },
  customer: {},
};
// One tee back: the credit still covers what is kept, so all of it goes to the card.
s = computeRefund(
  { order: F, benefit: null, shipping },
  {
    mode: 'items',
    returnedItems: [{ id: 'f2', quantity: 1 }],
    shipping: 'reprice',
  }
);
assert.deepStrictEqual(
  [s.matchesCharge, s.card, s.creditRestored, s.full],
  [true, 2638, 0, false]
);
assert.deepStrictEqual(s.breakdown, {
  items: 2500,
  benefit: 0,
  salesTax: 138,
  shipping: 0,
  shippingKept: 0,
  total: 2638,
});
sums(s.breakdown);
let contentF = refundEmailContent(F, s);
mail = refundEmail({ orderId: 'F', storeName: 'Test', ...contentF });
assert.ok(
  mail.text.includes('1 × $25.00 = $25.00') &&
    mail.text.includes('- Refund total: $26.38') &&
    mail.text.includes('Refund to your card: $26.38') &&
    !mail.text.includes('Restored to your')
);
// Then the hoodie too: what is kept (one tee, 26.38) is now under the credit,
// so the rest of the card comes back and the unused credit is restored.
const F2 = {
  ...F,
  refund: {
    status: 'Partial',
    amount: 2638,
    card: 2638,
    creditRestored: 0,
    returnedItems: [{ id: 'f2', quantity: 1 }],
    shipping: 'reprice',
  },
};
s = computeRefund(
  { order: F2, benefit: null, shipping },
  {
    mode: 'items',
    returnedItems: [{ id: 'f1', quantity: 1 }],
    shipping: 'reprice',
  }
);
assert.deepStrictEqual(
  [s.card, s.creditRestored, s.cumulativeCard, s.cumulativeRestored, s.full],
  [1995, 4862, 4633, 4862, false]
);
assert.deepStrictEqual(s.breakdown, {
  items: 6500,
  benefit: 0,
  salesTax: 357,
  shipping: 0,
  shippingKept: 0,
  total: 6857,
});
sums(s.breakdown);
contentF = refundEmailContent(F2, s);
mail = refundEmail({ orderId: 'F', storeName: 'Test', ...contentF });
assert.ok(
  mail.text.includes('Refund to your card: $19.95') &&
    mail.text.includes('Restored to your Staff Credit: $48.62') &&
    mail.text.includes('1 × $65.00 = $65.00') &&
    mail.text.includes('- Refund total: $68.57')
);
assert.ok(
  mail.text.includes('- To your card: $19.95') &&
    mail.text.includes('- To your Staff Credit: $48.62'),
  'a split total says where each part went'
);
// Subjects: the amount leads, and a later refund carries its number.
const subj = n =>
  refundEmail({
    orderId: 'F',
    storeName: 'Test',
    card: 1995,
    creditRestored: 4862,
    benefitType: 'credit',
    benefitLabel: 'Staff Credit',
    items: [],
    number: n,
  }).subject;
assert.strictEqual(subj(1), 'Your $19.95 refund for Test store order #F');
assert.strictEqual(
  subj(2),
  'Your $19.95 refund for Test store order #F (refund 2)'
);
assert.strictEqual(
  refundEmail({
    orderId: 'F',
    storeName: 'Test',
    card: 0,
    creditRestored: 500,
    benefitType: 'credit',
    benefitLabel: 'Staff Credit',
    items: [],
    number: 3,
  }).subject,
  '$5.00 restored to your Staff Credit for order #F (refund 3)'
);
// Personalization rides with the item into the saved record and the email.
{
  const {
    personalizationLines,
    nextRefundNumber,
    refundNumberOf,
  } = require(build + '/utils/refundEmail.js');
  const P = {
    orderId: 'P',
    items: [
      {
        ...item('p1', 6500, 1, 'Unfulfilled'),
        personalizationAddons: [
          {
            id: 'x',
            itemId: 'y',
            addon: 'Name',
            value: 'Smith',
            location: 'Back',
            lines: 1,
            price: 500,
            subItems: [
              {
                id: 'z',
                itemId: 'y',
                addon: 'Number',
                value: '12',
                location: 'Back',
                lines: 1,
                price: 0,
                subItems: [],
              },
            ],
          },
        ],
      },
    ],
    shippingMethod: 'Store Pickup',
    summary: {
      subtotal: 6500,
      salesTax: 358,
      shipping: 0,
      total: 6858,
      adjustments: [],
    },
    refund: { status: 'None', amount: 0 },
    customer: {},
  };
  assert.deepStrictEqual(personalizationLines(P.items[0]), [
    'Name: Smith (back)',
    'Number: 12 (back)',
  ]);
  const sp = computeRefund(
    { order: P, benefit: null, shipping },
    { ...items1('p1'), shipping: 'reprice' }
  );
  const content = refundEmailContent(P, sp);
  assert.deepStrictEqual(content.items[0].personalization, [
    'Name: Smith (back)',
    'Number: 12 (back)',
  ]);
  const pm = refundEmail({ orderId: 'P', storeName: 'Test', ...content });
  assert.ok(
    pm.html.includes('Name: Smith (back)') &&
      pm.text.includes('Name: Smith (back), Number: 12 (back)')
  );
  assert.strictEqual(nextRefundNumber(P), 1);
  assert.strictEqual(
    nextRefundNumber({
      ...P,
      refund: {
        status: 'Partial',
        amount: 100,
        card: 100,
        emails: [{ id: 'e1', card: 100, creditRestored: 0 }],
      },
    }),
    2
  );
  assert.strictEqual(
    nextRefundNumber({
      ...P,
      refund: { status: 'Partial', amount: 100, card: 100 },
    }),
    2
  );
  assert.strictEqual(content.items[0].personalization.length, 2);
  // A refund from before email records were kept came first, so the
  // recorded ones are numbered after it, on the first send and on a resend.
  const tracked = {
    ...P,
    refund: {
      status: 'Partial',
      amount: 100,
      card: 100,
      emails: [{ id: 'e1', card: 100, creditRestored: 0 }],
    },
  };
  const withEarlier = {
    ...P,
    refund: {
      status: 'Partial',
      amount: 300,
      card: 300,
      emails: [{ id: 'e1', card: 100, creditRestored: 0 }],
    },
  };
  assert.deepStrictEqual(
    [refundNumberOf(tracked, 'e1'), nextRefundNumber(tracked)],
    [1, 2]
  );
  assert.deepStrictEqual(
    [refundNumberOf(withEarlier, 'e1'), nextRefundNumber(withEarlier)],
    [2, 3]
  );
}
console.log(
  'G ok: split total lists card and credit; subjects carry the amount and "(refund N)"; personalization is saved and shown'
);
// Both at once, and then everything: the same money either way.
s = computeRefund(
  { order: F, benefit: null, shipping },
  {
    mode: 'items',
    returnedItems: [
      { id: 'f1', quantity: 1 },
      { id: 'f2', quantity: 1 },
    ],
    shipping: 'reprice',
  }
);
assert.deepStrictEqual([s.card, s.creditRestored], [4633, 4862]);
s = computeRefund(
  { order: F, benefit: null, shipping },
  {
    mode: 'items',
    returnedItems: [
      { id: 'f1', quantity: 1 },
      { id: 'f2', quantity: 2 },
    ],
    shipping: 'reprice',
  }
);
assert.deepStrictEqual([s.card, s.creditRestored, s.full], [4633, 7500, true]);
console.log(
  'F ok: credit plus card. one tee = 26.38 to the card; then the hoodie = 19.95 to the card + 48.62 credit restored; in one go or two, and in full, the totals agree; the email shows quantity × price on each'
);

// H: a later refund cancels only what it brings back. Three unshipped items;
// h1 was refunded earlier and left queued. Refunding h2 now cancels h2 only.
{
  const {
    itemsToCancel,
    itemsToCancelNow,
    refundedStillQueued,
  } = require(build + '/utils/refund.js');
  const H = {
    orderId: 'H',
    items: [
      item('h1', 2000, 1, 'Unfulfilled'),
      item('h2', 2000, 2, 'Unfulfilled'),
      item('h3', 2000, 1, 'Shipped'),
    ],
    shippingMethod: 'Direct',
    summary: { subtotal: 8000, salesTax: 440, shipping: 0, total: 8440 },
    refund: {
      status: 'Partial',
      amount: 2110,
      card: 2110,
      returnedItems: [
        { id: 'h1', quantity: 1 },
        { id: 'h2', quantity: 1 },
      ],
      shipping: 'keep',
    },
    customer: {},
  };
  const ids = list => list.map(i => i.id);
  assert.deepStrictEqual(ids(refundedStillQueued(H)), ['h1']);
  let h = computeRefund(
    { order: H, benefit: null, shipping },
    {
      mode: 'items',
      returnedItems: [{ id: 'h2', quantity: 1 }],
      shipping: 'keep',
    }
  );
  // h2 was half back before; this refund finishes it, so it is canceled. h1 is left alone.
  assert.deepStrictEqual(ids(itemsToCancelNow(H, h.cumulativeReturned)), [
    'h2',
  ]);
  assert.deepStrictEqual(ids(itemsToCancel(H, h.cumulativeReturned)), [
    'h1',
    'h2',
  ]);
  // A shipped item coming back cancels nothing.
  h = computeRefund(
    { order: H, benefit: null, shipping },
    {
      mode: 'items',
      returnedItems: [{ id: 'h3', quantity: 1 }],
      shipping: 'keep',
    }
  );
  assert.deepStrictEqual(ids(itemsToCancelNow(H, h.cumulativeReturned)), []);
  console.log(
    'H ok: a later refund cancels only the lines it finishes bringing back; "Cancel order" still takes the earlier one too'
  );
}

// I: a refund never lowers what is already recorded. $40 + $20, tax 3.30,
// 63.30 charged; $30.00 was refunded by amount. Returning the $20 item
// re-prices to 21.10 back in all, which the $30.00 already covers.
{
  const I = {
    orderId: 'I',
    items: [
      item('i1', 4000, 1, 'Unfulfilled'),
      item('i2', 2000, 1, 'Unfulfilled'),
    ],
    shippingMethod: 'Store Pickup',
    summary: {
      subtotal: 6000,
      salesTax: 330,
      shipping: 0,
      total: 6330,
      adjustments: [],
    },
    refund: { status: 'Partial', amount: 3000, card: 3000 },
    customer: {},
  };
  let i = computeRefund(
    { order: I, benefit: null, shipping },
    { ...items1('i2'), shipping: 'keep' }
  );
  assert.deepStrictEqual(
    [i.card, i.cumulativeCard, i.breakdown],
    [0, 3000, null]
  );
  // Everything back: the rest of the charge, and no more than was paid.
  i = computeRefund(
    { order: I, benefit: null, shipping },
    {
      mode: 'items',
      returnedItems: [
        { id: 'i1', quantity: 1 },
        { id: 'i2', quantity: 1 },
      ],
      shipping: 'keep',
    }
  );
  assert.deepStrictEqual(
    [i.card, i.cumulativeCard, i.full],
    [3330, 6330, true]
  );
  console.log(
    'I ok: an item refund after a larger refund by amount gives nothing more and leaves the recorded 30.00 as it is'
  );
}

// J: what the customer is told. A restored free item or discount is not
// money, so it is never listed as a part of the refund total; and a line
// refunded but left on the order is not called canceled.
{
  const { refundStatus } = require(build + '/utils/refund.js');
  // The discount order C, fully returned: the card gets it all.
  let j = computeRefund(
    { order: C, benefit: null, shipping },
    { ...items1('c1'), shipping: 'reprice' }
  );
  let m = refundEmail({
    orderId: 'C',
    storeName: 'Test',
    ...refundEmailContent(C, j),
  });
  assert.ok(m.text.includes('- Refund total: $41.65'));
  assert.ok(
    !m.text.includes('- To your card') && !m.text.includes('- To your Promo'),
    'a discount is not a part of the total'
  );
  // A credit still is (order F2: 19.95 to the card and 48.62 of credit).
  j = computeRefund(
    { order: F2, benefit: null, shipping },
    {
      mode: 'items',
      returnedItems: [{ id: 'f1', quantity: 1 }],
      shipping: 'reprice',
    }
  );
  m = refundEmail({
    orderId: 'F',
    storeName: 'Test',
    ...refundEmailContent(F2, j),
  });
  assert.ok(
    m.text.includes('- To your card: $19.95') &&
      m.text.includes('- To your Staff Credit: $48.62')
  );

  // Order A's one unshipped item, refunded: canceled by default, "refunded"
  // when it is left in the queue, and the email says which.
  j = computeRefund(ctxA, { ...items1('a1'), shipping: 'reprice' });
  assert.deepStrictEqual(
    refundEmailContent(A, j).items.map(i => i.kind),
    ['canceled']
  );
  const kept = refundEmailContent(A, j, '', ['a1']);
  assert.deepStrictEqual(
    kept.items.map(i => i.kind),
    ['refunded']
  );
  m = refundEmail({ orderId: 'A', storeName: 'Test', ...kept });
  assert.ok(
    m.text.includes('Item refunded') && !m.text.includes('Item canceled')
  );
  // A shipped item is returned whatever is passed.
  j = computeRefund(ctxB, { ...items1('b1'), shipping: 'keep' });
  assert.deepStrictEqual(
    refundEmailContent(B, j, '', ['b1']).items.map(i => i.kind),
    ['returned']
  );

  // Fully or partly refunded goes by the card. Everything back with the
  // 10.00 shipping kept (the credit pays 1.70 of it, the card 8.30) is
  // partial; refunding that shipping by amount afterwards makes it full.
  j = computeRefund(ctxA, { ...items1('a1'), shipping: 'keep' });
  assert.deepStrictEqual(
    [j.full, j.cumulativeCard, refundStatus(j)],
    [true, 2110, 'Partial']
  );
  const A2 = {
    ...A,
    refund: {
      status: 'Partial',
      amount: 2110,
      card: 2110,
      creditRestored: 0,
      returnedItems: [{ id: 'a1', quantity: 1 }],
      shipping: 'keep',
    },
  };
  j = computeRefund(
    { order: A2, benefit: null, shipping },
    { mode: 'amount', amount: 1000 }
  );
  assert.deepStrictEqual(
    [j.card, j.creditRestored, j.cumulativeCard, refundStatus(j)],
    [830, 170, 2940, 'Full']
  );
  assert.strictEqual(
    refundStatus(computeRefund(ctxA, { ...items1('a1'), shipping: 'reprice' })),
    'Full'
  );
  // An order the card paid nothing toward goes by its items.
  const Z = {
    orderId: 'Z',
    items: [item('z1', 2000, 2, 'Unfulfilled')],
    shippingMethod: 'Store Pickup',
    summary: {
      subtotal: 4000,
      salesTax: 220,
      shipping: 0,
      total: 0,
      adjustments: [{ kind: 'credit', label: 'Staff Credit', amount: -4220 }],
    },
    benefit: {
      benefitId: 'b',
      type: 'credit',
      email: 'm@example.com',
      used: 4220,
      remainingAfter: 0,
    },
    refund: { status: 'None', amount: 0 },
    customer: {},
  };
  assert.strictEqual(
    refundStatus(
      computeRefund(
        { order: Z, benefit: null, shipping },
        {
          mode: 'items',
          returnedItems: [{ id: 'z1', quantity: 1 }],
          shipping: 'reprice',
        }
      )
    ),
    'Partial'
  );
  assert.strictEqual(
    refundStatus(
      computeRefund(
        { order: Z, benefit: null, shipping },
        {
          mode: 'items',
          returnedItems: [{ id: 'z1', quantity: 2 }],
          shipping: 'reprice',
        }
      )
    ),
    'Full'
  );
  console.log(
    'J ok: only a credit is listed as part of the total; a refunded line left queued is not called canceled; fully refunded goes by the card'
  );
}

// K. What the modal says once a refund or a cancel is recorded.
{
  const { refundResult } = require(build + '/utils/refundResult.js');
  const context = {
    order: {
      benefit: { type: 'credit' },
      customer: { email: 'customer@example.com' },
    },
    memberName: 'Pat Jones',
  };
  const base = {
    split: null,
    emailed: false,
    emailSkipped: false,
    redirectedTo: null,
    creditNotConfirmed: 0,
    restocked: 0,
    notRestocked: 0,
    canceled: 0,
    orderCanceled: false,
    toCancel: 0,
    askedToCancel: false,
    inventoryInPlay: false,
    earlierCardDue: 0,
    earlierCard: 0,
    earlierRestored: 0,
    earlierRefunds: 0,
  };
  const split = (card, creditRestored) => ({
    card,
    creditRestored,
    benefitType: 'credit',
    benefitLabel: 'Staff Credit',
  });
  const tones = result =>
    Object.fromEntries(result.rows.map(row => [row.key, row.tone]));
  const row = (result, key) => result.rows.find(r => r.key === key);

  // A refund to the card and the credit that also cancels the order.
  const full = refundResult(
    {
      ...base,
      split: split(940, 500),
      emailed: true,
      restocked: 1,
      canceled: 2,
      orderCanceled: true,
      askedToCancel: true,
      inventoryInPlay: true,
    },
    context
  );
  assert.strictEqual(full.title, 'Order canceled and refund recorded');
  assert.strictEqual(full.summary, 'One thing is left for you to do.');
  assert.strictEqual(full.cardDue, 940);
  assert.strictEqual(full.restSummary, 'Everything else is done.');
  assert.deepStrictEqual(tones(full), {
    card: 'due',
    benefit: 'done',
    order: 'done',
    inventory: 'done',
    customer: 'done',
  });
  assert.strictEqual(row(full, 'card').value, '$9.40');
  assert.strictEqual(row(full, 'benefit').value, '$5.00 restored');
  assert.strictEqual(
    row(full, 'benefit').detail,
    "Back on Pat Jones' Staff Credit."
  );
  assert.strictEqual(row(full, 'order').value, 'Canceled');
  assert.strictEqual(
    row(full, 'card').detail,
    'Not refunded yet. Make the refund in Stripe, then mark it here.'
  );
  assert.deepStrictEqual(full.standing, {
    refundedToCard: 940,
    restored: 500,
    refunds: 1,
  });
  assert.ok(!/earlier refund/.test(row(full, 'card').detail));

  // Once it is marked refunded in Stripe on the result itself, nothing is
  // left to do and the buttons for it go.
  const fullInput = {
    ...base,
    split: split(940, 500),
    emailed: true,
    restocked: 1,
    canceled: 2,
    orderCanceled: true,
    askedToCancel: true,
    inventoryInPlay: true,
  };
  const marked = refundResult(fullInput, { ...context, stripeMarked: true });
  assert.strictEqual(marked.summary, 'Nothing is left for you to do.');
  assert.strictEqual(marked.cardDue, 0);
  assert.strictEqual(marked.restSummary, null);
  assert.strictEqual(row(marked, 'card').tone, 'done');
  assert.strictEqual(row(marked, 'card').value, '$9.40 refunded');
  assert.strictEqual(row(marked, 'card').detail, 'Marked refunded in Stripe.');

  // Marking covers the whole order, so an earlier refund still due is said
  // before the click and after it.
  const withEarlier = { ...fullInput, earlierCardDue: 100 };
  assert.ok(
    /Marking also covers \$1\.00 still due from an earlier refund, \$10\.40 in all\./.test(
      row(refundResult(withEarlier, context), 'card').detail
    )
  );
  assert.strictEqual(
    row(refundResult(withEarlier, { ...context, stripeMarked: true }), 'card')
      .detail,
    'Marked refunded in Stripe, along with $1.00 from an earlier refund.'
  );

  // The order's standing adds this refund to the ones before it; a cancel
  // that moves no money is not another refund.
  const before = { earlierCard: 1698, earlierRestored: 250, earlierRefunds: 2 };
  assert.deepStrictEqual(
    refundResult({ ...fullInput, ...before }, context).standing,
    { refundedToCard: 2638, restored: 750, refunds: 3 }
  );
  assert.deepStrictEqual(
    refundResult({ ...base, ...before, canceled: 1 }, context).standing,
    { refundedToCard: 1698, restored: 250, refunds: 2 }
  );

  // A refund with nothing for the card has nothing to mark.
  const creditOnly = refundResult(
    { ...base, split: split(0, 500), emailed: true, earlierCardDue: 100 },
    { ...context, stripeMarked: true }
  );
  assert.strictEqual(row(creditOnly, 'card').value, 'Nothing to refund');
  assert.strictEqual(creditOnly.cardDue, 0);

  // "Cancel order" on items refunded earlier: no refund is worked out.
  const cancelOnly = refundResult(
    {
      ...base,
      canceled: 1,
      orderCanceled: true,
      askedToCancel: true,
      inventoryInPlay: true,
    },
    context
  );
  assert.strictEqual(cancelOnly.title, 'Order canceled');
  assert.strictEqual(cancelOnly.summary, 'Nothing is left for you to do.');
  assert.strictEqual(cancelOnly.cardDue, 0);
  assert.deepStrictEqual(tones(cancelOnly), {
    card: 'none',
    order: 'done',
    inventory: 'none',
    customer: 'none',
  });
  assert.strictEqual(row(cancelOnly, 'card').value, 'Nothing more');
  assert.ok(/No money moved/.test(row(cancelOnly, 'customer').detail));

  // Some items canceled, the order not.
  assert.strictEqual(
    refundResult({ ...base, canceled: 2, askedToCancel: true }, context).title,
    '2 items canceled'
  );

  // A line left queued on purpose is said, but is not a thing to do.
  const kept = refundResult(
    {
      ...base,
      split: split(0, 500),
      emailSkipped: true,
      toCancel: 1,
      inventoryInPlay: true,
    },
    context
  );
  assert.strictEqual(kept.title, 'Refund recorded');
  assert.strictEqual(kept.attention, 0);
  assert.strictEqual(row(kept, 'order').value, '1 item left in the queue');
  assert.strictEqual(row(kept, 'customer').value, 'Not emailed');

  // Everything that can go wrong after the refund is saved counts.
  const broken = refundResult(
    {
      ...base,
      split: split(940, 0),
      creditNotConfirmed: 1230,
      notRestocked: 1,
      toCancel: 1,
      askedToCancel: true,
      inventoryInPlay: true,
    },
    context
  );
  assert.strictEqual(broken.summary, 'Five things are left for you to do.');
  assert.strictEqual(broken.restSummary, null);
  assert.deepStrictEqual(tones(broken), {
    card: 'due',
    benefit: 'failed',
    order: 'failed',
    inventory: 'failed',
    customer: 'failed',
  });

  // An order without a benefit has no row for one; a refund by amount has
  // none for the order or inventory.
  const plain = refundResult(
    { ...base, split: split(100, 0), emailed: true },
    { ...context, order: { ...context.order, benefit: undefined } }
  );
  assert.deepStrictEqual(
    plain.rows.map(r => r.key),
    ['card', 'customer']
  );
  console.log(
    'K ok: the result screen names what happened, what is left to do and what failed'
  );
}
console.log('ALL PASSED');
