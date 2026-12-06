// The credit side of a refund, computed the same way in the browser (for
// the preview) and in the API route (before anything is written), so a
// stale tab cannot record a split the server did not agree with.
//
// Macaport refunds the card in Stripe by hand; nothing here calls Stripe.
// What this decides is how much of a return comes back off the card and how
// much goes back onto the member's allowance, by re-pricing what the
// customer kept with the balance they had before the order. Repeat refunds
// on one order work by accumulating the returned items and reporting the
// difference from what was recorded last time.

import {
  BenefitForPricing,
  PriceLine,
  priceOrder,
} from '../core/pricing/priceOrder';
import { BenefitType, MemberBenefit } from '../core/memberBenefits/types';
import {
  Order,
  OrderItem,
  RefundBreakdown,
  ReturnedItem,
  ShippingData,
} from '../interfaces';
import {
  itemPersonalizationTotal,
  orderAdjustments,
  SALES_TAX_RATE,
} from './memberBenefit';

// Whether a returned garment may go back into inventory. Inventory counts
// blank garments, shared by every store that sells that product, so one
// that has had a store's artwork printed on it has no place there.
//   default: not made yet (unfulfilled, backordered). The blank never left
//     the shelf, so it goes back unless the admin says otherwise.
//   never: fulfilled or shipped, or canceled after it had been. Printed.
//   ask: canceled before it was made. It may already have gone back when it
//     was canceled, so it stays out unless the admin says so.
// This rests on two things about how Macaport works: an item marked
// Fulfilled has been printed, and nothing is sold unprinted. The artwork id
// cannot stand in for "printed": order items rarely carry one.
export type RestockRule = 'default' | 'ask' | 'never';

export function restockRule(item: Pick<OrderItem, 'status'>): RestockRule {
  const status = item.status?.current;
  if (status === 'Unfulfilled' || status === 'Backordered') return 'default';
  if (status === 'Fulfilled' || status === 'Shipped') return 'never';
  if (status === 'Canceled') {
    const meta = item.status?.meta;
    const wasMade = Boolean(
      meta?.Fulfilled?.updatedAt || meta?.Shipped?.updatedAt
    );
    return wasMade ? 'never' : 'ask';
  }
  return 'ask';
}

// What a return does to the shipping charge.
//   reprice: work it out again for what is kept. A full return gets the
//     shipping back; a part return that drops under the free-shipping
//     minimum has shipping added to what is kept.
//   keep: leave it as it was charged, whatever comes back. The parcel went
//     out, so the shipping was used.
export type ShippingChoice = 'reprice' | 'keep';

// Once anything has shipped the shipping has been spent, so it stays as
// charged unless the admin says otherwise. Before that it is re-priced.
export function defaultShippingChoice(order: Order): ShippingChoice {
  return order.items.some(item => item.status?.current === 'Shipped')
    ? 'keep'
    : 'reprice';
}

// Not shipped and not canceled: still in the queue to be made and sent.
export const STILL_TO_FULFILL = ['Unfulfilled', 'Backordered', 'Fulfilled'];

// Lines that have come back in full but are still queued to be made and
// sent. A refund does not change an item's status on its own, so these are
// the ones to cancel with it.
export function itemsToCancel(order: Order, returned: ReturnedItem[]) {
  const quantities = new Map(returned.map(r => [r.id, r.quantity]));
  return order.items.filter(item => {
    const quantity = quantities.get(item.id) ?? 0;
    return (
      quantity > 0 &&
      quantity >= item.quantity &&
      STILL_TO_FULFILL.includes(item.status?.current)
    );
  });
}

// Of those, the lines this refund itself finishes bringing back. A line an
// earlier refund paid back in full and left queued was left on purpose, so
// a later refund of something else does not sweep it up.
export function itemsToCancelNow(order: Order, returned: ReturnedItem[]) {
  const before = new Map(
    (order.refund?.returnedItems ?? []).map(r => [r.id, r.quantity])
  );
  return itemsToCancel(order, returned).filter(
    item => (before.get(item.id) ?? 0) < item.quantity
  );
}

// What a refund could still give back: the card up to what it paid, and
// the member's benefit up to what this order used of it.
export function refundLeft(order: Order) {
  return {
    card: Math.max(0, order.summary.total - (order.refund?.card ?? 0)),
    benefit: Math.max(
      0,
      (order.benefit?.used ?? 0) - (order.refund?.creditRestored ?? 0)
    ),
  };
}

