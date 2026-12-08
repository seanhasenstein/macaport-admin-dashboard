// The figures shown at the top of a store page. Pure: everything is worked
// out from the orders the page has already loaded.

import {
  addDays,
  addMonths,
  addWeeks,
  differenceInCalendarDays,
  format,
  startOfDay,
  startOfMonth,
  startOfWeek,
} from 'date-fns';
import { formatInTimeZone, utcToZonedTime } from 'date-fns-tz';
import { Order, OrderItem, Store, StoreProduct } from '../interfaces';
import {
  cardCharged,
  cardRefunded,
  normalizeEmail,
  orderAdjustments,
  splitAdjustments,
} from './memberBenefit';
import { isOrderOutstanding, refundToFinish } from './store';
import { calculateStripeFee } from './index';

// Which orders the sales figures cover: every order, or one calendar year.
export type StatsScope = 'all' | number;

// How the money adds up, in cents. The lines from merchandise to
// notItemized come to `charged`.
export interface StoreMoney {
  // Everything at its listed price.
  merchandise: number;
  // What discounts and free items took off. Zero or negative.
  priceCuts: number;
  // What a member's credit paid for. Zero or negative.
  credits: number;
  // Small balances Macaport forgave. Zero or negative.
  waived: number;
  shipping: number;
  salesTax: number;
  // Whatever an order's own lines do not account for of its charge. The old
  // cancel zeroed an order's totals and kept the charge only as the refund,
  // so those orders have a charge and no lines.
  notItemized: number;
  // What cards were charged.
  charged: number;
  // What has gone, or is owed, back to cards.
  refunded: number;
  // charged - refunded.
  netSales: number;
  stripeFees: number;
  // netSales - stripeFees.
  netAfterFees: number;
}

export interface StoreStats {
  orders: number;
  canceledOrders: number;
  // Net sales per order that was not canceled. Zero when there are none.
  averageOrder: number;
  // Garments still on orders: not canceled and not sent back.
  units: number;
  // Garments canceled or sent back.
  unitsRemoved: number;
  money: StoreMoney;
}

export function statsYears(orders: Order[]): number[] {
  const years = new Set(orders.map(o => new Date(o.createdAt).getFullYear()));
  return Array.from(years).sort((a, b) => b - a);
}

export function ordersInScope(orders: Order[], scope: StatsScope): Order[] {
  if (scope === 'all') return orders;
  return orders.filter(o => new Date(o.createdAt).getFullYear() === scope);
}

// What Stripe kept on an order: the fee the storefront recorded. Only very
// old orders lack one, and for those it is worked out from the charge, the
// same way the orders export does.
function stripeFee(order: Order) {
  return typeof order.summary.stripeFee === 'number'
    ? order.summary.stripeFee
    : calculateStripeFee(cardCharged(order));
}

function sum(amounts: number[]) {
  return amounts.reduce((total, amount) => total + amount, 0);
}

// How many of a line are still on the order, and how many were canceled or
// sent back. A line paid back in full while still waiting stays a unit to
// produce until someone cancels it, so it is not lost from the counts while
// its order is still outstanding. A waiting line paid back in part is being
// made fewer of, so those units do come off.
function lineUnits(item: OrderItem, returned: Map<string, number>) {
  const status = item.status?.current;
  const back = Math.min(item.quantity, returned.get(item.id) ?? 0);
  // Anything not shipped or canceled is still waiting, a line with no
  // status included.
  const waiting = status !== 'Shipped' && status !== 'Canceled';
  const removed =
    status === 'Canceled'
      ? item.quantity
      : waiting && back >= item.quantity
      ? 0
      : back;
  return { kept: item.quantity - removed, removed };
}

function returnedByLine(order: Order) {
  return new Map(
    (order.refund?.returnedItems ?? []).map(r => [r.id, r.quantity])
  );
}

function orderUnits(order: Order) {
  const returned = returnedByLine(order);
  let kept = 0;
  let removed = 0;
  for (const item of order.items) {
    const line = lineUnits(item, returned);
    kept += line.kept;
    removed += line.removed;
  }
  return { kept, removed };
}

// The ways the items panel can count units: everything still on orders, or
// only the units in one state.
export type ItemView =
  | 'all'
  | 'unfulfilled'
  | 'backordered'
  | 'fulfilled'
  | 'shipped'
  | 'personalized';

