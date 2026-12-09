// The sales figures on the homepage: every store's orders in a period, added
// up. Pure, and built on the same sums as a store page's own figures.

import { formatInTimeZone } from 'date-fns-tz';
import { Order } from '../interfaces';
import {
  itemStats,
  orderFacts,
  salesTrend,
  storeStats,
  StoreStats,
  TrendBucket,
  TrendPoint,
} from './storeStats';
import { RangePreset, StatsRange } from './statsRange';

export interface StoreSales {
  id: string;
  name: string;
  // When it opens and closes, for whether it is open now. No close date is
  // a store that stays open.
  openDate: string | null;
  closeDate: string | null;
  orders: number;
  units: number;
  netSales: number;
  // Net sales less what Stripe kept.
  netAfterFees: number;
}

// One store's product and what it sold in the period.
export interface ProductSales {
  // Unique among the rows.
  id: string;
  name: string;
  storeId: string;
  storeName: string;
  // Garments still on orders: not canceled and not sent back.
  units: number;
  // What those were listed at, after any free item. Before order discounts,
  // credit, tax and shipping.
  sales: number;
}

// However long the period, this many products at most are sent.
const TOP_PRODUCTS = 50;

// One order, for the list of the latest ones.
export interface LatestOrder {
  orderId: string;
  storeId: string;
  storeName: string;
  // When it was placed, as an ISO string.
  placedAt: string;
  // First and last name. Empty when the order has neither.
  customer: string;
  // The order's status as the store page words it: an unfulfilled order
  // whose receipt has been printed is "Printed".
  status: string;
  // What the customer was charged, before any refund.
  total: number;
}

// And this many of the latest orders.
const LATEST_ORDERS = 50;

// A day is charted by the hour; anything longer by day, week or month.
export type HomeTrendBucket = TrendBucket | 'hour';

export interface AllStoresStats {
  preset: RangePreset | 'custom';
  // The first moment of the period and the first after it, as ISO strings.
  // Null for all time.
  from: string | null;
  to: string | null;
  totals: StoreStats;
  // Orders with money sent back to the card.
  refundedOrders: number;
  // The same figures for the period before, cut to the same length. Null
  // for all time.
  previous: {
    // The stretch compared with, as ISO strings: its first moment and the
    // first after it.
    from: string;
    to: string;
    orders: number;
    units: number;
    netSales: number;
    refunded: number;
  } | null;
  trend: {
    bucket: HomeTrendBucket;
    points: TrendPoint[];
    // The last point that has begun. Only a day by the hour has points
    // after it: the hours still to come.
    through: number;
    // The stretch compared with, cut the same way and lined up point for
    // point: its first day against this period's first. Empty when there
    // is nothing to compare with or nothing was ordered in it.
    before: TrendPoint[];
  };
  // Every store with an order in the period, highest net sales first.
  stores: StoreSales[];
  // The products that sold the most garments, most first. Each store's
  // products are its own, so the same design in two stores is two rows.
  products: ProductSales[];
  // How many products sold at all, when that is more than are listed.
  productCount: number;
  // The orders placed last in the period, newest first.
  latest: LatestOrder[];
}

const HOUR = 60 * 60 * 1000;

// One point for each hour of a day, the hours still to come included, so
// the chart always spans the whole day.
function hourlyTrend(orders: Order[], from: Date, to: Date, now: Date) {
  const points: TrendPoint[] = [];
  let through = 0;
  for (let at = from.getTime(); at < to.getTime(); at += HOUR) {
    const mine = orders.filter(order => {
      const placed = new Date(order.createdAt).getTime();
      return placed >= at && placed < at + HOUR;
    });
    const stats = storeStats(mine);
    const hour = (time: number) =>
      formatInTimeZone(new Date(time), 'America/Chicago', 'h a');
    if (at <= now.getTime()) through = points.length;
    points.push({
      start: new Date(at).toISOString(),
      label: `${hour(at)} – ${hour(at + HOUR)}`,
      tick: hour(at),
      orders: stats.orders,
      units: stats.units,
      netSales: stats.money.netSales,
      stripeFees: stats.money.stripeFees,
    });
  }
  return { bucket: 'hour' as const, points, through, before: [] };
}