// Lines an earlier refund paid back in full and left on the order, still
// queued to be made and sent. There is no money left to return for them,
// but they can still be taken off the order.
export function refundedStillQueued(order: Order) {
  return itemsToCancel(order, order.refund?.returnedItems ?? []);
}

// Lines that have come back in part and are still queued. They cannot be
// canceled, since the rest is still wanted, so whoever fulfils the order
// has to be told to make fewer.
export function itemsPartlyReturned(order: Order, returned: ReturnedItem[]) {
  const quantities = new Map(returned.map(r => [r.id, r.quantity]));
  return order.items.filter(item => {
    const quantity = quantities.get(item.id) ?? 0;
    return (
      quantity > 0 &&
      quantity < item.quantity &&
      STILL_TO_FULFILL.includes(item.status?.current)
    );
  });
}

// The common reasons for a refund, for the order's record. Picking from a
// list keeps them countable later; "Other" is for the rest, with the
// admin's own words beside it.
export const REFUND_REASONS = [
  'Wrong size',
  'Damaged or defective',
  'Wrong item sent',
  'Print or artwork problem',
  'Changed their mind',
  'Ordered by mistake or twice',
  'Out of stock',
  'Arrived late or lost in shipping',
  'Price adjustment or goodwill',
  'Other',
] as const;

export type RefundInput =
  | { mode: 'items'; returnedItems: ReturnedItem[]; shipping?: ShippingChoice }
  | { mode: 'amount'; amount: number };

// What the admin decided on top of the computed split.
export interface RefundChoices {
  // Give the member back the credit the re-pricing frees up. Off when the
  // member has left or the program has ended.
  restoreCredit: boolean;
  // Order item ids whose returned quantity goes back into inventory.
  restock: string[];
}

// The split with the admin's choices applied: declining the credit keeps
// the member's usage as it was, and the record says so.
export function applyChoices(split: RefundSplit, choices: RefundChoices) {
  if (choices.restoreCredit) return split;
  return {
    ...split,
    creditRestored: 0,
    cumulativeRestored: split.cumulativeRestored - split.creditRestored,
  };
}

export interface RefundContext {
  order: Order;
  // The benefit the order drew on, if it still exists. Only a free item
  // needs it (for which products qualify); the rest comes from the order.
  benefit: Pick<MemberBenefit, 'productIds' | 'copy'> | null;
  shipping: Pick<ShippingData, 'price' | 'freeMinimum'>;
}

export interface RefundSplit {
  // This refund, on top of whatever was recorded before.
  card: number;
  creditRestored: number;
  // Everything after this refund, which is what gets recorded.
  cumulativeCard: number;
  cumulativeRestored: number;
  cumulativeReturned: ReturnedItem[];
  // What the customer will have been charged once the card refund is made.
  repricedTotal: number;
  full: boolean;
  // The shipping charge on the order as placed, and after this refund.
  shippingBefore: number;
  shippingAfter: number;
  // What this refund is made of. Null for a refund by amount, and when
  // re-pricing the order as it stood does not reproduce what was charged
  // (an old order, or one with an amount refund on it already), since the
  // lines would not add up.
  breakdown: RefundBreakdown | null;
  // Whether the order as it was placed comes to what was charged when it is
  // priced by today's rules, and what it comes to. When it does not (an
  // order from before a pricing change), a partial return is still worked
  // out by today's rules and may be off by part of the difference.
  matchesCharge: boolean;
  pricedAsPlaced: number;
  // What the card originally paid and what the benefit originally covered.
  cardPaid: number;
  benefitType: BenefitType | null;
  benefitLabel: string;
  originalUsed: number;
}