export const ITEM_VIEWS: { view: ItemView; label: string }[] = [
  { view: 'all', label: 'All sold' },
  { view: 'unfulfilled', label: 'Unfulfilled' },
  { view: 'backordered', label: 'Backordered' },
  { view: 'fulfilled', label: 'Fulfilled' },
  { view: 'shipped', label: 'Shipped' },
  { view: 'personalized', label: 'Personalized' },
];

// Garment counts for one product, one SKU, or the whole store.
export interface ItemCounts {
  // Still on orders: not canceled and not sent back. Unfulfilled,
  // backordered, fulfilled and shipped add up to it.
  units: number;
  unfulfilled: number;
  backordered: number;
  // Made and waiting to ship.
  fulfilled: number;
  shipped: number;
  // Of `units`, how many carry a name, number or other personalization.
  personalized: number;
  // Canceled or sent back. Not part of `units`.
  removed: number;
  // What the kept units were listed at, after any free item, in cents.
  // Before order discounts, credit, tax and shipping.
  sales: number;
}

// One order line of a color and size, for finding the orders behind a count.
export interface SkuLine {
  id: string;
  orderId: string;
  customer: string;
  group: string;
  color: string;
  size: string;
  // Units still on the order. Lines with none are left out.
  quantity: number;
  status: 'unfulfilled' | 'backordered' | 'fulfilled' | 'shipped';
  personalized: boolean;
  // What is printed on it: "LEE · 15". Empty when nothing is.
  print: string;
  placed: string;
}

export interface SkuItemStats extends ItemCounts {
  color: string;
  size: string;
  // The order lines the units are on, oldest order first.
  lines: SkuLine[];
}

// The lines a view counts: all of them, one status, or the personalized.
export function linesInView(lines: SkuLine[], view: ItemView) {
  return view === 'all'
    ? lines
    : view === 'personalized'
    ? lines.filter(line => line.personalized)
    : lines.filter(line => line.status === view);
}

export interface ProductItemStats extends ItemCounts {
  id: string;
  name: string;
  // Empty when the product has none.
  merchandiseCode: string;
  artworkId: string;
  // Every color on an order line, and every size the store offers or an
  // order line has, in the store product's own order.
  colors: { label: string; hex: string }[];
  sizes: string[];
  // The store product's colors with no unit sold in these orders.
  unsoldColors: { label: string; hex: string }[];
  // The store product's sizes with no unit sold in these orders.
  unsoldSizes: string[];
  // One entry per color and size that was ordered.
  skus: SkuItemStats[];
}

function emptyCounts(): ItemCounts {
  return {
    units: 0,
    unfulfilled: 0,
    backordered: 0,
    fulfilled: 0,
    shipped: 0,
    personalized: 0,
    removed: 0,
    sales: 0,
  };
}

// How many units a set of counts has in the given view.
export function unitsInView(counts: ItemCounts, view: ItemView) {
  return view === 'all' ? counts.units : counts[view];
}

// An order canceled before refunds were recorded on their own: its totals
// were set to zero, and what was charged shows only as the refund.
function zeroedByOldCancel(order: Order) {
  return (order.summary.total ?? 0) === 0 && cardRefunded(order) > 0;
}

function inListedOrder(found: string[], listed: string[]) {
  const known = listed.filter(label => found.includes(label));
  const rest = found.filter(label => !listed.includes(label));
  return [...known, ...rest];
}

// The usual run of garment sizes, youth first. Used where no product lists
// its sizes, or where the sizes of several products are put side by side.
const SIZE_LADDER = [
  ['YXS'],
  ['YS'],
  ['YM'],
  ['YL'],
  ['YXL'],
  ['XXS', '2XS'],
  ['XS'],
  ['S', 'SM', 'SMALL'],
  ['M', 'MD', 'MEDIUM'],
  ['L', 'LG', 'LARGE'],
  ['XL'],
  ['2XL', 'XXL'],
  ['3XL', 'XXXL'],
  ['4XL', 'XXXXL'],
  ['5XL'],
  ['6XL'],
];