// `rows` may hold orders from the previous period too: they are told apart
// here by when they were placed.
export function allStoresStats(
  rows: {
    _id: unknown;
    name: string;
    openDate?: string;
    closeDate?: string | null;
    orders: Order[];
  }[],
  preset: RangePreset | 'custom',
  range: StatsRange,
  now = new Date()
): AllStoresStats {
  const placed = (order: Order) => new Date(order.createdAt).getTime();
  const inPeriod = (order: Order) =>
    range.from === null ||
    range.to === null ||
    (placed(order) >= range.from.getTime() &&
      placed(order) < range.to.getTime());
  const before = range.previous;
  const inPrevious = (order: Order) =>
    before !== null &&
    placed(order) >= before.from.getTime() &&
    placed(order) < before.to.getTime();

  const current: Order[] = [];
  const earlier: Order[] = [];
  const stores: StoreSales[] = [];
  const products: ProductSales[] = [];
  const latest: LatestOrder[] = [];
  for (const row of rows) {
    const mine = row.orders.filter(inPeriod);
    earlier.push(...row.orders.filter(inPrevious));
    if (mine.length === 0) continue;
    current.push(...mine);
    const stats = storeStats(mine);
    stores.push({
      id: String(row._id),
      name: row.name,
      openDate: row.openDate ?? null,
      closeDate: row.closeDate ?? null,
      orders: stats.orders,
      units: stats.units,
      netSales: stats.money.netSales,
      netAfterFees: stats.money.netAfterFees,
    });
    for (const order of mine) {
      latest.push({
        orderId: String(order.orderId ?? ''),
        storeId: String(row._id),
        storeName: row.name,
        placedAt: order.createdAt,
        customer: [order.customer?.firstName, order.customer?.lastName]
          .map(name => (name ?? '').trim())
          .filter(Boolean)
          .join(' '),
        status:
          order.orderStatus === 'Unfulfilled' && order.meta?.receiptPrinted
            ? 'Printed'
            : order.orderStatus ?? '',
        total: order.summary?.total ?? 0,
      });
    }
    for (const product of itemStats(mine).products) {
      if (product.units <= 0) continue;
      products.push({
        id: `${String(row._id)}:${product.id}`,
        name: product.name,
        storeId: String(row._id),
        storeName: row.name,
        units: product.units,
        sales: product.sales,
      });
    }
  }
  products.sort(
    (a, b) =>
      b.units - a.units ||
      b.sales - a.sales ||
      (a.name ?? '').localeCompare(b.name ?? '')
  );
  latest.sort(
    (a, b) =>
      new Date(b.placedAt).getTime() - new Date(a.placedAt).getTime() ||
      b.orderId.localeCompare(a.orderId)
  );
  stores.sort(
    (a, b) =>
      b.netSales - a.netSales ||
      b.orders - a.orders ||
      (a.name ?? '').localeCompare(b.name ?? '')
  );

  const past = storeStats(earlier);
  // The chart covers the whole period up to now, so a quiet stretch at
  // either end shows as a gap rather than being cut off.
  const byDay = salesTrend(
    current,
    undefined,
    range.from && range.to
      ? {
          from: range.from,
          to: new Date(Math.min(now.getTime(), range.to.getTime() - 1)),
        }
      : undefined
  );
  return {
    preset,
    from: range.from ? range.from.toISOString() : null,
    to: range.to ? range.to.toISOString() : null,
    totals: storeStats(current),
    refundedOrders: orderFacts(current).refunded,
    previous: before
      ? {
          from: before.from.toISOString(),
          to: before.to.toISOString(),
          orders: past.orders,
          units: past.units,
          netSales: past.money.netSales,
          refunded: past.money.refunded,
        }
      : null,
    // A single day is charted by the hour.
    trend:
      range.from &&
      range.to &&
      range.to.getTime() - range.from.getTime() <= 25 * HOUR &&
      current.length > 0
        ? {
            ...hourlyTrend(current, range.from, range.to, now),
            // Yesterday by the hour, as far as the same time of day.
            before:
              before && earlier.length > 0
                ? hourlyTrend(
                    earlier,
                    before.from,
                    range.from,
                    now
                  ).points.filter(point => new Date(point.start) < before.to)
                : [],
          }
        : {
            ...byDay,
            through: byDay.points.length - 1,
            before:
              before && earlier.length > 0
                ? salesTrend(earlier, byDay.bucket, {
                    from: before.from,
                    to: new Date(before.to.getTime() - 1),
                  }).points
                : [],
          },
    stores,
    products: products.slice(0, TOP_PRODUCTS),
    productCount: products.length,
    latest: latest.slice(0, LATEST_ORDERS),
  };
}
