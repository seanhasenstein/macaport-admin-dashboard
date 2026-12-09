import React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import styled from 'styled-components';
import { formatInTimeZone } from 'date-fns-tz';
import TrendChart, { shortMoney } from '../common/TrendChart';
import { colors } from '../../constants/colors';
import StoreStatus from '../storesTable/StoreStatus';
import { getStoreStatus } from '../../utils';
import useAllStoresStats from '../../hooks/useAllStoresStats';
import useStoredState from '../../hooks/useStoredState';
import { addDays, endOfMonth } from 'date-fns';
import { downloadCsv } from '../../utils/downloadCsv';
import { TrendBucket, trendCsv } from '../../utils/storeStats';
import {
  centralDay,
  FIRST_DAY,
  RangeChoice,
  RangePreset,
  RANGE_PRESETS,
} from '../../utils/statsRange';

const dollars = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
});

function money(cents: number) {
  return dollars.format(cents / 100);
}

const wholeDollars = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});

// For a tile, where an amount with cents would not fit once it is large.
function roundMoney(cents: number) {
  return wholeDollars.format(cents / 100);
}

function count(value: number) {
  return value.toLocaleString('en-US');
}

function day(date: Date) {
  return formatInTimeZone(date, 'America/Chicago', 'MMM. d, yyyy');
}

// How a figure compares with the stretch before, with that earlier figure
// spelled out: "12% from $4,100". Nothing when there is nothing to compare
// with.
function Change({
  now,
  before,
  show,
  neutral = false,
}: {
  now: number;
  before?: number;
  show: (value: number) => string;
  // For a figure where more is not better: the arrow without the color.
  neutral?: boolean;
}) {
  if (before === undefined) return null;
  if (now === before) {
    return now === 0 ? null : <span className="change">Same as before</span>;
  }
  const up = now > before;
  // A rise from nothing has no percentage.
  const percent =
    before > 0 ? Math.round((Math.abs(now - before) / before) * 100) : null;
  return (
    <span className={neutral ? 'change' : up ? 'change up' : 'change down'}>
      <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
        {up ? (
          <path
            fillRule="evenodd"
            clipRule="evenodd"
            d="M10 17a.75.75 0 01-.75-.75V5.612L5.29 9.77a.75.75 0 01-1.08-1.04l5.25-5.5a.75.75 0 011.08 0l5.25 5.5a.75.75 0 11-1.08 1.04l-3.96-4.158V16.25A.75.75 0 0110 17z"
          />
        ) : (
          <path
            fillRule="evenodd"
            clipRule="evenodd"
            d="M10 3a.75.75 0 01.75.75v10.638l3.96-4.158a.75.75 0 111.08 1.04l-5.25 5.5a.75.75 0 01-1.08 0l-5.25-5.5a.75.75 0 111.08-1.04l3.96 4.158V3.75A.75.75 0 0110 3z"
          />
        )}
      </svg>
      <span>
        <span className="sr-only">{up ? 'Up' : 'Down'} </span>
        {percent !== null ? `${count(percent)}% ` : ''}
        <span className="from">from {show(before)}</span>
      </span>
    </span>
  );
}

type Measure = 'netSales' | 'orders' | 'units';

const MEASURES: { measure: Measure; label: string }[] = [
  { measure: 'netSales', label: 'Net sales' },
  { measure: 'orders', label: 'Orders' },
  { measure: 'units', label: 'Items' },
];

const STATUS_WORDS = { open: 'Open', closed: 'Closed', upcoming: 'Upcoming' };

// Whether a store is open now, as the dot the stores table uses, with the
// word for anyone who cannot go by its color.
function StoreDot({
  openDate,
  closeDate,
}: {
  openDate: string | null;
  closeDate: string | null;
}) {
  if (!openDate) return null;
  const status = getStoreStatus(openDate, closeDate);
  if (!status) return null;
  return (
    <span className="status" title={STATUS_WORDS[status]}>
      <StoreStatus openDate={openDate} closeDate={closeDate} />
      <span className="sr-only">{STATUS_WORDS[status]}: </span>
    </span>
  );
}

type TableView = 'stores' | 'products' | 'orders' | 'days';

const TABLE_VIEWS: TableView[] = ['stores', 'products', 'orders', 'days'];

// An order's status in words, in the colors the store page gives it.
function StatusPill({ status }: { status: string }) {
  return (
    <span className={`pill ${(status ?? '').toLowerCase()}`}>
      {status === 'PartiallyShipped' ? 'Partially shipped' : status || '—'}
    </span>
  );
}

// When an order was placed, in Central time: the year only when it is not
// this one.
function placed(value: string) {
  const date = new Date(value);
  if (isNaN(date.getTime())) return '';
  const year = (d: Date) => formatInTimeZone(d, 'America/Chicago', 'yyyy');
  return formatInTimeZone(
    date,
    'America/Chicago',
    year(date) === year(new Date()) ? 'MMM. d, h:mm a' : 'MMM. d, yyyy'
  );
}