// Sizes in that run; any other size keeps its place after them.
export function sortSizes(sizes: string[]) {
  const rank = (size: string) => {
    const label = size.trim().toUpperCase();
    const index = SIZE_LADDER.findIndex(names => names.includes(label));
    return index === -1 ? SIZE_LADDER.length : index;
  };
  return sizes
    .map((size, index) => ({ size, index, rank: rank(size) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(entry => entry.size);
}

// Every unit sold, by product and then by color and size. Counts quantities,
// so three of one SKU are three. Most-sold product first.
export function itemStats(
  orders: Order[],
  products: Pick<
    StoreProduct,
    'id' | 'name' | 'colors' | 'sizes' | 'merchandiseCode' | 'artworkId'
  >[] = []
): {
  products: ProductItemStats[];
  totals: ItemCounts;
  // Store products with no order line at all in these orders.
  unsold: { id: string; name: string; merchandiseCode: string }[];
} {
  const totals = emptyCounts();
  const byProduct = new Map<
    string,
    ProductItemStats & {
      bySku: Map<string, SkuItemStats>;
      hexes: Map<string, string>;
    }
  >();

  for (const order of orders) {
    const returned = returnedByLine(order);
    for (const item of order.items) {
      const id = item.sku?.storeProductId ?? item.name;
      let product = byProduct.get(id);
      if (!product) {
        product = {
          ...emptyCounts(),
          id,
          name: item.name || 'Unnamed product',
          merchandiseCode: item.merchandiseCode ?? '',
          artworkId: item.artworkId ?? '',
          colors: [],
          sizes: [],
          unsoldColors: [],
          unsoldSizes: [],
          skus: [],
          bySku: new Map(),
          hexes: new Map(),
        };
        byProduct.set(id, product);
      }

      const color = item.sku?.color?.label || 'No color';
      const size = item.sku?.size?.label || 'No size';
      if (!product.hexes.has(color)) {
        product.hexes.set(color, item.sku?.color?.hex ?? '');
      }
      const skuKey = JSON.stringify([color, size]);
      let sku = product.bySku.get(skuKey);
      if (!sku) {
        sku = { ...emptyCounts(), color, size, lines: [] };
        product.bySku.set(skuKey, sku);
      }

      const { kept, removed } = lineUnits(item, returned);
      const status = item.status?.current;
      const sales =
        item.quantity > 0
          ? Math.round(((item.itemTotal || 0) * kept) / item.quantity)
          : 0;
      const personalized =
        (item.personalizationAddons ?? []).length > 0 ? kept : 0;
      if (kept > 0) {
        sku.lines.push({
          id: `${order.orderId}-${item.id}`,
          orderId: order.orderId,
          customer: [order.customer?.firstName, order.customer?.lastName]
            .filter(Boolean)
            .join(' '),
          group: order.group ?? '',
          color,
          size,
          quantity: kept,
          status:
            status === 'Shipped'
              ? 'shipped'
              : status === 'Fulfilled'
              ? 'fulfilled'
              : status === 'Backordered'
              ? 'backordered'
              : 'unfulfilled',
          personalized: personalized > 0,
          print: (item.personalizationAddons ?? [])
            .flatMap(addon => [addon, ...(addon.subItems ?? [])])
            .map(part => (part.value ?? '').trim())
            .filter(Boolean)
            .join(' · '),
          placed: order.createdAt,
        });
      }

      for (const counts of [sku, product, totals]) {
        counts.units += kept;
        counts.removed += removed;
        counts.sales += sales;
        counts.personalized += personalized;
        if (status === 'Shipped') counts.shipped += kept;
        else if (status === 'Fulfilled') counts.fulfilled += kept;
        else if (status === 'Backordered') counts.backordered += kept;
        else counts.unfulfilled += kept;
      }
    }
  }

  const list = Array.from(byProduct.values()).map(
    ({ bySku, hexes, ...product }) => {
      const listed = products.find(p => p.id === product.id);
      const skus = Array.from(bySku.values());
      for (const sku of skus) {
        sku.lines.sort(
          (a, b) => new Date(a.placed).getTime() - new Date(b.placed).getTime()
        );
      }
      const colors = inListedOrder(
        Array.from(hexes.keys()),
        (listed?.colors ?? []).map(c => c.label)
      );
      const soldSizes = Array.from(new Set(skus.map(sku => sku.size)));
      // Every size the store offers has a place, sold or not, then any
      // size only an order carries.
      const listedSizes = Array.from(
        new Set((listed?.sizes ?? []).map(sz => sz.label))
      );
      const sizes = listedSizes.length
        ? [
            ...listedSizes,
            ...soldSizes.filter(label => !listedSizes.includes(label)),
          ]
        : sortSizes(soldSizes);
      skus.sort(
        (a, b) =>
          colors.indexOf(a.color) - colors.indexOf(b.color) ||
          sizes.indexOf(a.size) - sizes.indexOf(b.size)
      );
      return {
        ...product,
        // The store product's own codes win; an order line's are what it
        // carried when it was placed.
        merchandiseCode: listed?.merchandiseCode || product.merchandiseCode,
        artworkId: listed?.artworkId || product.artworkId,
        colors: colors.map(label => ({ label, hex: hexes.get(label) ?? '' })),
        sizes,
        // A color or size the store lists twice is named once.
        unsoldColors: (listed?.colors ?? [])
          .filter(
            (color, index, all) =>
              all.findIndex(c => c.label === color.label) === index &&
              !skus.some(sku => sku.color === color.label && sku.units > 0)
          )
          .map(color => ({ label: color.label, hex: color.hex ?? '' })),
        unsoldSizes: listedSizes.filter(
          label => !skus.some(sku => sku.size === label && sku.units > 0)
        ),
        skus,
      };
    }
  );
  list.sort(
    (a, b) => b.units - a.units || (a.name ?? '').localeCompare(b.name ?? '')
  );

  const unsold = products
    .filter(p => !byProduct.has(p.id))
    .map(p => ({
      id: p.id,
      name: p.name,
      merchandiseCode: p.merchandiseCode ?? '',
    }));

  return { products: list, totals, unsold };
}

function csvCell(value: string | number) {
  // Text a customer typed that starts like a formula would be run by a
  // spreadsheet; a leading apostrophe makes it plain text there. A plain
  // number is left alone, so a negative amount stays a number.
  const text =
    typeof value === 'string' &&
    /^[=+\-@\t\r]/.test(value) &&
    !/^-?\d+(\.\d+)?$/.test(value)
      ? `'${value}`
      : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

// One row per product, color and size, with a column for each state.
export function itemsCsv(products: ProductItemStats[]) {
  const rows: (string | number)[][] = [
    [
      'Product',
      'Merchandise code',
      'Artwork ID',
      'Color',
      'Size',
      'Sold',
      'Unfulfilled',
      'Backordered',
      'Fulfilled',
      'Shipped',
      'Personalized',
      'Canceled or returned',
    ],
  ];
  for (const product of products) {
    for (const sku of product.skus) {
      rows.push([
        product.name,
        product.merchandiseCode ?? '',
        product.artworkId ?? '',
        sku.color,
        sku.size,
        sku.units,
        sku.unfulfilled,
        sku.backordered,
        sku.fulfilled,
        sku.shipped,
        sku.personalized,
        sku.removed,
      ]);
    }
    // The colors and sizes nobody ordered at all: a row of zeros each, the
    // color rows with no size and the size rows with no color.
    const blank = (color: string, size: string) =>
      rows.push([
        product.name,
        product.merchandiseCode ?? '',
        product.artworkId ?? '',
        color,
        size,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
      ]);
    for (const color of product.unsoldColors ?? []) {
      if (!product.skus.some(sku => sku.color === color.label)) {
        blank(color.label, '');
      }
    }
    for (const size of product.unsoldSizes ?? []) {
      if (!product.skus.some(sku => sku.size === size)) blank('', size);
    }
  }
  return rows.map(row => row.map(csvCell).join(',')).join('\r\n');
}

export interface SalesSplit {
  label: string;
  orders: number;
  units: number;
  // Charged to cards less refunds, as on the Net sales tile.
  netSales: number;
}

// Orders, units and net sales for each value of something on the order (its
// group, its shipping method), biggest first. The net sales add up to the
// store's.
export function salesBy(
  orders: Order[],
  key: (order: Order) => string
): SalesSplit[] {
  const splits = new Map<string, SalesSplit>();
  for (const order of orders) {
    const label = key(order);
    let split = splits.get(label);
    if (!split) {
      split = { label, orders: 0, units: 0, netSales: 0 };
      splits.set(label, split);
    }
    split.orders += 1;
    split.units += orderUnits(order).kept;
    split.netSales += cardCharged(order) - cardRefunded(order);
  }
  return Array.from(splits.values()).sort(
    (a, b) => b.netSales - a.netSales || a.label.localeCompare(b.label)
  );
}

// A few facts about a set of orders, for the money breakdown.
export function orderFacts(orders: Order[]) {
  const times = orders.map(o => new Date(o.createdAt).getTime());
  const ordersByCustomer = new Map<string, number>();
  for (const order of orders) {
    const email = normalizeEmail(order.customer?.email);
    if (email)
      ordersByCustomer.set(email, (ordersByCustomer.get(email) ?? 0) + 1);
  }
  return {
    first: times.length > 0 ? new Date(Math.min(...times)) : null,
    last: times.length > 0 ? new Date(Math.max(...times)) : null,
    refunded: orders.filter(o => cardRefunded(o) > 0).length,
    // Orders a discount, a credit or a free item took something off.
    withBenefit: orders.filter(
      o =>
        !zeroedByOldCancel(o) &&
        orderAdjustments(o).some(a => a.kind !== 'waived')
    ).length,
    customers: ordersByCustomer.size,
    repeatCustomers: Array.from(ordersByCustomer.values()).filter(n => n > 1)
      .length,
  };
}

export function storeStats(orders: Order[]): StoreStats {
  const money: StoreMoney = {
    merchandise: 0,
    priceCuts: 0,
    credits: 0,
    waived: 0,
    shipping: 0,
    salesTax: 0,
    notItemized: 0,
    charged: 0,
    refunded: 0,
    netSales: 0,
    stripeFees: 0,
    netAfterFees: 0,
  };
  let canceledOrders = 0;
  let units = 0;
  let unitsRemoved = 0;

  for (const order of orders) {
    // Orders canceled the old way had their totals set to zero but kept
    // their discounts and credits. With nothing left to take those off, the
    // whole charge is left as not itemized.
    const { priceCuts, payments } = splitAdjustments(
      zeroedByOldCancel(order) ? [] : orderAdjustments(order)
    );
    const merchandise = order.summary.subtotal ?? 0;
    const cuts = sum(priceCuts.map(a => a.amount));
    const credits = sum(
      payments.filter(a => a.kind === 'credit').map(a => a.amount)
    );
    const waived = sum(
      payments.filter(a => a.kind === 'waived').map(a => a.amount)
    );
    const shipping = order.summary.shipping ?? 0;
    const salesTax = order.summary.salesTax ?? 0;
    const charged = cardCharged(order);

    money.merchandise += merchandise;
    money.priceCuts += cuts;
    money.credits += credits;
    money.waived += waived;
    money.shipping += shipping;
    money.salesTax += salesTax;
    money.notItemized +=
      charged - (merchandise + cuts + credits + waived + shipping + salesTax);
    money.charged += charged;
    money.refunded += cardRefunded(order);
    money.stripeFees += stripeFee(order);

    if (order.orderStatus === 'Canceled') canceledOrders += 1;
    const counted = orderUnits(order);
    units += counted.kept;
    unitsRemoved += counted.removed;
  }

  money.netSales = money.charged - money.refunded;
  money.netAfterFees = money.netSales - money.stripeFees;

  const live = orders.length - canceledOrders;
  return {
    orders: orders.length,
    canceledOrders,
    averageOrder: live > 0 ? Math.round(money.netSales / live) : 0,
    units,
    unitsRemoved,
    money,
  };
}

// Orders someone still has to do something about, by the same rule as the
// orders table's "outstanding" view, and what that something is. An order
// can need both, so the two parts can come to more than the count.
export function outstandingWork(orders: Order[], now = new Date()) {
  const outstanding = orders.filter(isOrderOutstanding);
  // Still to be made or shipped.
  const toFulfil = outstanding.filter(
    o => o.orderStatus !== 'Shipped' && o.orderStatus !== 'Canceled'
  );
  return {
    count: outstanding.length,
    toFulfil: toFulfil.length,
    // A refund still to be finished: the card, the email, or a canceled line.
    refunds: outstanding.filter(refundToFinish).length,
    // How long the oldest order still to be fulfilled has waited. Null when
    // there is none.
    oldestDays:
      toFulfil.length > 0
        ? Math.max(
            0,
            differenceInCalendarDays(
              now,
              new Date(
                Math.min(...toFulfil.map(o => new Date(o.createdAt).getTime()))
              )
            )
          )
        : null,
  };
}

export function days(count: number) {
  return `${count.toLocaleString('en-US')} ${count === 1 ? 'day' : 'days'}`;
}

// A store that closed longer ago than this shows the date it closed, with
// the day count as the caption.
const LONG_CLOSED_DAYS = 90;

// A date from the store record, or null when it is missing or unreadable.
export function validDate(value?: string | Date | null) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

// Where the store is in its run: how long until it opens or closes, or how
// long ago it closed. `phrase` is the same thing as a few words in a line.
// `caption` is set when the value is a date and the day count goes under it.
const HOUR = 60 * 60 * 1000;
// From here on the time of day is shown with the date.
const NEAR_HOURS = 7 * 24;
// From here on a close is pressing.
const URGENT_HOURS = 3 * 24;

// How long is left when it is under a day: "5 hours", "40 minutes".
function shortWait(ms: number) {
  const minutes = Math.max(1, Math.floor(ms / 60000));
  if (minutes < 60) return minutes === 1 ? '1 minute' : `${minutes} minutes`;
  const hours = Math.floor(minutes / 60);
  return hours === 1 ? '1 hour' : `${hours} hours`;
}

// A day and time in Macaport's own time zone, named so nobody has to guess:
// "Sat, Dec. 19 at 11:59 PM CST".
export function storeMoment(date: Date) {
  return formatInTimeZone(date, TREND_TIME_ZONE, "EEE, MMM. d 'at' h:mm a zzz");
}

export function storeWindow(
  store: Pick<Store, 'openDate' | 'closeDate'>,
  now = new Date()
): {
  label: string;
  value: string;
  phrase: string;
  caption?: string;
  // When the store opens or closes, to the minute. Only once that is within
  // a week.
  at?: string;
  // The store closes within three days.
  urgent?: boolean;
} {
  const open = validDate(store.openDate);
  const close = validDate(store.closeDate);
  // No usable open date: nothing to count from.
  if (!open) return { label: 'Dates', value: '–', phrase: 'Dates not set' };

  if (now < open) {
    const ms = open.getTime() - now.getTime();
    // Under a day is counted in hours; a calendar day would say "today" for
    // a store opening at midnight and at noon alike.
    const value =
      ms < 24 * HOUR
        ? shortWait(ms)
        : days(differenceInCalendarDays(open, now));
    return {
      label: 'Opens in',
      value,
      phrase: `Opens in ${value}`,
      ...(ms < NEAR_HOURS * HOUR ? { at: storeMoment(open) } : {}),
    };
  }
  if (!close) {
    // A permanently open store has no end to count down to, and how many
    // days it has run is not something anyone acts on.
    const value = format(open, 'MMM. yyyy');
    return { label: 'Open since', value, phrase: `Open since ${value}` };
  }
  if (now < close) {
    const ms = close.getTime() - now.getTime();
    const value =
      ms < 24 * HOUR
        ? shortWait(ms)
        : days(differenceInCalendarDays(close, now));
    return {
      label: 'Closes in',
      value,
      phrase: `Closes in ${value}`,
      ...(ms < NEAR_HOURS * HOUR ? { at: storeMoment(close) } : {}),
      ...(ms < URGENT_HOURS * HOUR ? { urgent: true } : {}),
    };
  }
  const since = differenceInCalendarDays(now, close);
  if (since > LONG_CLOSED_DAYS) {
    const value = format(close, 'MMM. yyyy');
    return {
      label: 'Closed',
      value,
      phrase: `Closed ${value}`,
      caption: `${days(since)} ago`,
    };
  }
  const value = since === 0 ? 'Today' : `${days(since)} ago`;
  return { label: 'Closed', value, phrase: `Closed ${value.toLowerCase()}` };
}

// One personalized order line: what to print, and on what.
export interface PersonalizedLine {
  id: string;
  orderId: string;
  customer: string;
  group: string;
  color: string;
  hex: string;
  size: string;
  // Units still on the order: not canceled and not sent back.
  quantity: number;
  status: Exclude<ItemView, 'all' | 'personalized'>;
  placed: string;
  // Each thing to print, add-ons within an add-on included, in order.
  parts: { label: string; value: string; location: string }[];
}

export interface PersonalizedProduct {
  id: string;
  name: string;
  merchandiseCode: string;
  artworkId: string;
  units: number;
  lines: PersonalizedLine[];
}

const LINE_STATUS_ORDER = [
  'unfulfilled',
  'backordered',
  'fulfilled',
  'shipped',
];

// Every personalized line still on an order, by product. Within a product
// the lines still to be made come first, oldest order first.
export function personalizationStats(
  orders: Order[],
  products: Pick<StoreProduct, 'id' | 'merchandiseCode' | 'artworkId'>[] = []
): {
  products: PersonalizedProduct[];
  // Units in each state; `all` is every personalized unit.
  totals: Record<Exclude<ItemView, 'personalized'>, number>;
} {
  const totals = {
    all: 0,
    unfulfilled: 0,
    backordered: 0,
    fulfilled: 0,
    shipped: 0,
  };
  const byProduct = new Map<string, PersonalizedProduct>();

  for (const order of orders) {
    const returned = returnedByLine(order);
    for (const item of order.items) {
      const addons = item.personalizationAddons ?? [];
      const { kept } = lineUnits(item, returned);
      if (addons.length === 0 || kept === 0) continue;

      const id = item.sku?.storeProductId ?? item.name;
      let product = byProduct.get(id);
      if (!product) {
        const listed = products.find(p => p.id === id);
        product = {
          id,
          name: item.name || 'Unnamed product',
          merchandiseCode:
            listed?.merchandiseCode || item.merchandiseCode || '',
          artworkId: listed?.artworkId || item.artworkId || '',
          units: 0,
          lines: [],
        };
        byProduct.set(id, product);
      }

      const current = item.status?.current;
      const status =
        current === 'Shipped'
          ? 'shipped'
          : current === 'Fulfilled'
          ? 'fulfilled'
          : current === 'Backordered'
          ? 'backordered'
          : 'unfulfilled';

      product.units += kept;
      totals.all += kept;
      totals[status] += kept;
      product.lines.push({
        id: `${order.orderId}-${item.id}`,
        orderId: order.orderId,
        customer: [order.customer?.firstName, order.customer?.lastName]
          .filter(Boolean)
          .join(' '),
        group: order.group ?? '',
        color: item.sku?.color?.label ?? '',
        hex: item.sku?.color?.hex ?? '',
        size: item.sku?.size?.label ?? '',
        quantity: kept,
        status,
        placed: order.createdAt,
        parts: addons.flatMap(addon =>
          [addon, ...(addon.subItems ?? [])].map(part => ({
            label: part.addon ?? '',
            value: part.value ?? '',
            location: part.location ?? '',
          }))
        ),
      });
    }
  }

  const list = Array.from(byProduct.values());
  for (const product of list) {
    product.lines.sort(
      (a, b) =>
        LINE_STATUS_ORDER.indexOf(a.status) -
          LINE_STATUS_ORDER.indexOf(b.status) ||
        new Date(a.placed).getTime() - new Date(b.placed).getTime()
    );
  }
  list.sort(
    (a, b) => b.units - a.units || (a.name ?? '').localeCompare(b.name ?? '')
  );

  return { products: list, totals };
}

// One row per personalized line, with everything to print in one cell.
export function personalizationCsv(products: PersonalizedProduct[]) {
  const rows: (string | number)[][] = [
    [
      'Product',
      'Merchandise code',
      'Artwork ID',
      'Color',
      'Size',
      'Quantity',
      'Status',
      'Personalization',
      'Order',
      'Customer',
      'Group',
    ],
  ];
  for (const product of products) {
    for (const line of product.lines) {
      rows.push([
        product.name,
        product.merchandiseCode,
        product.artworkId,
        line.color,
        line.size,
        line.quantity,
        line.status,
        line.parts
          .map(
            part =>
              `${part.label}: ${part.value}${
                part.location ? ` [${part.location}]` : ''
              }`
          )
          .join('; '),
        line.orderId,
        line.customer,
        line.group,
      ]);
    }
  }
  return rows.map(row => row.map(csvCell).join(',')).join('\r\n');
}

// Orders are placed on the storefront in Central time, so a day, a week and
// a month in a chart are Central ones whoever is looking.
const TREND_TIME_ZONE = 'America/Chicago';

export type TrendBucket = 'day' | 'week' | 'month';

export interface TrendPoint {
  // The first day of the bucket, yyyy-MM-dd.
  start: string;
  // "Nov. 12", "Week of Nov. 9", "Nov. 2026".
  label: string;
  // The same, short enough for an axis: "Nov. 12", "Nov. 9", "Nov. '26".
  tick: string;
  orders: number;
  units: number;
  netSales: number;
  // What Stripe kept on these orders. Net sales less this is what lands.
  stripeFees: number;
}

function bucketStart(date: Date, bucket: TrendBucket) {
  return bucket === 'day'
    ? startOfDay(date)
    : bucket === 'week'
    ? startOfWeek(date)
    : startOfMonth(date);
}

// Orders, items and net sales over time. With no bucket given it picks one
// from how long the orders span: days up to about six weeks, weeks up to
// about seven months, then months. Empty buckets in between are included,
// so a quiet week shows as a gap rather than disappearing. A refund counts
// against the day its order was placed. A range stretches the points to
// cover dates outside the orders, such as the day the store opened: it never
// trims them.
export function salesTrend(
  orders: Order[],
  bucket?: TrendBucket,
  range?: { from?: string | Date | null; to?: string | Date | null }
): { bucket: TrendBucket; points: TrendPoint[] } {
  if (orders.length === 0) return { bucket: bucket ?? 'day', points: [] };

  const placed = orders.map(o =>
    utcToZonedTime(new Date(o.createdAt), TREND_TIME_ZONE)
  );
  const edge = (date?: string | Date | null) =>
    date ? [utcToZonedTime(new Date(date), TREND_TIME_ZONE).getTime()] : [];
  const first = new Date(
    Math.min(...placed.map(d => d.getTime()), ...edge(range?.from))
  );
  const last = new Date(
    Math.max(...placed.map(d => d.getTime()), ...edge(range?.to))
  );
  const span = differenceInCalendarDays(last, first) + 1;
  const size: TrendBucket =
    bucket ?? (span <= 45 ? 'day' : span <= 210 ? 'week' : 'month');

  const points = new Map<string, TrendPoint>();
  const end = bucketStart(last, size);
  for (
    let at = bucketStart(first, size);
    at <= end;
    at =
      size === 'day'
        ? addDays(at, 1)
        : size === 'week'
        ? addWeeks(at, 1)
        : addMonths(at, 1)
  ) {
    const start = format(at, 'yyyy-MM-dd');
    points.set(start, {
      start,
      label:
        size === 'day'
          ? format(at, 'MMM. d, yyyy')
          : size === 'week'
          ? `Week of ${format(at, 'MMM. d, yyyy')}`
          : format(at, 'MMM. yyyy'),
      tick: size === 'month' ? format(at, "MMM. ''yy") : format(at, 'MMM. d'),
      orders: 0,
      units: 0,
      netSales: 0,
      stripeFees: 0,
    });
  }

  orders.forEach((order, index) => {
    const point = points.get(
      format(bucketStart(placed[index], size), 'yyyy-MM-dd')
    );
    if (!point) return;
    point.orders += 1;
    point.units += orderUnits(order).kept;
    point.netSales += cardCharged(order) - cardRefunded(order);
    point.stripeFees += stripeFee(order);
  });

  return { bucket: size, points: Array.from(points.values()) };
}

// The bucket a moment falls in, as the `start` of its point: where to mark
// the day a store opened or closed on a chart.
export function trendBucketStart(date: string | Date, bucket: TrendBucket) {
  return format(
    bucketStart(utcToZonedTime(new Date(date), TREND_TIME_ZONE), bucket),
    'yyyy-MM-dd'
  );
}

// One row per day, week or month, oldest first.
export function trendCsv(points: TrendPoint[], bucket: TrendBucket) {
  const rows: (string | number)[][] = [
    [
      bucket === 'day'
        ? 'Day'
        : bucket === 'week'
        ? 'Week starting'
        : 'Month starting',
      'Orders',
      'Items',
      'Net sales',
      'Stripe fees',
      'Net after Stripe fees',
    ],
    ...points.map(point => [
      point.start,
      point.orders,
      point.units,
      (point.netSales / 100).toFixed(2),
      (point.stripeFees / 100).toFixed(2),
      ((point.netSales - point.stripeFees) / 100).toFixed(2),
    ]),
  ];
  return rows.map(row => row.map(csvCell).join(',')).join('\r\n');
}

function addonPrices(addons: OrderItem['personalizationAddons']): {
  total: number;
  complete: boolean;
} {
  let total = 0;
  let complete = true;
  for (const addon of addons ?? []) {
    if (typeof addon.price === 'number') total += addon.price;
    else complete = false;
    const below = addonPrices(addon.subItems);
    total += below.total;
    complete = complete && below.complete;
  }
  return { total, complete };
}

// What customers paid for personalization, on the units still on orders. It
// is part of the merchandise line, not on top of it. A line written before
// the storefront recorded the per-unit amount is worked out from its add-on
// prices; `approximate` says a line had neither.
export function personalizationSales(orders: Order[]) {
  let sales = 0;
  let units = 0;
  let approximate = false;
  for (const order of orders) {
    const returned = returnedByLine(order);
    for (const item of order.items) {
      if (!item.personalizationAddons?.length) continue;
      const { kept } = lineUnits(item, returned);
      if (kept === 0) continue;
      units += kept;
      if (typeof item.personalizationTotal === 'number') {
        sales += item.personalizationTotal * kept;
      } else {
        const prices = addonPrices(item.personalizationAddons);
        sales += prices.total * kept;
        if (!prices.complete) approximate = true;
      }
    }
  }
  return { sales, units, approximate };
}