// Whether the order reads as fully or partly refunded once this refund is
// on it. It goes by the money: an order is fully refunded when the card has
// all of its charge back, however that came about (items, an amount, or
// both), and not while any of it, kept shipping included, is still on the
// card. An order the card paid nothing toward goes by what covered it: all
// of its items back, or all of the credit it used.
export function refundStatus(split: RefundSplit): 'Full' | 'Partial' {
  if (split.cardPaid > 0) {
    return split.cumulativeCard >= split.cardPaid ? 'Full' : 'Partial';
  }
  return split.full ||
    (split.originalUsed > 0 && split.cumulativeRestored >= split.originalUsed)
    ? 'Full'
    : 'Partial';
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

export function benefitLabelFor(ctx: RefundContext) {
  const fromOrder = orderAdjustments(ctx.order).find(a => a.kind !== 'waived');
  return fromOrder?.label || ctx.benefit?.copy.benefitName || 'Member benefit';
}

// The balance the member had walking into this order, in the benefit's
// unit. Re-pricing with it reproduces what the storefront did.
function benefitForPricing(ctx: RefundContext): BenefitForPricing | null {
  const link = ctx.order.benefit;
  if (!link) return null;
  const balance = (link.used ?? 0) + (link.remainingAfter ?? 0);
  const label = benefitLabelFor(ctx);

  switch (link.type) {
    case 'credit':
      return { type: 'credit', label, remaining: balance };
    case 'discount':
      return { type: 'discount', label, amount: balance };
    case 'freeItem':
      return {
        type: 'freeItem',
        label,
        count: balance,
        productIds: ctx.benefit?.productIds ?? null,
      };
    default:
      return null;
  }
}

export function mergeReturnedItems(
  order: Order,
  previous: ReturnedItem[],
  next: ReturnedItem[]
): ReturnedItem[] {
  const totals = new Map<string, number>();
  for (const r of [...previous, ...next]) {
    totals.set(r.id, (totals.get(r.id) ?? 0) + r.quantity);
  }
  return order.items
    .filter(item => (totals.get(item.id) ?? 0) > 0)
    .map(item => ({
      id: item.id,
      quantity: Math.min(item.quantity, totals.get(item.id) ?? 0),
    }));
}

// How much of the allowance the re-priced order draws down. Mirrors the
// storefront's usageFor(): credit is the cents applied, a free item is the
// garments covered, a discount is all-or-nothing.
function usageFrom(
  type: BenefitType,
  balance: number,
  priced: ReturnType<typeof priceOrder>
) {
  switch (type) {
    case 'credit':
      return priced.creditApplied;
    case 'freeItem':
      return priced.adjustments.reduce(
        (sum, a) => sum + (a.kind === 'freeItem' ? a.units ?? 0 : 0),
        0
      );
    case 'discount':
      return priced.adjustments.some(a => a.kind === 'discount') ? balance : 0;
  }
}

export function computeRefund(
  ctx: RefundContext,
  input: RefundInput
): RefundSplit {
  const { order } = ctx;
  const cardPaid = order.summary.total;
  const alreadyCard = order.refund?.card ?? 0;
  const alreadyRestored = order.refund?.creditRestored ?? 0;
  const previousReturned = order.refund?.returnedItems ?? [];
  const benefitType = order.benefit?.type ?? null;
  const originalUsed = order.benefit?.used ?? 0;
  const benefitLabel = benefitLabelFor(ctx);
  const shippingBefore = order.summary.shipping ?? 0;

  if (input.mode === 'amount') {
    const amount = Math.max(0, Math.round(input.amount));
    const card = clamp(amount, 0, Math.max(0, cardPaid - alreadyCard));
    const rest = amount - card;
    // Only a credit can be partly restored in cents; a garment or a
    // one-shot discount cannot be split by an amount.
    const creditRestored =
      benefitType === 'credit'
        ? clamp(rest, 0, Math.max(0, originalUsed - alreadyRestored))
        : 0;
    return {
      card,
      creditRestored,
      cumulativeCard: alreadyCard + card,
      cumulativeRestored: alreadyRestored + creditRestored,
      cumulativeReturned: previousReturned,
      repricedTotal: cardPaid - alreadyCard - card,
      full: false,
      shippingBefore,
      shippingAfter: shippingBefore,
      breakdown: null,
      matchesCharge: true,
      pricedAsPlaced: cardPaid,
      cardPaid,
      benefitType,
      benefitLabel,
      originalUsed,
    };
  }

  const cumulativeReturned = mergeReturnedItems(
    order,
    previousReturned,
    input.returnedItems
  );
  const benefit = benefitForPricing(ctx);
  const balance = order.benefit
    ? (order.benefit.used ?? 0) + (order.benefit.remainingAfter ?? 0)
    : 0;

  // The order priced again with the given items sent back.
  //
  // Shipping left as charged is priced as a flat fee that no order total
  // can waive (or as none, if none was charged). When nothing is kept there
  // is no order left to hang that fee on, so the shipping is priced as an
  // order of its own: a credit can still pay for it, as it could the first
  // time, but a discount or a free item has nothing to apply to.
  const priceKept = (sentBack: ReturnedItem[], choice: ShippingChoice) => {
    const returned = new Map(sentBack.map(r => [r.id, r.quantity]));
    const kept: PriceLine[] = order.items
      .map(item => {
        const addOn = itemPersonalizationTotal(item);
        return {
          id: item.id,
          unitPrice: Math.max(0, item.price - addOn),
          addOnUnitPrice: addOn,
          quantity: item.quantity - (returned.get(item.id) ?? 0),
          productId: item.sku.storeProductId,
        };
      })
      .filter(line => line.quantity > 0);

    const keepShipping = choice === 'keep';
    const shippingOnly =
      keepShipping && kept.length === 0 && shippingBefore > 0;
    const priced = priceOrder({
      lines: shippingOnly
        ? [{ id: 'shipping-only', unitPrice: 0, quantity: 1 }]
        : kept,
      benefit: shippingOnly && benefit?.type !== 'credit' ? null : benefit,
      taxRate: SALES_TAX_RATE,
      shipping: keepShipping
        ? shippingBefore > 0
          ? {
              method: 'Direct',
              price: shippingBefore,
              freeMinimum: Number.MAX_SAFE_INTEGER,
            }
          : { method: 'Store Pickup', price: 0, freeMinimum: 0 }
        : {
            method:
              order.shippingMethod === 'None'
                ? 'Store Pickup'
                : order.shippingMethod,
            price: ctx.shipping.price,
            freeMinimum: ctx.shipping.freeMinimum,
          },
    });
    return { priced, full: kept.length === 0 };
  };

  const { priced, full } = priceKept(
    cumulativeReturned,
    input.shipping === 'keep' ? 'keep' : 'reprice'
  );

  const repricedUsage = benefitType
    ? usageFrom(benefitType, balance, priced)
    : 0;

  // Never less than what is already recorded: an earlier refund by amount
  // can have given back more than these items come to, and that money has
  // gone (or is owed) whatever the re-pricing says.
  const cumulativeCard = Math.max(
    alreadyCard,
    clamp(cardPaid - priced.total, 0, cardPaid)
  );
  const cumulativeRestored = Math.max(
    alreadyRestored,
    clamp(originalUsed - repricedUsage, 0, originalUsed)
  );

  const card = cumulativeCard - alreadyCard;
  const creditRestored = cumulativeRestored - alreadyRestored;

  // What this refund is made of: the order as it stood before it, less the
  // order as it stands after. Before any return the shipping is whatever
  // was charged; after one, it is whatever that return decided.
  const before = priceKept(
    previousReturned,
    previousReturned.length > 0 ? order.refund?.shipping ?? 'reprice' : 'keep'
  ).priced;
  const usageBefore = benefitType ? usageFrom(benefitType, balance, before) : 0;
  const discounts = (p: typeof priced) => p.subtotal - p.merchandiseTotal;
  const lines = {
    items: before.subtotal - priced.subtotal,
    benefit: discounts(priced) - discounts(before),
    salesTax: before.salesTax - priced.salesTax,
    shipping: before.shipping - priced.shipping,
  };
  const total = lines.items + lines.benefit + lines.salesTax + lines.shipping;
  // Only shown when it is exact: the order as it stood has to price to what
  // the card is still carrying and the member still has used, and the lines
  // have to come to what this refund gives back.
  const adds =
    before.total === cardPaid - alreadyCard &&
    usageBefore === originalUsed - alreadyRestored &&
    before.waived === 0 &&
    priced.waived === 0 &&
    total === card + (benefitType === 'credit' ? creditRestored : 0);

  // The order with nothing sent back and its shipping as charged: what
  // today's rules make of it as it was placed.
  const placed = priceKept([], 'keep').priced;
  const matchesCharge =
    placed.total === cardPaid &&
    (benefitType ? usageFrom(benefitType, balance, placed) : 0) ===
      originalUsed;

  return {
    card,
    creditRestored,
    cumulativeCard,
    cumulativeRestored,
    cumulativeReturned,
    repricedTotal: priced.total,
    full,
    shippingBefore,
    shippingAfter: priced.shipping,
    breakdown: adds ? { ...lines, shippingKept: priced.shipping, total } : null,
    matchesCharge,
    pricedAsPlaced: placed.total,
    cardPaid,
    benefitType,
    benefitLabel,
    originalUsed,
  };
}

function money(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}

export function restoredPhrase(type: BenefitType | null, amount: number) {
  if (type === 'freeItem') {
    return `${amount} free ${amount === 1 ? 'item' : 'items'}`;
  }
  return money(amount);
}
