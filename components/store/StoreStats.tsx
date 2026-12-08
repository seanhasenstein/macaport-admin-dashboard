import React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import styled from 'styled-components';
import { format } from 'date-fns';
import { Store } from '../../interfaces';
import Sidebar from '../Sidebar';
import CopyValue from './CopyValue';
import useStoredState from '../../hooks/useStoredState';
import { colors as statusColors } from '../../constants/colors';
import StoreItemsPanel from './StoreItemsPanel';
import StorePersonalizationPanel from './StorePersonalizationPanel';
import StoreTrendsPanel from './StoreTrendsPanel';
import { getStoreStatus, slugify } from '../../utils';
import {
  days,
  salesBy,
  itemStats,
  personalizationSales,
  personalizationStats,
  orderFacts,
  ordersInScope,
  outstandingWork,
  statsYears,
  StatsScope,
  storeStats,
  storeWindow,
  validDate,
} from '../../utils/storeStats';

type Panel = 'money' | 'items' | 'personalization' | 'trends';

type Props = {
  store: Store;
  // Takes the user to the orders table, showing the given orders.
  onShowOrders: (view: 'outstanding' | StatsScope) => void;
};

const dollars = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
});

function money(cents: number) {
  const formatted = dollars.format(Math.abs(cents) / 100);
  return cents < 0 ? `−${formatted}` : formatted;
}

// For the clipboard: a plain hyphen, which a spreadsheet reads as a number.
function plainMoney(cents: number) {
  return money(cents).replace('−', '-');
}

const wholeDollars = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});

// For a tile, where an amount with cents would not fit once it is large.
// The breakdown has the cents.
function roundMoney(cents: number) {
  const formatted = wholeDollars.format(Math.abs(cents) / 100);
  return cents < 0 ? `−${formatted}` : formatted;
}

// "3.2%", and "<0.1%" for a share too small to show.
function percent(share: number) {
  const value = share * 100;
  return value > 0 && value < 0.1 ? '<0.1%' : `${value.toFixed(1)}%`;
}

function count(value: number) {
  return value.toLocaleString('en-US');
}

function Chevron({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 20 20"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      <path
        fillRule="evenodd"
        d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z"
        clipRule="evenodd"
      />
    </svg>
  );
}