// Which column a table is in order of, and which way.
type Sort<K extends string> = { key: K; down: boolean };

function useSort<K extends string>(initial: K) {
  const [sort, setSort] = React.useState<Sort<K>>({ key: initial, down: true });
  // The same column again turns it round; a new one starts with the most
  // first, or A first for a name.
  const toggle = (key: K) =>
    setSort(now =>
      now.key === key ? { key, down: !now.down } : { key, down: key !== 'name' }
    );
  return [sort, toggle] as const;
}

function sorted<T, K extends keyof T & string>(rows: T[], sort: Sort<K>) {
  return rows.slice().sort((a, b) => {
    const [x, y] = [a[sort.key], b[sort.key]];
    const order =
      typeof x === 'number' && typeof y === 'number'
        ? x - y
        : String(x ?? '').localeCompare(String(y ?? ''));
    return sort.down ? -order : order;
  });
}

// A column heading that puts the table in order of its column.
function SortHeader<K extends string>({
  label,
  column,
  sort,
  onSort,
  number = false,
}: {
  label: string;
  column: K;
  sort: Sort<K>;
  onSort: (key: K) => void;
  number?: boolean;
}) {
  const active = sort.key === column;
  return (
    <th
      scope="col"
      className={number ? 'number' : undefined}
      aria-sort={active ? (sort.down ? 'descending' : 'ascending') : undefined}
    >
      <button
        type="button"
        className={active ? 'sort active' : 'sort'}
        onClick={() => onSort(column)}
      >
        {label}
        <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path
            d={active && !sort.down ? 'M10 6l4.5 6h-9z' : 'M10 14l4.5-6h-9z'}
          />
        </svg>
      </button>
    </th>
  );
}

// yyyy-MM-dd, read and written without a time zone getting in the way.
function parseDay(value: string) {
  const [year, month, date] = value.split('-').map(Number);
  return new Date(year, month - 1, date);
}