export default function StoreStats({ store, onShowOrders }: Props) {
  const router = useRouter();
  // The period, the tab and each tab's filters are remembered per store for
  // as long as the browser tab is open.
  const storageKey = `store-stats:${store._id}`;
  const [scope, setScope] = useStoredState<StatsScope>(
    `${storageKey}:scope`,
    'all'
  );
  // The panel stays set while the sidebar slides shut, so its content does
  // not vanish mid-animation.
  const [panel, setPanel] = useStoredState<Panel>(
    `${storageKey}:panel`,
    'money'
  );
  const [panelOpen, setPanelOpen] = React.useState(false);
  // The sidebar's header is as tall as its text makes it. Anything a tab
  // pins under it needs to know how tall that is.
  const headerRef = React.useRef<HTMLDivElement>(null);
  const hasOrders = (store.orders ?? []).length > 0;
  React.useEffect(() => {
    const header = headerRef.current;
    if (!header || typeof ResizeObserver === 'undefined') return;
    const update = () =>
      header.parentElement?.style.setProperty(
        '--panel-header-height',
        `${header.offsetHeight}px`
      );
    update();
    const observer = new ResizeObserver(update);
    observer.observe(header);
    return () => observer.disconnect();
    // The header is only there once the store has orders.
  }, [hasOrders]);
  const openPanel = (next: Panel) => {
    setPanel(next);
    setPanelOpen(true);
  };

  const orders = React.useMemo(() => store.orders ?? [], [store.orders]);
  const years = React.useMemo(() => statsYears(orders), [orders]);
  // A year that no longer has orders (the last one was deleted) falls back
  // to everything.
  const activeScope = scope !== 'all' && !years.includes(scope) ? 'all' : scope;
  const stats = React.useMemo(
    () => storeStats(ordersInScope(orders, activeScope)),
    [orders, activeScope]
  );
  const items = React.useMemo(
    () => itemStats(ordersInScope(orders, activeScope), store.products ?? []),
    [orders, activeScope, store.products]
  );
  const scopedOrders = React.useMemo(
    () => ordersInScope(orders, activeScope),
    [orders, activeScope]
  );
  const personalization = React.useMemo(
    () => personalizationStats(scopedOrders, store.products ?? []),
    [scopedOrders, store.products]
  );
  const personalized = React.useMemo(
    () => personalizationSales(scopedOrders),
    [scopedOrders]
  );
  const facts = React.useMemo(
    () => orderFacts(ordersInScope(orders, activeScope)),
    [orders, activeScope]
  );
  const splits = React.useMemo(() => {
    const scoped = ordersInScope(orders, activeScope);
    const byGroup = salesBy(scoped, o => o.group || 'No group');
    const byShipping = salesBy(scoped, o =>
      o.shippingMethod === 'Primary'
        ? 'Primary location'
        : o.shippingMethod === 'Direct'
        ? 'Direct to customer'
        : o.shippingMethod === 'Store Pickup'
        ? 'Store pickup'
        : 'None'
    );
    return {
      // Only worth a table when the store sorts its orders into groups.
      byGroup: store.requireGroupSelection || byGroup.length > 1 ? byGroup : [],
      // A single "None" row says nothing.
      byShipping:
        byShipping.length === 1 && byShipping[0].label === 'None'
          ? []
          : byShipping,
    };
  }, [orders, activeScope, store.requireGroupSelection]);
  const work = React.useMemo(() => outstandingWork(orders), [orders]);
  // How far along the whole store is, whatever period is being looked at.
  const progress = React.useMemo(
    () =>
      activeScope === 'all'
        ? items.totals
        : itemStats(orders, store.products ?? []).totals,
    [activeScope, items, orders, store.products]
  );
  // Always all four, in the order the bar draws them, so a status sits in
  // the same place on every store.
  const progressParts = (
    [
      ['shipped', 'Shipped'],
      ['fulfilled', 'Fulfilled'],
      ['unfulfilled', 'Unfulfilled'],
      ['backordered', 'Backordered'],
    ] as const
  ).map(([key, label]) => ({ key, label, units: progress[key] }));
  const barParts = progressParts.filter(part => part.units > 0);
  // A status picked from the progress line, for the items tab to switch to.
  const [requestedView, setRequestedView] = React.useState<
    'unfulfilled' | 'backordered' | 'fulfilled' | 'shipped' | null
  >(null);
  const clearRequestedView = React.useCallback(
    () => setRequestedView(null),
    []
  );
  // Opens an order in the order sidebar, the way a link to it would.
  const openOrder = (orderId: string) => {
    setPanelOpen(false);
    router.replace(
      { pathname: router.pathname, query: { ...router.query, orderId } },
      undefined,
      { shallow: true, scroll: false }
    );
  };
  const run = storeWindow(store);
  const { money: m } = stats;

  if (orders.length === 0) {
    return (
      <StoreStatsStyles>
        <p className="empty">
          No orders yet <span aria-hidden="true">·</span> {run.phrase}
        </p>
      </StoreStatsStyles>
    );
  }

  const orderDetail = [
    stats.orders - stats.canceledOrders > 0
      ? `${money(stats.averageOrder)} average`
      : null,
    stats.canceledOrders > 0 ? `${count(stats.canceledOrders)} canceled` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const workDetail = [
    work.toFulfil > 0 ? `${count(work.toFulfil)} to fulfil` : null,
    work.refunds > 0
      ? `${count(work.refunds)} ${
          work.refunds === 1 ? 'refund' : 'refunds'
        } to finish`
      : null,
  ]
    .filter(Boolean)
    .join(' · ');

  // Dates that are missing or unreadable are treated as not set.
  const openDate = validDate(store.openDate);
  const closeDate = validDate(store.closeDate);
  const upcoming = openDate !== null && new Date() < openDate;
  const day = (date: Date | null) =>
    date ? format(date, 'MMM. d, yyyy') : '–';
  const windowDetail =
    run.caption ??
    run.at ??
    (!openDate
      ? 'Dates not set'
      : upcoming
      ? day(openDate)
      : closeDate
      ? day(closeDate)
      : 'Permanently open');

  const status = getStoreStatus(store.openDate, store.closeDate);
  const storeDates = closeDate
    ? `${day(openDate)} – ${day(closeDate)}`
    : `${upcoming ? 'Opens' : 'Open since'} ${day(openDate)}`;
  // A store with no close date has nothing to count down to once it is open.
  const storeRun = closeDate || upcoming ? run.phrase : 'Permanently open';
  // What follows the countdown. Within a week of opening or closing that is
  // the time to the minute, then the store's other date.
  const storeWhen = run.at
    ? [
        run.at,
        upcoming
          ? closeDate
            ? `Closes ${day(closeDate)}`
            : null
          : `Opened ${day(openDate)}`,
      ].filter(Boolean)
    : [storeDates];
  // What makes the store more or less pressing.
  const workCount =
    work.count > 0
      ? `${count(work.count)} outstanding ${
          work.count === 1 ? 'order' : 'orders'
        }`
      : null;
  const workOldest =
    work.oldestDays !== null
      ? `Oldest unfulfilled order placed ${
          work.oldestDays === 0 ? 'today' : `${days(work.oldestDays)} ago`
        }`
      : null;
  const hasWork = Boolean(workCount || workOldest);

  const average =
    stats.orders - stats.canceledOrders > 0 ? money(stats.averageOrder) : '–';
  const factRows: { label: string; value: string }[] = [
    {
      label: 'Orders',
      value:
        count(stats.orders) +
        (stats.canceledOrders > 0
          ? ` · ${count(stats.canceledOrders)} canceled`
          : ''),
    },
    { label: 'Average order', value: average },
    {
      label: 'Order dates',
      value:
        facts.first && facts.last
          ? day(facts.first) === day(facts.last)
            ? day(facts.first)
            : `${day(facts.first)} – ${day(facts.last)}`
          : '–',
    },
    {
      label: 'Customers',
      value:
        count(facts.customers) +
        (facts.repeatCustomers > 0
          ? ` · ${count(facts.repeatCustomers)} repeat`
          : ''),
    },
    {
      label: 'Orders with a refund',
      value:
        count(facts.refunded) +
        (m.charged > 0 && m.refunded > 0
          ? ` · ${percent(m.refunded / m.charged)} of charged`
          : ''),
    },
    {
      label: 'Orders with a discount or benefit',
      value: count(facts.withBenefit),
    },
    ...(personalized.units > 0
      ? [
          {
            label: 'Personalization',
            // Units with no price on record add nothing, so an amount
            // of zero beside them means "not known", not "free".
            value: `${
              personalized.approximate && personalized.sales === 0
                ? 'Price not recorded'
                : `${personalized.approximate ? 'At least ' : ''}${money(
                    personalized.sales
                  )}`
            } · ${count(personalized.units)} ${
              personalized.units === 1 ? 'unit' : 'units'
            }`,
          },
        ]
      : []),
  ];
  // The color most units were sold in, across every product. Only worth
  // saying when there was a choice.
  const colorUnits = new Map<string, number>();
  for (const product of items.products) {
    for (const sku of product.skus) {
      if (sku.color && sku.color !== 'No color' && sku.units > 0) {
        colorUnits.set(sku.color, (colorUnits.get(sku.color) ?? 0) + sku.units);
      }
    }
  }
  const [topColor] = Array.from(colorUnits).sort((a, b) => b[1] - a[1]);
  if (colorUnits.size > 1 && topColor) {
    factRows.push({
      label: 'Most popular color',
      value: `${topColor[0]} · ${count(topColor[1])} ${
        topColor[1] === 1 ? 'unit' : 'units'
      }`,
    });
  }
  // The three products that brought in the most, at listed prices.
  // For the Items sold tile, when nothing was canceled or returned.
  const soldProducts = items.products.filter(p => p.units > 0).length;
  const topProducts = items.products
    .filter(product => product.units > 0)
    .sort((a, b) => b.sales - a.sales)
    .slice(0, 3);

  const rows: {
    label: string;
    amount: number;
    hint?: string;
    total?: boolean;
    hideIfZero?: boolean;
  }[] = [
    { label: 'Merchandise', amount: m.merchandise },
    {
      label: 'Discounts and free items',
      amount: m.priceCuts,
      hideIfZero: true,
    },
    { label: 'Member credit', amount: m.credits, hideIfZero: true },
    { label: 'Shipping', amount: m.shipping },
    { label: 'Sales tax', amount: m.salesTax },
    {
      label: 'Other adjustments',
      amount: m.waived + m.notItemized,
      hint: 'Small balances waived, and on older orders the difference between what was charged and what their own lines add up to.',
      hideIfZero: true,
    },
    { label: 'Charged to cards', amount: m.charged, total: true },
    { label: 'Refunded to cards', amount: -m.refunded },
    { label: 'Net sales', amount: m.netSales, total: true },
    {
      label: 'Stripe fees',
      amount: -m.stripeFees,
      hint: '2.9% + 30¢ on each order.',
    },
    { label: 'Net after Stripe fees', amount: m.netAfterFees, total: true },
  ];

  const periodSelect = (label: string) =>
    years.length > 1 ? (
      <label className="period-select">
        {label}
        <select
          value={String(activeScope)}
          onChange={e =>
            setScope(e.target.value === 'all' ? 'all' : Number(e.target.value))
          }
        >
          <option value="all">All time</option>
          {years.map(year => (
            <option key={year} value={year}>
              {year}
            </option>
          ))}
        </select>
      </label>
    ) : null;

  return (
    <StoreStatsStyles>
      {years.length > 1 && (
        <div className="period">
          {periodSelect('Orders, sales and items for')}
        </div>
      )}

      <div className="tiles">
        <button
          type="button"
          className="tile action"
          aria-haspopup="dialog"
          onClick={() => openPanel('money')}
          title="Show the money breakdown"
        >
          <span className="tile-label">
            Net sales <Chevron />
          </span>
          <span className="tile-value">{roundMoney(m.netSales)}</span>
          <span className="tile-detail">
            {roundMoney(m.netAfterFees)} after Stripe fees
          </span>
        </button>

        <button
          type="button"
          className="tile action"
          aria-haspopup="dialog"
          onClick={() => openPanel('items')}
          title="Show items sold by product, color and size"
        >
          <span className="tile-label">
            Items sold <Chevron />
          </span>
          <span className="tile-value">{count(stats.units)}</span>
          <span className="tile-detail">
            {stats.unitsRemoved > 0
              ? `${count(stats.unitsRemoved)} canceled or returned`
              : soldProducts > 0
              ? `Across ${count(soldProducts)} ${
                  soldProducts === 1 ? 'product' : 'products'
                }`
              : 'Nothing sold yet'}
          </span>
        </button>

        <button
          type="button"
          className="tile action"
          onClick={() => onShowOrders(activeScope)}
          title="Go to these orders"
        >
          <span className="tile-label">
            Orders <Chevron />
          </span>
          <span className="tile-value">{count(stats.orders)}</span>
          <span className="tile-detail">{orderDetail}</span>
        </button>

        {work.count > 0 ? (
          <button
            type="button"
            className="tile action attention"
            onClick={() => onShowOrders('outstanding')}
            title="Go to the outstanding orders"
          >
            <span className="tile-label">
              Outstanding <Chevron />
            </span>
            <span className="tile-value">{count(work.count)}</span>
            <span className="tile-detail">{workDetail}</span>
          </button>
        ) : (
          <div className="tile quiet">
            <span className="tile-label">Outstanding</span>
            <span className="tile-value">0</span>
            <span className="tile-detail">Nothing waiting</span>
          </div>
        )}

        <Link href={`/stores/update?id=${store._id}`}>
          <a className="tile action" title="Edit the store and its dates">
            <span className="tile-label">
              {run.label} <Chevron />
            </span>
            <span className="tile-value">{run.value}</span>
            <span className="tile-detail">{windowDetail}</span>
          </a>
        </Link>
      </div>

      <Sidebar
        isOpen={panelOpen}
        closeSidebar={() => setPanelOpen(false)}
        customClassName="stats-sidebar"
      >
        <div className="panel-header" ref={headerRef}>
          <div className="panel-title">
            {status && (
              <span className={`status ${status}`}>
                {status === 'upcoming'
                  ? 'Upcoming'
                  : status === 'open'
                  ? 'Open'
                  : 'Closed'}
              </span>
            )}
            <h3>{store.name}</h3>
            <button
              type="button"
              className="close-button"
              onClick={() => setPanelOpen(false)}
              aria-label="Close"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 20 20"
                fill="currentColor"
                aria-hidden="true"
              >
                <path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z" />
              </svg>
            </button>
          </div>
          <p className="panel-meta">
            {openDate ? (
              <>
                <strong className={run.urgent ? 'urgent' : undefined}>
                  {storeRun}
                </strong>
                {storeWhen.map(text => (
                  <React.Fragment key={text}>
                    {' '}
                    <span aria-hidden="true">·</span> {text}
                  </React.Fragment>
                ))}
              </>
            ) : (
              'Store dates not set'
            )}
          </p>
          {(progress.units > 0 || hasWork) && (
            <div
              className={
                progress.units > 0 && progress.shipped === progress.units
                  ? 'progress done'
                  : 'progress'
              }
            >
              {progress.units > 0 && progress.shipped === progress.units && (
                <p className="progress-done">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <path
                      fillRule="evenodd"
                      d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.857-9.809a.75.75 0 00-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 10-1.06 1.061l2.5 2.5a.75.75 0 001.137-.089l4-5.5z"
                      clipRule="evenodd"
                    />
                  </svg>
                  <strong>Fully shipped</strong>
                  <span>
                    All {count(progress.units)}{' '}
                    {progress.units === 1 ? 'unit has' : 'units have'} shipped
                  </span>
                </p>
              )}
              {progress.units > 0 && progress.shipped < progress.units && (
                <>
                  <p className="progress-headline">
                    <strong>
                      {Math.floor((progress.shipped / progress.units) * 100)}%
                      shipped
                    </strong>
                    <span>
                      {count(progress.shipped)} of {count(progress.units)}{' '}
                      {progress.units === 1 ? 'unit' : 'units'}
                    </span>
                  </p>
                  <div
                    className="progress-bar"
                    role="img"
                    aria-label={`Fulfilment: ${barParts
                      .map(
                        part =>
                          `${count(part.units)} ${part.label.toLowerCase()}`
                      )
                      .join(', ')}`}
                  >
                    {barParts.map(part => (
                      <span
                        key={part.key}
                        className={part.key}
                        style={{ flexGrow: part.units }}
                      />
                    ))}
                  </div>
                  <div className="progress-parts">
                    {progressParts.map(part => (
                      <button
                        key={part.key}
                        type="button"
                        className={`part ${part.key}`}
                        disabled={part.units === 0}
                        title={
                          part.units > 0
                            ? `Show the ${part.label.toLowerCase()} units in Items sold`
                            : undefined
                        }
                        onClick={() => {
                          // The block counts the whole store, so the tab
                          // does too.
                          setScope('all');
                          setRequestedView(part.key);
                          setPanel('items');
                        }}
                      >
                        <span className="label">
                          <span className="dot" />
                          {part.label}
                        </span>
                        <span className="units">{count(part.units)}</span>
                      </button>
                    ))}
                  </div>
                </>
              )}
              {hasWork && (
                <div className="progress-work">
                  <p>
                    {workCount && <strong>{workCount}</strong>}
                    {workOldest && <span>{workOldest}</span>}
                  </p>
                  {work.count > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setPanelOpen(false);
                        onShowOrders('outstanding');
                      }}
                    >
                      View orders
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          <div className="panel-nav">
            <div className="tabs" role="tablist" aria-label="Store figures">
              {(
                [
                  ['money', 'Money breakdown'],
                  ['items', 'Items sold'],
                  ['personalization', 'Personalization'],
                  ['trends', 'Trends'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={panel === key}
                  className={panel === key ? 'tab active' : 'tab'}
                  onClick={() => setPanel(key)}
                >
                  {label}
                </button>
              ))}
            </div>
            {periodSelect('Period')}
          </div>
        </div>

        {panel === 'items' && (
          <StoreItemsPanel
            items={items}
            fileName={`${slugify(store.name)}-items-sold-${
              activeScope === 'all' ? 'all-time' : activeScope
            }`}
            storeOrder={(store.products ?? []).map(product => product.id)}
            storageKey={storageKey}
            salesOver={
              status === 'closed' ||
              (activeScope !== 'all' && activeScope < new Date().getFullYear())
            }
            requestedView={requestedView}
            onViewApplied={clearRequestedView}
            onOpenOrder={openOrder}
            onShowOutstanding={() => {
              setPanelOpen(false);
              onShowOrders('outstanding');
            }}
          />
        )}

        {panel === 'personalization' && (
          <StorePersonalizationPanel
            stats={personalization}
            storageKey={storageKey}
            onOpenOrder={openOrder}
            fileName={`${slugify(store.name)}-personalization-${
              activeScope === 'all' ? 'all-time' : activeScope
            }`}
          />
        )}

        {panel === 'trends' && (
          <StoreTrendsPanel
            orders={scopedOrders}
            openDate={openDate?.toISOString()}
            closeDate={closeDate?.toISOString()}
            coverStoreDates={activeScope === 'all'}
            storageKey={storageKey}
            fileName={`${slugify(store.name)}-trends-${
              activeScope === 'all' ? 'all-time' : activeScope
            }`}
          />
        )}

        {panel === 'money' && (
          <div className="breakdown">
            <div className="money-columns">
              <table className="card inset">
                <tbody>
                  {rows
                    .filter(row => !(row.hideIfZero && row.amount === 0))
                    .map(row => (
                      <tr
                        key={row.label}
                        className={
                          row.total
                            ? row.amount < 0
                              ? 'total negative'
                              : 'total'
                            : ''
                        }
                      >
                        <th scope="row">
                          {row.label}
                          {row.hint && <span className="hint">{row.hint}</span>}
                        </th>
                        <td>
                          <CopyValue value={plainMoney(row.amount)}>
                            {money(row.amount)}
                          </CopyValue>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
              <dl className="facts">
                {factRows.map(row => (
                  <div key={row.label}>
                    <dt>{row.label}</dt>
                    <dd>{row.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
            {topProducts.length > 1 && (
              <section className="split">
                <div className="split-header">
                  <h4>Top products</h4>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => setPanel('items')}
                  >
                    All {count(items.products.length)} in Items sold
                  </button>
                </div>
                <table className="card">
                  <thead>
                    <tr>
                      <th scope="col" className="name">
                        Product
                      </th>
                      <th scope="col">Items</th>
                      <th scope="col">At listed prices</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topProducts.map(product => (
                      <tr key={product.id}>
                        <th scope="row">
                          {product.name}
                          {product.merchandiseCode && (
                            <span className="code">
                              {product.merchandiseCode}
                            </span>
                          )}
                        </th>
                        <td>{count(product.units)}</td>
                        <td className="wide">{money(product.sales)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            )}
            {(
              [
                [
                  `Sales by ${(store.groupTerm || 'group').toLowerCase()}`,
                  store.groupTerm || 'Group',
                  splits.byGroup,
                ],
                [
                  'Sales by shipping method',
                  'Shipping method',
                  splits.byShipping,
                ],
              ] as const
            )
              .filter(([, , list]) => list.length > 0)
              .map(([title, column, list]) => (
                <section key={title} className="split">
                  <h4>{title}</h4>
                  <table className="card">
                    <thead>
                      <tr>
                        <th scope="col" className="name">
                          {column}
                        </th>
                        <th scope="col">Orders</th>
                        <th scope="col">Items</th>
                        <th scope="col">Net sales</th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.map(row => (
                        <tr key={row.label}>
                          <th scope="row">{row.label}</th>
                          <td>{count(row.orders)}</td>
                          <td>{count(row.units)}</td>
                          <td className={row.netSales < 0 ? 'negative' : ''}>
                            <CopyValue value={plainMoney(row.netSales)}>
                              {money(row.netSales)}
                            </CopyValue>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              ))}

            {personalized.units > 0 && (
              <p className="note">
                Personalization is what customers paid for names, numbers and
                other add-ons. It is part of the merchandise line, not on top of
                it.
                {personalized.approximate
                  ? ' Some older orders did not record the price, so the figure is a low estimate.'
                  : ''}
              </p>
            )}
            {store.benefitId && (m.priceCuts !== 0 || m.credits !== 0) && (
              <p className="note">
                What the member benefit covered is not part of net sales. Its
                client invoicing is in the benefit panel on the store page.
              </p>
            )}
          </div>
        )}
      </Sidebar>
    </StoreStatsStyles>
  );
}

const StoreStatsStyles = styled.div`
  margin: 0 0 1rem;
  padding: 0.25rem 0 1.25rem;
  border-bottom: 1px solid #e5e7eb;

  .empty {
    margin: 0;
    font-size: 0.875rem;
    color: #6b7280;
  }

  .period {
    margin: 0 0 0.75rem;
    display: flex;
    justify-content: flex-end;
  }

  .period-select {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.8125rem;
    color: #6b7280;
    white-space: nowrap;

    select {
      padding: 0.25rem 1.75rem 0.25rem 0.5rem;
      font-size: 0.8125rem;
      color: #111827;
      border: 1px solid #d1d5db;
      border-radius: 0.25rem;
    }
  }

  .tiles {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 0.75rem;
  }

  .tile {
    padding: 0.875rem 1rem;
    text-decoration: none;
    display: flex;
    flex-direction: column;
    min-width: 0;
    font-family: inherit;
    text-align: left;
    background-color: #f9fafb;
    border: 1px solid #e5e7eb;
    border-radius: 0.375rem;

    &.action {
      cursor: pointer;

      &:hover {
        background-color: #f3f4f6;
        border-color: #d1d5db;
      }

      &:focus-visible {
        outline: 2px solid #1c44b9;
        outline-offset: 2px;
      }
    }

    &.attention {
      background-color: #fffbeb;
      border-color: #fcd34d;

      &:hover {
        background-color: #fef3c7;
        border-color: #fbbf24;
      }

      .tile-label,
      .tile-detail {
        color: #92400e;
      }
    }

    &.quiet .tile-value {
      color: #9ca3af;
    }
  }

  .tile-label {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.75rem;
    font-weight: 600;
    color: #6b7280;
    text-transform: uppercase;
    letter-spacing: 0.05em;

    svg {
      flex-shrink: 0;
      height: 0.875rem;
      width: 0.875rem;
    }
  }

  .tile-value {
    margin: 0.5rem 0 0.375rem;
    font-size: 1.5rem;
    font-weight: 700;
    color: #111827;
    letter-spacing: -0.025em;
    line-height: 1;
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }

  .tile-detail {
    min-height: 1.125rem;
    font-size: 0.8125rem;
    font-weight: 400;
    color: #6b7280;
    line-height: 1.35;
  }

  .stats-sidebar.sidebar-container {
    max-width: 46rem;

    .sidebar-body {
      top: 0;
      border-radius: 0.625rem;
    }
  }

  .panel-header {
    position: sticky;
    top: 0;
    z-index: 3;
    padding: 1.125rem 1.75rem 0;
    background-color: #fff;
    border-bottom: 1px solid #d1d5db;
    box-shadow: 0 1px 2px 0 rgb(0 0 0 / 0.05);
  }

  .panel-title {
    display: flex;
    align-items: center;
    gap: 0.625rem;

    h3 {
      margin: 0;
      flex: 1;
      min-width: 0;
      font-size: 1.0625rem;
      font-weight: 600;
      color: #030712;
      line-height: 1.25;
    }

    .status {
      flex-shrink: 0;
      padding: 0.25rem 0.4375rem;
      font-size: 0.625rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.075em;
      line-height: 1;
      border: 1px solid rgba(0, 0, 0, 0.12);
      border-radius: 0.25rem;

      &.closed {
        background-color: #fee2e2;
        color: #991b1b;
      }

      &.upcoming {
        background-color: #fef3c7;
        color: #92400e;
      }

      &.open {
        background-color: #d1fae5;
        color: #065f46;
      }
    }

    .close-button {
      flex-shrink: 0;
      padding: 0 0.25rem;
      display: flex;
      background-color: transparent;
      color: #a1a1aa;
      border: none;
      cursor: pointer;

      &:hover {
        color: #27272a;
      }

      svg {
        height: 1.5rem;
        width: 1.5rem;
      }
    }
  }

  .panel-meta {
    margin: 0.4375rem 0 0;
    font-size: 0.8125rem;
    color: #6b7280;
    line-height: 1.5;

    /* The countdown leads; the dates follow it more quietly. */
    strong {
      font-weight: 600;
      color: #111827;

      &.urgent {
        color: #b45309;
      }
    }
  }

  /* One block for where the store stands, set apart from the name and
     dates above it and the tabs below. */
  .progress {
    margin: 0.75rem 0 0;
    padding: 0.625rem 0.75rem 0.6875rem;
    background-color: #f9fafb;
    border: 1px solid #e5e7eb;
    border-radius: 0.375rem;

    &.done {
      background-color: #ecfdf5;
      border-color: #a7f3d0;
    }
  }

  .progress-done {
    margin: 0;
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.8125rem;
    color: #065f46;

    svg {
      flex-shrink: 0;
      height: 1.25rem;
      width: 1.25rem;
      color: #059669;
    }

    strong {
      font-size: 0.875rem;
      font-weight: 600;
    }
  }

  .progress-headline {
    margin: 0;
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 0.75rem;
    font-size: 0.75rem;
    color: #6b7280;
    font-variant-numeric: tabular-nums;

    strong {
      font-size: 0.875rem;
      font-weight: 600;
      color: #111827;
    }
  }

  .progress-bar {
    margin: 0.4375rem 0 0;
    display: flex;
    gap: 2px;
    height: 0.625rem;
    border-radius: 9999px;
    overflow: hidden;

    span {
      min-width: 3px;
    }
  }

  .progress-parts {
    margin: 0.375rem -0.375rem -0.25rem;
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 0.25rem;

    .part {
      position: relative;
      padding: 0.3125rem 0.375rem;
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 0.0625rem;
      min-width: 0;
      font: inherit;
      text-align: left;
      background: none;
      border: none;
      border-radius: 0.25rem;
      cursor: pointer;

      /* A hairline between neighbours, in the gap so it is not part of
         either button. */
      & + .part::before {
        content: '';
        position: absolute;
        top: 0.375rem;
        bottom: 0.375rem;
        left: calc(-0.125rem - 0.5px);
        width: 1px;
        background-color: #d1d5db;
      }

      &:hover:not(:disabled) .label {
        color: #111827;
        text-decoration: underline;
      }

      &:focus-visible {
        outline: 2px solid #1c44b9;
        outline-offset: 1px;
      }

      &:disabled {
        cursor: default;

        .label,
        .units {
          color: #9ca3af;
        }

        .dot {
          background-color: #d1d5db;
        }
      }
    }

    .label {
      display: inline-flex;
      align-items: center;
      gap: 0.3125rem;
      max-width: 100%;
      font-size: 0.75rem;
      color: #4b5563;
      white-space: nowrap;
    }

    .dot {
      flex-shrink: 0;
      height: 0.5rem;
      width: 0.5rem;
      border-radius: 9999px;
    }

    .units {
      font-size: 1rem;
      font-weight: 600;
      color: #111827;
      line-height: 1.3;
      font-variant-numeric: tabular-nums;
    }
  }

  /* The work still waiting: a white strip along the foot of the block,
     with the way to those orders. */
  .progress-work {
    margin: 0.625rem -0.75rem -0.6875rem;
    padding: 0.5rem 0.75rem;
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 0.25rem 1rem;
    flex-wrap: wrap;
    font-size: 0.75rem;
    line-height: 1.4;
    background-color: #fff;
    border-top: 1px solid #e5e7eb;
    border-radius: 0 0 0.3125rem 0.3125rem;

    p {
      margin: 0;
      display: flex;
      align-items: baseline;
      gap: 0.125rem 0.625rem;
      flex-wrap: wrap;
      color: #6b7280;
    }

    strong {
      font-size: 0.8125rem;
      font-weight: 600;
      color: #111827;
    }

    button {
      padding: 0;
      font: inherit;
      font-weight: 500;
      color: #1c44b9;
      white-space: nowrap;
      background: none;
      border: none;
      cursor: pointer;

      &:hover {
        text-decoration: underline;
      }

      &:focus-visible {
        outline: 2px solid #1c44b9;
        outline-offset: 2px;
      }
    }
  }

  .progress.done > .progress-work {
    border-top-color: #a7f3d0;
  }

  .progress > .progress-work:first-child {
    margin-top: -0.625rem;
    border-top: none;
    border-radius: 0.3125rem;
  }

  ${(['unfulfilled', 'backordered', 'fulfilled', 'shipped'] as const)
    .map(
      status => `
  .progress-bar .${status},
  .progress-parts .${status}:not(:disabled) .dot {
    background-color: ${statusColors[status].dot};
  }`
    )
    .join('')}

  .panel-nav {
    margin: 1.25rem 0 0;
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    gap: 0.5rem 1.5rem;
    flex-wrap: wrap;

    .period-select {
      padding: 0 0 0.5rem;
    }
  }

  .tabs {
    display: flex;
    gap: 1.75rem;
  }

  /* The panel's main navigation, so a step bigger and darker than the
     controls around it. */
  .tab {
    margin: 0 0 -1px;
    padding: 0 0 0.625rem;
    font-family: inherit;
    font-size: 0.9375rem;
    font-weight: 500;
    color: #4b5563;
    background: none;
    border: none;
    border-bottom: 3px solid transparent;
    cursor: pointer;

    &:hover {
      color: #111827;
    }

    &:focus-visible {
      outline: 2px solid #1c44b9;
      outline-offset: 2px;
    }

    &.active {
      font-weight: 600;
      color: #1c44b9;
      border-bottom-color: #1c44b9;
    }
  }

  .breakdown {
    padding: 1.25rem 1.75rem 2rem;

    .money-columns {
      display: grid;
      grid-template-columns: minmax(0, 0.9fr) minmax(0, 1fr);
      align-items: stretch;
      gap: 1.25rem 2rem;
    }

    .facts {
      margin: 0;
      padding: 0.25rem 1rem;
      display: flex;
      flex-direction: column;
      background-color: #fff;
      border: 1px solid #d1d5db;
      border-radius: 0.375rem;

      div {
        flex: 1;
        padding: 0.4375rem 0;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 1rem;
        border-bottom: 1px solid #d1d5db;

        &:last-child {
          border-bottom: none;
        }
      }

      dt {
        font-size: 0.8125rem;
        color: #6b7280;
        white-space: nowrap;
      }

      dd {
        margin: 0;
        font-size: 0.8125rem;
        font-weight: 500;
        color: #111827;
        text-align: right;
        font-variant-numeric: tabular-nums;
      }
    }

    table {
      width: 100%;
      border-collapse: collapse;
    }

    /* A table drawn as a white card, like the orders block beside it. */
    table.card {
      border-collapse: separate;
      border-spacing: 0;
      background-color: #fff;
      border: 1px solid #d1d5db;
      border-radius: 0.375rem;

      th,
      td {
        padding-left: 1rem;
        padding-right: 1rem;
      }

      tbody tr:last-child th,
      tbody tr:last-child td {
        border-bottom: none;
      }

      /* Lines stop short of the edges, as in the list beside it. */
      &.inset {
        padding: 0.25rem 1rem;

        th,
        td {
          padding-left: 0;
          padding-right: 0;
        }
      }
    }

    .split {
      margin: 1.5rem 0 0;

      h4 {
        margin: 0 0 0.5rem;
        font-size: 0.8125rem;
        font-weight: 600;
        color: #374151;
      }

      .split-header {
        display: flex;
        justify-content: space-between;
        align-items: baseline;
        gap: 1rem;
      }

      .text-button {
        padding: 0;
        font-family: inherit;
        font-size: 0.8125rem;
        font-weight: 500;
        color: #1c44b9;
        background: none;
        border: none;
        cursor: pointer;

        &:hover {
          text-decoration: underline;
        }

        &:focus-visible {
          outline: 2px solid #1c44b9;
          outline-offset: 2px;
        }
      }

      td.wide {
        width: 9rem;
      }

      tbody tr:nth-child(even) th,
      tbody tr:nth-child(even) td {
        background-color: #f4f5f7;
      }

      tbody tr:last-child th:first-child {
        border-bottom-left-radius: 0.375rem;
      }

      tbody tr:last-child td:last-child {
        border-bottom-right-radius: 0.375rem;
      }

      .code {
        margin: 0 0 0 0.5rem;
        padding: 0.125rem 0.4375rem;
        font-size: 0.6875rem;
        font-weight: 600;
        color: #374151;
        letter-spacing: 0.025em;
        white-space: nowrap;
        background-color: #f3f4f6;
        border: 1px solid #d1d5db;
        border-radius: 0.25rem;
      }

      thead th {
        font-size: 0.6875rem;
        font-weight: 600;
        color: #6b7280;
        text-align: right;
        text-transform: uppercase;
        letter-spacing: 0.05em;

        &.name {
          text-align: left;
        }
      }

      td {
        width: 6.5rem;
      }

      td.negative {
        color: #b91c1c;
      }
    }

    th,
    td {
      padding: 0.4375rem 0;
      font-size: 0.875rem;
      font-weight: 400;
      color: #374151;
      border-bottom: 1px solid #d1d5db;
    }

    th {
      text-align: left;
    }

    td {
      text-align: right;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      vertical-align: top;
    }

    tr.total th,
    tr.total td {
      font-weight: 600;
      color: #111827;
      border-bottom: 1px solid #6b7280;
    }

    tr.negative td {
      color: #b91c1c;
    }

    .hint {
      display: block;
      margin: 0.125rem 0 0;
      font-size: 0.75rem;
      color: #6b7280;
    }

    .note {
      margin: 0.75rem 0 0;
      font-size: 0.8125rem;
      color: #6b7280;
      line-height: 1.5;
    }
  }

  @media (max-width: 1100px) {
    .tiles {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }

  @media (max-width: 640px) {
    .tiles {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
`;