function dayString(date: Date) {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(
    date.getDate()
  )}`;
}

type Props = {
  // The period on show.
  choice: RangeChoice;
  // The period from the list last picked, to go back to from custom dates.
  preset: RangePreset;
  onChoice: (choice: RangeChoice) => void;
};

// Sales across every store for a period picked from a short list or by
// date, above the homepage's table of stores.
export default function HomeStats({ choice, preset, onChoice }: Props) {
  const query = useAllStoresStats(choice);
  const router = useRouter();
  // A click anywhere on a row does what the link or button in it does.
  // That control is still there for the keyboard, and for opening in a new
  // tab. Dragging to select text is not a click.
  const rowClick = (act: () => void) => (event: React.MouseEvent) => {
    if ((event.target as HTMLElement).closest('a, button')) return;
    if (window.getSelection()?.toString()) return;
    act();
  };
  const rowLink = (href: string) =>
    rowClick(() => {
      router.push(href);
    });
  const [hovered, setHovered] = React.useState<number | null>(null);
  // Each day on its own, or everything up to and including it. A single
  // day reads best as it builds, so today starts on the running total.
  const [runningLong, setRunningLong] = useStoredState(
    'home-stats:running',
    false,
    'local'
  );
  const [runningToday, setRunningToday] = useStoredState(
    'home-stats:running-today',
    true,
    'local'
  );
  const [storedMeasure, setMeasure] = useStoredState<Measure>(
    'home-stats:measure',
    'netSales',
    'local'
  );
  const measure = MEASURES.some(option => option.measure === storedMeasure)
    ? storedMeasure
    : 'netSales';
  const [storedView, setView] = useStoredState<TableView>(
    'home-stats:table',
    'stores',
    'local'
  );
  const view: TableView = TABLE_VIEWS.includes(storedView)
    ? storedView
    : 'stores';
  const [storeSort, sortStores] = useSort<
    'name' | 'orders' | 'units' | 'netSales' | 'netAfterFees'
  >('netSales');
  const [productSort, sortProducts] = useSort<'name' | 'units' | 'sales'>(
    'units'
  );
  const stats = query.data;
  React.useEffect(() => setHovered(null), [stats]);

  const presetLabel =
    RANGE_PRESETS.find(option => option.preset === preset)?.label ?? '';
  // Custom dates start on the days now on show, or the last thirty.
  const startCustom = () => {
    const today = centralDay();
    const from = stats?.from
      ? centralDay(new Date(stats.from))
      : dayString(addDays(parseDay(today), -29));
    const to = stats?.to
      ? centralDay(
          new Date(Math.min(Date.now(), new Date(stats.to).getTime() - 1))
        )
      : today;
    onChoice({ preset: 'custom', from, to });
  };
  // One end moved past the other brings the other along.
  const setDates = (from: string, to: string, moved: 'from' | 'to') => {
    if (!from || !to) return;
    // A year still being typed, or a day yet to come, is not asked for.
    const today = centralDay();
    if (from < FIRST_DAY || to < FIRST_DAY || from > today || to > today) {
      return;
    }
    onChoice(
      from <= to
        ? { preset: 'custom', from, to }
        : {
            preset: 'custom',
            from: moved === 'from' ? from : to,
            to: moved === 'from' ? from : to,
          }
    );
  };

  const period = (
    <div className="period">
      {choice.preset === 'custom' && (
        <button
          type="button"
          className="text-button"
          onClick={() => onChoice({ preset })}
        >
          Back to {presetLabel.toLowerCase()}
        </button>
      )}
      {choice.preset === 'custom' && (
        <span className="dates">
          <input
            type="date"
            aria-label="First day"
            min={FIRST_DAY}
            max={centralDay()}
            value={choice.from}
            onChange={e => setDates(e.target.value, choice.to, 'from')}
          />
          <span aria-hidden="true">–</span>
          <input
            type="date"
            aria-label="Last day"
            min={FIRST_DAY}
            max={centralDay()}
            value={choice.to}
            onChange={e => setDates(choice.from, e.target.value, 'to')}
          />
        </span>
      )}
      <label className="period-select">
        Period
        <select
          value={choice.preset}
          onChange={e =>
            e.target.value === 'custom'
              ? startCustom()
              : onChoice({ preset: e.target.value as RangePreset })
          }
        >
          {RANGE_PRESETS.map(option => (
            <option key={option.preset} value={option.preset}>
              {option.label}
            </option>
          ))}
          <option value="custom">Custom dates</option>
        </select>
      </label>
    </div>
  );

  if (!stats) {
    return (
      <HomeStatsStyles>
        <div className="header">
          <h2>Sales across all stores</h2>
          {period}
        </div>
        <p className="state">
          {query.isError
            ? 'The sales figures could not be loaded. Reload the page to try again.'
            : 'Loading the sales figures…'}
        </p>
      </HomeStatsStyles>
    );
  }

  const { totals, previous, trend, stores, products, latest } = stats;
  const { money: m } = totals;
  const live = totals.orders - totals.canceledOrders;
  const label =
    stats.preset === 'custom'
      ? 'These dates'
      : RANGE_PRESETS.find(option => option.preset === stats.preset)?.label ??
        '';
  // From the period's first day to its last, or to today while it is
  // still running.
  const first = stats.from ? day(new Date(stats.from)) : '';
  const last = stats.to
    ? day(new Date(Math.min(Date.now(), new Date(stats.to).getTime() - 1)))
    : '';
  const dates = !stats.from
    ? 'Every order to date'
    : first === last
    ? first
    : `${first} – ${last}`;
  const unit = trend.bucket;
  const byHour = trend.bucket === 'hour';
  // What the arrows compare with. Only a single day still going is cut
  // short enough to need saying so.
  const compared = previous
    ? (() => {
        const start = day(new Date(previous.from));
        const end = day(new Date(new Date(previous.to).getTime() - 1));
        const unfinished =
          stats.to !== null && new Date(stats.to).getTime() > Date.now();
        return `Compared with ${start === end ? start : `${start} – ${end}`}${
          unfinished && first === last ? ', up to the same time of day' : ''
        }.`;
      })()
    : null;
  const running = byHour ? runningToday : runningLong;
  const setRunning = byHour ? setRunningToday : setRunningLong;
  // The same points with each figure added to all those before it.
  const addUp = (points: typeof trend.points) => {
    const sum = { orders: 0, units: 0, netSales: 0, stripeFees: 0 };
    return points.map(point => {
      sum.orders += point.orders;
      sum.units += point.units;
      sum.netSales += point.netSales;
      sum.stripeFees += point.stripeFees;
      return { ...point, ...sum };
    });
  };
  const chartPoints = running ? addUp(trend.points) : trend.points;
  // The period before, point for point with this one.
  const beforePoints = (running ? addUp(trend.before) : trend.before).slice(
    0,
    trend.points.length
  );
  const measureLabel =
    MEASURES.find(option => option.measure === measure)?.label ?? '';
  const show = (value: number) =>
    measure === 'netSales' ? money(value) : count(value);
  // An hour still to come has no figures to show.
  const shown =
    hovered !== null && hovered <= trend.through
      ? chartPoints[hovered] ?? null
      : null;
  const shownBefore = hovered !== null ? beforePoints[hovered] ?? null : null;
  const shownLabel = !shown
    ? ''
    : !running
    ? shown.label
    : byHour
    ? `Up to ${shown.label.split(' – ')[1]}`
    : `Through ${
        trend.bucket === 'week'
          ? shown.label.replace('Week', 'week')
          : shown.label
      }`;
  // Narrow the whole section to one bar's day, week or month. An hour is
  // as far in as it goes.
  const zoom = (index: number) => {
    const point = trend.points[index];
    if (!point || byHour || index > trend.through) return;
    const from = parseDay(point.start);
    const to =
      trend.bucket === 'day'
        ? from
        : trend.bucket === 'week'
        ? addDays(from, 6)
        : endOfMonth(from);
    // No further than the period on show, or than today: the first and
    // last bars may be only part of their week or month.
    const first = stats.from ? centralDay(new Date(stats.from)) : point.start;
    const last = centralDay(
      stats.to
        ? new Date(Math.min(Date.now(), new Date(stats.to).getTime() - 1))
        : new Date()
    );
    const start = point.start > first ? point.start : first;
    const end = dayString(to) < last ? dayString(to) : last;
    onChoice({
      preset: 'custom',
      from: start,
      to: end < start ? start : end,
    });
  };
  // Newest first, and only what has happened.
  const dayRows = trend.points
    .map((point, index) => ({ point, index }))
    .filter(row => row.index <= trend.through)
    .reverse();
  const unitTitle = unit.charAt(0).toUpperCase() + unit.slice(1);

  return (
    <HomeStatsStyles className={query.isPreviousData ? 'stale' : ''}>
      <div className="header">
        <h2>
          Sales across all stores
          <span>{dates}</span>
        </h2>
        {period}
      </div>

      <div className="tiles">
        <div className="tile">
          <span className="tile-label">Net sales</span>
          <span className="tile-value">{roundMoney(m.netSales)}</span>
          <span className="tile-detail">
            {roundMoney(m.netAfterFees)} after Stripe fees
          </span>
          <Change
            now={m.netSales}
            before={previous?.netSales}
            show={roundMoney}
          />
        </div>
        <div className="tile">
          <span className="tile-label">Orders</span>
          <span className="tile-value">{count(totals.orders)}</span>
          <span className="tile-detail">
            {live > 0 ? `${money(totals.averageOrder)} average` : 'None placed'}
            {totals.canceledOrders > 0 &&
              ` · ${count(totals.canceledOrders)} canceled`}
          </span>
          <Change now={totals.orders} before={previous?.orders} show={count} />
        </div>
        <div className="tile">
          <span className="tile-label">Items sold</span>
          <span className="tile-value">{count(totals.units)}</span>
          <span className="tile-detail">
            {totals.unitsRemoved > 0
              ? `${count(totals.unitsRemoved)} canceled or returned`
              : totals.units > 0
              ? 'None canceled or returned'
              : 'Nothing sold'}
          </span>
          <Change now={totals.units} before={previous?.units} show={count} />
        </div>
        <div className="tile">
          <span className="tile-label">Refunded</span>
          <span className="tile-value">{roundMoney(m.refunded)}</span>
          <span className="tile-detail">
            {stats.refundedOrders > 0
              ? `On ${count(stats.refundedOrders)} order${
                  stats.refundedOrders === 1 ? '' : 's'
                }`
              : 'No refunds'}
          </span>
          {/* More refunded is not good news, so no green for a rise. */}
          <Change
            now={m.refunded}
            before={previous?.refunded}
            show={roundMoney}
            neutral
          />
        </div>
      </div>
      {compared && <p className="compared">{compared}</p>}

      {totals.orders === 0 ? (
        <p className="state">No orders in this period.</p>
      ) : (
        <div className="columns">
          <div className="card">
            <div className="card-title">
              <h3>
                {measureLabel} by {unit}
              </h3>
              <div
                className="segments"
                role="group"
                aria-label="Figure to chart"
              >
                {MEASURES.map(option => (
                  <button
                    key={option.measure}
                    type="button"
                    className={option.measure === measure ? 'active' : ''}
                    aria-pressed={option.measure === measure}
                    onClick={() => setMeasure(option.measure)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <div className="segments" role="group" aria-label="How to add up">
                <button
                  type="button"
                  className={running ? '' : 'active'}
                  aria-pressed={!running}
                  onClick={() => setRunning(false)}
                >
                  Each {unit}
                </button>
                <button
                  type="button"
                  className={running ? 'active' : ''}
                  aria-pressed={running}
                  onClick={() => setRunning(true)}
                >
                  Running total
                </button>
              </div>
            </div>
            <p className="readout" aria-live="polite">
              {shown ? (
                <>
                  <strong>{shownLabel}</strong>
                  <span>
                    <em>{measureLabel}</em>
                    {show(shown[measure])}
                  </span>
                  {shownBefore && (
                    <span>
                      <em>Period before</em>
                      {show(shownBefore[measure])}
                    </span>
                  )}
                </>
              ) : (
                <span className="hint">
                  Point at {running ? 'the line' : 'a bar'} for its figures
                  {byHour ? '' : `, or click to see that ${unit} alone`}
                </span>
              )}
            </p>
            <TrendChart
              title={`${
                running
                  ? `Running total of ${measureLabel.toLowerCase()}`
                  : measureLabel
              } by ${unit}, ${label.toLowerCase()}${
                beforePoints.length > 1
                  ? ', with the period before as a dashed line'
                  : ''
              }`}
              points={chartPoints}
              line={running}
              lineThrough={trend.through}
              height={260}
              value={point => point[measure]}
              axisLabel={measure === 'netSales' ? shortMoney : v => count(v)}
              whole={measure !== 'netSales'}
              compare={beforePoints.map(point => point[measure])}
              markers={[]}
              hovered={hovered}
              onHover={setHovered}
              onSelect={byHour ? undefined : zoom}
            />
            {beforePoints.length > 1 && (
              <p className="legend">
                <span
                  className={running ? 'key now line' : 'key now'}
                  aria-hidden="true"
                />
                {label}
                <span className="key before" aria-hidden="true" />
                The period before
              </p>
            )}
          </div>

          {/* As tall as the chart beside it, however long the table: a
              long one scrolls inside the card. */}
          <div className="tables">
            <div className="card">
              <div className="card-title">
                <h3>
                  {view === 'stores'
                    ? `${count(stores.length)} ${
                        stores.length === 1 ? 'store' : 'stores'
                      } with orders`
                    : view === 'products'
                    ? stats.productCount > products.length
                      ? `Top ${count(products.length)} of ${count(
                          stats.productCount
                        )} products`
                      : `${count(products.length)} ${
                          products.length === 1 ? 'product' : 'products'
                        } sold`
                    : view === 'orders'
                    ? totals.orders > latest.length
                      ? `Latest ${count(latest.length)} of ${count(
                          totals.orders
                        )} orders`
                      : `${count(latest.length)} ${
                          latest.length === 1 ? 'order' : 'orders'
                        }`
                    : `Sales by ${unit}`}
                </h3>
                {view === 'days' && !byHour && (
                  <button
                    type="button"
                    className="text-button"
                    onClick={() =>
                      downloadCsv(
                        `all-stores-sales-${
                          choice.preset === 'custom'
                            ? `${choice.from}-to-${choice.to}`
                            : choice.preset
                        }`,
                        trendCsv(
                          trend.points.slice(0, trend.through + 1),
                          trend.bucket as TrendBucket
                        )
                      )
                    }
                  >
                    Download CSV
                  </button>
                )}
                <div className="segments" role="group" aria-label="Table">
                  {(
                    [
                      ['stores', 'Stores'],
                      ['products', 'Products'],
                      ['orders', 'Orders'],
                      ['days', `By ${unit}`],
                    ] as [TableView, string][]
                  ).map(([key, text]) => (
                    <button
                      key={key}
                      type="button"
                      className={view === key ? 'active' : ''}
                      aria-pressed={view === key}
                      onClick={() => setView(key)}
                    >
                      {text}
                    </button>
                  ))}
                </div>
              </div>
              <div className="scroll">
                {view === 'stores' && (
                  <table className="stores-table">
                    <thead>
                      <tr>
                        <SortHeader
                          label="Store"
                          column="name"
                          sort={storeSort}
                          onSort={sortStores}
                        />
                        <SortHeader
                          label="Orders"
                          column="orders"
                          sort={storeSort}
                          onSort={sortStores}
                          number
                        />
                        <SortHeader
                          label="Items"
                          column="units"
                          sort={storeSort}
                          onSort={sortStores}
                          number
                        />
                        <SortHeader
                          label="Net sales"
                          column="netSales"
                          sort={storeSort}
                          onSort={sortStores}
                          number
                        />
                        <SortHeader
                          label="After fees"
                          column="netAfterFees"
                          sort={storeSort}
                          onSort={sortStores}
                          number
                        />
                      </tr>
                    </thead>
                    <tbody>
                      {sorted(stores, storeSort).map(store => (
                        <tr
                          key={store.id}
                          className="clickable"
                          onClick={rowLink(`/stores/${store.id}`)}
                        >
                          <th scope="row">
                            <span className="name">
                              <StoreDot
                                openDate={store.openDate}
                                closeDate={store.closeDate}
                              />
                              <Link href={`/stores/${store.id}`}>
                                <a title={store.name}>{store.name}</a>
                              </Link>
                            </span>
                          </th>
                          <td className="number">{count(store.orders)}</td>
                          <td className="number">{count(store.units)}</td>
                          <td className="number">{money(store.netSales)}</td>
                          <td className="number">
                            {money(store.netAfterFees)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                {view === 'products' && (
                  <>
                    <table className="products-table">
                      <thead>
                        <tr>
                          <SortHeader
                            label="Product"
                            column="name"
                            sort={productSort}
                            onSort={sortProducts}
                          />
                          <SortHeader
                            label="Items"
                            column="units"
                            sort={productSort}
                            onSort={sortProducts}
                            number
                          />
                          <SortHeader
                            label="List price sales"
                            column="sales"
                            sort={productSort}
                            onSort={sortProducts}
                            number
                          />
                        </tr>
                      </thead>
                      <tbody>
                        {sorted(products, productSort).map(product => (
                          <tr
                            key={product.id}
                            className="clickable"
                            onClick={rowLink(`/stores/${product.storeId}`)}
                          >
                            <th scope="row">
                              <Link href={`/stores/${product.storeId}`}>
                                <a
                                  title={`${product.name}, ${product.storeName}`}
                                >
                                  {product.name}
                                </a>
                              </Link>
                              <span className="sub">{product.storeName}</span>
                            </th>
                            <td className="number">{count(product.units)}</td>
                            <td className="number">{money(product.sales)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <p className="note">
                      Each store&rsquo;s products are its own. Sales are at list
                      price, before discounts, tax and shipping.
                    </p>
                  </>
                )}

                {view === 'orders' && (
                  <table className="orders-table">
                    <thead>
                      <tr>
                        <th scope="col">Customer</th>
                        <th scope="col">Order</th>
                        <th scope="col">Status</th>
                        <th scope="col" className="number">
                          Total
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {latest.map(order => {
                        const href = `/stores/${order.storeId}?orderId=${order.orderId}`;
                        return (
                          <tr
                            key={`${order.storeId}:${order.orderId}`}
                            className="clickable"
                            onClick={rowLink(href)}
                          >
                            <th scope="row">
                              <Link href={href}>
                                <a
                                  title={`${
                                    order.customer
                                      ? `${order.customer}, order`
                                      : 'Order'
                                  } #${order.orderId} in ${order.storeName}`}
                                >
                                  {/* The customer and their store have the
                                      first column to themselves; the number
                                      sits with the date. An order with no
                                      name on it leads with its number. */}
                                  {order.customer || `#${order.orderId}`}
                                </a>
                              </Link>
                              <span className="sub" title={order.storeName}>
                                {order.storeName}
                              </span>
                            </th>
                            <td>
                              #{order.orderId}
                              <span className="sub">
                                {placed(order.placedAt)}
                              </span>
                            </td>
                            <td>
                              <StatusPill status={order.status} />
                            </td>
                            <td className="number">{money(order.total)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}

                {view === 'days' && (
                  <table className="days-table">
                    <thead>
                      <tr>
                        <th scope="col">{unitTitle}</th>
                        <th scope="col" className="number">
                          Orders
                        </th>
                        <th scope="col" className="number">
                          Items
                        </th>
                        <th scope="col" className="number">
                          Net sales
                        </th>
                        <th scope="col" className="number">
                          After fees
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {dayRows.map(({ point, index }) => (
                        <tr
                          key={point.start}
                          className={byHour ? undefined : 'clickable'}
                          onClick={
                            byHour ? undefined : rowClick(() => zoom(index))
                          }
                        >
                          <th scope="row">
                            {byHour ? (
                              point.label
                            ) : (
                              <button
                                type="button"
                                className="text-button"
                                title={`See this ${unit} alone`}
                                onClick={() => zoom(index)}
                              >
                                {point.label}
                              </button>
                            )}
                          </th>
                          <td className="number">{count(point.orders)}</td>
                          <td className="number">{count(point.units)}</td>
                          <td className="number">{money(point.netSales)}</td>
                          <td className="number">
                            {money(point.netSales - point.stripeFees)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </HomeStatsStyles>
  );
}

const HomeStatsStyles = styled.section`
  margin: 0 0 3rem;
  /* The chart in the green of the Macaport logo. */
  --chart-ink: #0a4e1f;
  --chart-ink-strong: #073716;
  --chart-line: #0d6b2b;
  --chart-area: 0.14;

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
  }

  p {
    margin: 0;
  }

  /* The last period's figures, while the next one's are on their way. */
  &.stale .tiles,
  &.stale .columns {
    opacity: 0.55;
  }

  .header {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    gap: 0.5rem 1.5rem;
    flex-wrap: wrap;

    h2 {
      margin: 0;
      display: flex;
      align-items: baseline;
      gap: 0.25rem 0.75rem;
      flex-wrap: wrap;
      font-size: 1.25rem;
      font-weight: 600;
      color: #111827;

      span {
        font-size: 0.8125rem;
        font-weight: 400;
        color: #6b7280;
        font-variant-numeric: tabular-nums;
      }
    }
  }

  .period {
    display: flex;
    align-items: center;
    gap: 0.5rem 0.875rem;
    flex-wrap: wrap;
    justify-content: flex-end;
  }

  .dates {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    color: #6b7280;

    input {
      padding: 0.25rem 0.375rem;
      font-family: inherit;
      font-size: 0.8125rem;
      color: #111827;
      background-color: #fff;
      border: 1px solid #d1d5db;
      border-radius: 0.25rem;
    }
  }

  /* One solid band of blue, two and a half pixels with the border: the
     app-wide ring is two, which reads as thin on a control this small,
     and three is heavy. */
  .dates input:focus,
  .period-select select:focus {
    border-color: #1c44b9;
    outline: 2px solid transparent;
    box-shadow: 0 0 0 1.5px #1c44b9;
  }

  .text-button {
    padding: 0;
    font: inherit;
    font-size: 0.8125rem;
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

  .period-select {
    margin: 0;
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.8125rem;
    color: #6b7280;
    white-space: nowrap;

    select {
      padding: 0.3125rem 1.75rem 0.3125rem 0.5rem;
      font-size: 0.8125rem;
      color: #111827;
      border: 1px solid #d1d5db;
      border-radius: 0.25rem;
    }
  }

  .state {
    margin: 1rem 0 0;
    padding: 1.5rem 1rem;
    font-size: 0.875rem;
    color: #6b7280;
    text-align: center;
    background-color: #f9fafb;
    border: 1px solid #e5e7eb;
    border-radius: 0.375rem;
  }

  .tiles {
    margin: 0.875rem 0 0;
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 0.75rem;
  }

  .tile {
    padding: 0.875rem 1rem;
    display: flex;
    flex-direction: column;
    min-width: 0;
    background-color: #fff;
    border: 1px solid #d1d5db;
    border-radius: 0.375rem;
  }

  .tile-label {
    font-size: 0.75rem;
    font-weight: 600;
    color: #6b7280;
    text-transform: uppercase;
    letter-spacing: 0.05em;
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
    font-size: 0.8125rem;
    color: #6b7280;
    line-height: 1.35;
  }

  /* The arrow says which way as well as the color does. */
  .change {
    margin: 0.5rem 0 0;
    display: inline-flex;
    align-items: center;
    gap: 0.1875rem;
    font-size: 0.75rem;
    font-weight: 600;
    color: #6b7280;
    font-variant-numeric: tabular-nums;

    svg {
      height: 0.8125rem;
      width: 0.8125rem;
    }

    &.up {
      color: #047857;
    }

    &.down {
      color: #b91c1c;
    }

    /* The earlier figure is a fact, not good or bad news. */
    .from {
      font-weight: 500;
      color: #6b7280;
    }
  }

  .compared {
    margin: 0.5rem 0 0;
    font-size: 0.75rem;
    color: #6b7280;
  }

  .columns {
    margin: 0.875rem 0 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 0.75rem;
  }

  /* Takes no height of its own, so the chart sets the row's and the card
     of tables fills it. */
  .tables {
    position: relative;
    min-width: 0;

    .card {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
    }
  }

  .scroll {
    margin: 0.625rem 0 0.125rem;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    border: 1px solid #d1d5db;
    border-radius: 0.3125rem;
  }

  .card {
    padding: 0.875rem 1rem 0.75rem;
    min-width: 0;
    background-color: #fff;
    border: 1px solid #d1d5db;
    border-radius: 0.375rem;
  }

  .card-title {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-wrap: wrap;
    min-height: 1.875rem;

    h3 {
      margin: 0 auto 0 0;
      font-size: 0.8125rem;
      font-weight: 600;
      color: #111827;
    }
  }

  /* Always there, so the chart below never moves. */
  .readout {
    margin: 0.5rem 0 0.375rem;
    padding: 0 0.5rem;
    display: flex;
    align-items: center;
    gap: 0.75rem;
    height: 1.875rem;
    overflow: hidden;
    font-size: 0.8125rem;
    color: #111827;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
    background-color: #f9fafb;
    border: 1px solid #e5e7eb;
    border-radius: 0.3125rem;

    strong {
      margin-right: auto;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      font-weight: 600;
    }

    > span {
      flex-shrink: 0;
    }

    em {
      margin-right: 0.3125rem;
      font-size: 0.75rem;
      font-style: normal;
      color: #6b7280;
    }

    .hint {
      color: #9ca3af;
    }
  }

  .legend {
    margin: 0.375rem 0 0;
    display: flex;
    align-items: center;
    gap: 0.375rem;
    font-size: 0.75rem;
    color: #6b7280;

    .key {
      width: 1rem;
      border-top: 2px solid var(--chart-ink);

      &.line {
        border-top-color: var(--chart-line);
      }

      &.before {
        margin-left: 0.625rem;
        border-top: 2px dashed #9ca3af;
      }
    }
  }

  .name {
    display: flex;
    align-items: center;
    gap: 0.4375rem;
    min-width: 0;

    .status {
      flex-shrink: 0;
    }

    a {
      flex: 1;
      min-width: 0;
    }
  }

  .segments {
    display: inline-flex;
    border: 1px solid #d1d5db;
    border-radius: 0.3125rem;
    overflow: hidden;

    button {
      padding: 0.3125rem 0.5625rem;
      white-space: nowrap;
      font-family: inherit;
      font-size: 0.75rem;
      font-weight: 500;
      color: #374151;
      background-color: #fff;
      border: none;
      border-right: 1px solid #d1d5db;
      cursor: pointer;

      &:last-child {
        border-right: none;
      }

      &:hover:not(.active) {
        background-color: #eceef1;
      }

      &:focus-visible {
        outline: 2px solid #1c44b9;
        outline-offset: -2px;
      }

      &.active {
        font-weight: 600;
        color: #111827;
        background-color: #e5e7eb;
      }
    }
  }

  table {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
    font-variant-numeric: tabular-nums;
  }

  th,
  td {
    padding: 0.4375rem 0.5rem;
    font-size: 0.8125rem;
    font-weight: 400;
    color: #111827;
    text-align: left;
    white-space: nowrap;
  }

  th:first-child {
    padding-left: 0.75rem;
  }

  th:last-child,
  td:last-child {
    padding-right: 0.75rem;
  }

  thead th {
    font-size: 0.6875rem;
    font-weight: 600;
    color: #6b7280;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    /* Stays put while the rows scroll under it. A border would scroll
       away with them, so the rule under it is a shadow. */
    position: sticky;
    top: 0;
    z-index: 1;
    background-color: #f3f4f6;
    box-shadow: inset 0 -1px 0 #d1d5db;
  }

  tbody th,
  tbody td {
    padding-top: 0.5rem;
    padding-bottom: 0.5rem;
    vertical-align: middle;
  }

  /* A rule between rows, and every other row tinted, to follow a row
     across to its figures. */
  tbody tr + tr th,
  tbody tr + tr td {
    border-top: 1px solid #e5e7eb;
  }

  tbody tr:nth-child(even) {
    background-color: #f9fafb;
  }

  /* The whole row is the link, so the whole row answers the pointer. */
  tbody tr.clickable {
    cursor: pointer;

    &:hover {
      background-color: #f0f2f5;
    }
  }

  .number {
    text-align: right;
  }

  .stores-table,
  .days-table {
    thead .number:nth-child(2),
    thead .number:nth-child(3) {
      width: 4rem;
    }

    thead .number:nth-child(4) {
      width: 5.75rem;
    }

    thead .number:nth-child(5) {
      width: 6.25rem;
    }
  }

  .products-table {
    thead .number:nth-child(2) {
      width: 4.75rem;
    }

    thead .number:nth-child(3) {
      width: 9.25rem;
    }
  }

  .orders-table {
    thead th:nth-child(2) {
      width: 7.5rem;
    }

    thead th:nth-child(3) {
      width: 7.75rem;
    }

    thead th:nth-child(4) {
      width: 5.25rem;
    }
  }

  .pill {
    padding: 0.0625rem 0.4375rem;
    display: inline-block;
    font-size: 0.6875rem;
    font-weight: 600;
    line-height: 1.5;
    color: #374151;
    background-color: #e5e7eb;
    border: 1px solid rgba(0, 0, 0, 0.1);
    border-radius: 0.25rem;

    &.unfulfilled {
      color: ${colors.unfulfilled.color};
      background-color: ${colors.unfulfilled.backgroundColor};
    }

    &.printed {
      color: ${colors.printed.color};
      background-color: ${colors.printed.backgroundColor};
    }

    &.fulfilled {
      color: ${colors.fulfilled.color};
      background-color: ${colors.fulfilled.backgroundColor};
    }

    &.partiallyshipped {
      color: ${colors.partiallyShipped.color};
      background-color: ${colors.partiallyShipped.backgroundColor};
    }

    &.shipped {
      color: ${colors.shipped.color};
      background-color: ${colors.shipped.backgroundColor};
    }

    &.canceled {
      color: ${colors.canceled.color};
      background-color: ${colors.canceled.backgroundColor};
    }
  }

  .days-table tbody th .text-button {
    font-weight: 500;
    color: #111827;

    &:hover {
      text-decoration: none;
    }
  }

  /* The heading is the control: the arrow shows only on the column the
     table is in order of, or the one pointed at. */
  .sort {
    padding: 0;
    display: inline-flex;
    align-items: center;
    gap: 0.0625rem;
    font: inherit;
    color: inherit;
    text-transform: inherit;
    letter-spacing: inherit;
    background: none;
    border: none;
    cursor: pointer;

    svg {
      margin-right: -0.1875rem;
      height: 0.75rem;
      width: 0.75rem;
      opacity: 0;
    }

    &.active {
      color: #111827;
    }

    &.active svg,
    &:hover svg {
      opacity: 1;
    }

    &:focus-visible {
      outline: 2px solid #1c44b9;
      outline-offset: 2px;
    }
  }

  .sub {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: 0.75rem;
    color: #6b7280;
  }

  .note {
    padding: 0.5rem 0.75rem;
    font-size: 0.75rem;
    border-top: 1px solid #e5e7eb;
    color: #6b7280;
    line-height: 1.4;
  }

  tbody th a {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    font-weight: 500;
    color: #111827;
    text-decoration: none;

    /* The row's own highlight says it can be clicked. */
    &:hover {
      text-decoration: none;
    }

    &:focus-visible {
      outline: 2px solid #1c44b9;
      outline-offset: 2px;
    }
  }

  @media (max-width: 900px) {
    .tiles {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .columns {
      grid-template-columns: minmax(0, 1fr);
    }

    .tables .card {
      position: static;
    }

    .scroll {
      max-height: 20rem;
    }
  }
`;
