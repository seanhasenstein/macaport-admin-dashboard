import React from 'react';
import styled from 'styled-components';
import { Order } from '../../interfaces';
import TrendChart, { shortMoney } from '../common/TrendChart';
import { CsvButton } from './PanelToolbar';
import useStoredState from '../../hooks/useStoredState';
import { downloadCsv } from '../../utils/downloadCsv';
import {
  salesTrend,
  TrendBucket,
  trendBucketStart,
  trendCsv,
} from '../../utils/storeStats';

type Props = {
  // The orders in the selected period.
  orders: Order[];
  // When the store opened and, unless it is permanent, closes: marked on the
  // chart where they fall inside it.
  openDate?: string;
  closeDate?: string | null;
  // The name the CSV is saved under, without the extension.
  fileName: string;
  // Stretch the chart to start when the store opened and run to when it
  // closed (or today), not only from the first order to the last.
  coverStoreDates: boolean;
  // Where this store's choices on the tab are remembered.
  storageKey: string;
};

type Measure = 'netSales' | 'orders' | 'units';

const MEASURES: { measure: Measure; label: string }[] = [
  { measure: 'netSales', label: 'Net sales' },
  { measure: 'orders', label: 'Orders' },
  { measure: 'units', label: 'Items' },
];

// More bars than this are too thin to read or point at.
const MAX_BARS = 120;

const BUCKETS: { bucket: TrendBucket; label: string }[] = [
  { bucket: 'day', label: 'Daily' },
  { bucket: 'week', label: 'Weekly' },
  { bucket: 'month', label: 'Monthly' },
];

const dollars = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
});

function money(cents: number) {
  return dollars.format(cents / 100);
}

function count(value: number) {
  return value.toLocaleString('en-US');
}

export default function StoreTrendsPanel({
  orders,
  openDate,
  closeDate,
  fileName,
  coverStoreDates,
  storageKey,
}: Props) {
  const [measure, setMeasure] = useStoredState<Measure>(
    `${storageKey}:trends:measure`,
    'netSales'
  );
  // Each period on its own, or everything up to and including it.
  const [running, setRunning] = useStoredState(
    `${storageKey}:trends:running`,
    false
  );
  const [chosen, setChosen] = useStoredState<TrendBucket | 'auto'>(
    `${storageKey}:trends:bucket`,
    'auto'
  );
  // A store still open, or one with no close date, runs to today.
  const range = React.useMemo(() => {
    if (!coverStoreDates) return undefined;
    const now = new Date();
    const close = closeDate ? new Date(closeDate) : now;
    return { from: openDate, to: close < now ? close : now };
  }, [coverStoreDates, openDate, closeDate]);
  const [hovered, setHovered] = React.useState<number | null>(null);

  // How many bars each size would draw, to rule out the unreadable ones.
  const sizes = React.useMemo(
    () =>
      BUCKETS.map(option => ({
        ...option,
        bars: salesTrend(orders, option.bucket, range).points.length,
      })),
    [orders, range]
  );
  const allowed =
    chosen !== 'auto' &&
    (sizes.find(s => s.bucket === chosen)?.bars ?? 0) <= MAX_BARS;
  const trend = React.useMemo(
    () =>
      salesTrend(orders, allowed ? (chosen as TrendBucket) : undefined, range),
    [orders, allowed, chosen, range]
  );
  const { points } = trend;

  React.useEffect(() => setHovered(null), [trend]);

  if (points.length === 0) {
    return (
      <StoreTrendsPanelStyles>
        <p className="none">No orders in this period.</p>
      </StoreTrendsPanelStyles>
    );
  }

  const unit =
    trend.bucket === 'day' ? 'day' : trend.bucket === 'week' ? 'week' : 'month';
  const best = points.reduce((a, b) => (b[measure] > a[measure] ? b : a));
  const show = (value: number) =>
    measure === 'netSales' ? money(value) : count(value);
  const measureLabel =
    MEASURES.find(option => option.measure === measure)?.label ?? '';
  const opened = openDate ? trendBucketStart(openDate, trend.bucket) : null;
  const closed = closeDate ? trendBucketStart(closeDate, trend.bucket) : null;
  const closeWord =
    closeDate && new Date(closeDate) > new Date() ? 'Closes' : 'Closed';
  // Both dates in the same bar share one label, so the two words are not
  // drawn on top of each other.
  const markers =
    opened !== null && opened === closed
      ? [{ start: opened, label: `Opened · ${closeWord}` }]
      : [
          ...(opened !== null ? [{ start: opened, label: 'Opened' }] : []),
          ...(closed !== null ? [{ start: closed, label: closeWord }] : []),
        ];
  const busy = points.filter(p => p.orders > 0).length;
  // The same points with each figure added to all those before it.
  const sum = { orders: 0, units: 0, netSales: 0, stripeFees: 0 };
  const runningPoints = points.map(point => {
    sum.orders += point.orders;
    sum.units += point.units;
    sum.netSales += point.netSales;
    sum.stripeFees += point.stripeFees;
    return { ...point, ...sum };
  });
  const chartPoints = running ? runningPoints : points;
  const shown = hovered !== null ? chartPoints[hovered] ?? null : null;
  const total = points.reduce(
    (sum, p) => ({
      orders: sum.orders + p.orders,
      units: sum.units + p.units,
      netSales: sum.netSales + p.netSales,
      stripeFees: sum.stripeFees + p.stripeFees,
    }),
    { orders: 0, units: 0, netSales: 0, stripeFees: 0 }
  );

  return (
    <StoreTrendsPanelStyles>
      <div className="controls">
        <div className="segments" role="group" aria-label="Figure to chart">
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
        <div
          className="segments sizes"
          role="group"
          aria-label="Group orders by"
        >
          {sizes.map(option => (
            <button
              key={option.bucket}
              type="button"
              className={option.bucket === trend.bucket ? 'active' : ''}
              aria-pressed={option.bucket === trend.bucket}
              disabled={option.bars > MAX_BARS}
              title={
                option.bars > MAX_BARS
                  ? 'Too many bars to read over this period'
                  : undefined
              }
              onClick={() => setChosen(option.bucket)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      <dl className="headline">
        <div>
          <dt>{measureLabel}</dt>
          <dd>
            {show(total[measure])}
            {measure === 'netSales' && (
              <span className="after-fees">
                {money(total.netSales - total.stripeFees)} after fees
              </span>
            )}
          </dd>
        </div>
        <div>
          <dt>Average per {unit}</dt>
          <dd>
            {measure === 'netSales'
              ? money(Math.round(total.netSales / points.length))
              : (total[measure] / points.length).toLocaleString('en-US', {
                  maximumFractionDigits: 1,
                })}
          </dd>
        </div>
        <div>
          <dt>Best {unit}</dt>
          <dd>
            {best[measure] > 0 ? show(best[measure]) : '–'}
            {best[measure] > 0 && <span>{best.label}</span>}
          </dd>
        </div>
        <div>
          <dt>With orders</dt>
          <dd>
            {count(busy)} of {count(points.length)}
            <span>{unit}s</span>
          </dd>
        </div>
      </dl>

      <div className="chart-card">
        <div className="chart-header">
          <div className="chart-title">
            <h4>
              {running
                ? `Running total of ${measureLabel.toLowerCase()}`
                : `${measureLabel} by ${unit}`}
            </h4>
            {/* What the chart covers, from its first bar to its last. */}
            <p>
              {points[0].label.replace(/^Week of /, '')}
              {points.length > 1 &&
                ` – ${points[points.length - 1].label.replace(
                  /^Week of /,
                  ''
                )}`}
              <span>
                {count(points.length)} {unit}
                {points.length === 1 ? '' : 's'}
              </span>
            </p>
          </div>
          <p className="readout" aria-live="polite">
            {shown ? (
              <>
                <strong>
                  {running ? 'Through ' : ''}
                  {shown.label.replace(
                    /^Week of/,
                    running ? 'week of' : 'Week of'
                  )}
                </strong>
                <span>
                  <em>Net sales</em>
                  {money(shown.netSales)}
                </span>
                <span>
                  <em>After fees</em>
                  {money(shown.netSales - shown.stripeFees)}
                </span>
                <span>
                  <em>Orders</em>
                  {count(shown.orders)}
                </span>
                <span>
                  <em>Items</em>
                  {count(shown.units)}
                </span>
              </>
            ) : (
              <span className="hint">
                Point at {running ? 'the line' : 'a bar'} for its figures
              </span>
            )}
          </p>
        </div>
        <TrendChart
          title={`${
            running
              ? `Running total of ${measureLabel.toLowerCase()} by ${unit}`
              : `${measureLabel} by ${unit}`
          }. The same figures are in the table below.`}
          points={chartPoints}
          line={running}
          value={p => p[measure]}
          axisLabel={measure === 'netSales' ? shortMoney : v => count(v)}
          whole={measure !== 'netSales'}
          markers={markers}
          hovered={hovered}
          onHover={setHovered}
        />
      </div>

      <p className="note">
        <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path
            fillRule="evenodd"
            clipRule="evenodd"
            d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a.75.75 0 000 1.5h.253a.25.25 0 01.244.304l-.459 2.066A1.75 1.75 0 0010.747 15H11a.75.75 0 000-1.5h-.253a.25.25 0 01-.244-.304l.459-2.066A1.75 1.75 0 009.253 9H9z"
          />
        </svg>
        <span>
          {unit === 'day' ? 'Days' : unit === 'week' ? 'Weeks' : 'Months'} are
          in Central time{unit === 'week' ? ' and start on Sunday' : ''}. Net
          sales are what cards were charged less refunds, before Stripe fees
          (2.9% + 30¢ on each order). A refund counts against the {unit} its
          order was placed.
        </span>
      </p>

      <div className="table-header">
        <h4>Every {unit}, most recent first</h4>
        <CsvButton
          onClick={() =>
            downloadCsv(
              `${fileName}-by-${unit}`,
              trendCsv(points, trend.bucket)
            )
          }
          title={`Orders, items, net sales and Stripe fees for every ${unit} in this period`}
        />
      </div>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">
                {unit === 'day' ? 'Day' : unit === 'week' ? 'Week' : 'Month'}
              </th>
              <th scope="col">Orders</th>
              <th scope="col">Items</th>
              <th scope="col">Net sales</th>
              <th scope="col">After fees</th>
            </tr>
          </thead>
          <tbody>
            {[...points].reverse().map(point => (
              <tr
                key={point.start}
                className={point.orders === 0 ? 'quiet' : ''}
              >
                <th scope="row">{point.label}</th>
                <td>{count(point.orders)}</td>
                <td>{count(point.units)}</td>
                <td>{money(point.netSales)}</td>
                <td>{money(point.netSales - point.stripeFees)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {/* Its own table so it can pin to the bottom of the sidebar with a
          little room under it. The columns are fixed widths, so they line
          up with the ones above. */}
      <div className="table-total">
        <table>
          <tfoot>
            <tr>
              <th scope="row">Total</th>
              <td>{count(total.orders)}</td>
              <td>{count(total.units)}</td>
              <td>{money(total.netSales)}</td>
              <td>{money(total.netSales - total.stripeFees)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </StoreTrendsPanelStyles>
  );
}

const StoreTrendsPanelStyles = styled.div`
  padding: 1.25rem 1.75rem 0;

  p {
    margin: 0;
  }

  .none {
    font-size: 0.875rem;
    color: #6b7280;
  }

  .sizes {
    margin-left: auto;
  }

  .controls {
    display: flex;
    justify-content: flex-start;
    align-items: center;
    gap: 0.625rem;
    flex-wrap: wrap;
  }

  .segments {
    display: inline-flex;
    border: 1px solid #d1d5db;
    border-radius: 0.3125rem;
    overflow: hidden;

    button {
      padding: 0.375rem 0.5625rem;
      white-space: nowrap;
      font-family: inherit;
      font-size: 0.8125rem;
      font-weight: 500;
      color: #374151;
      background-color: #fff;
      border: none;
      border-right: 1px solid #d1d5db;
      cursor: pointer;

      &:last-child {
        border-right: none;
      }

      &:hover:not(:disabled):not(.active) {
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

      &:disabled {
        color: #9ca3af;
        background-color: #f9fafb;
        cursor: default;
      }
    }
  }

  .headline {
    margin: 1rem 0 0;
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    background-color: #fff;
    border: 1px solid #d1d5db;
    border-radius: 0.375rem;

    div {
      padding: 0.625rem 0.875rem 0.6875rem;
      min-width: 0;
      border-left: 1px solid #d1d5db;

      &:first-child {
        border-left: none;
      }
    }

    dt {
      font-size: 0.6875rem;
      font-weight: 600;
      color: #6b7280;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }

    dd {
      margin: 0.3125rem 0 0;
      font-size: 1.0625rem;
      font-weight: 700;
      color: #111827;
      line-height: 1.2;
      font-variant-numeric: tabular-nums;

      span {
        display: block;
        margin: 0.125rem 0 0;
        font-size: 0.75rem;
        font-weight: 400;
        color: #6b7280;
      }

      .after-fees {
        white-space: nowrap;
      }
    }
  }

  .chart-card {
    margin: 1rem 0 0;
    padding: 0.875rem 1rem 0.5rem;
    background-color: #fff;
    border: 1px solid #d1d5db;
    border-radius: 0.375rem;
  }

  /* The title, then a row of its own for the figures of the bar or point
     under the pointer. The row is always there, so the chart below never
     moves. */
  .chart-header {
    h4 {
      margin: 0;
      font-size: 0.8125rem;
      font-weight: 600;
      color: #111827;
    }
  }

  /* The chart's name to the left, the dates it covers to the right. */
  .chart-title {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 1rem;

    p {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      font-size: 0.75rem;
      color: #6b7280;
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
    }

    span {
      margin-left: 0.5rem;
      color: #9ca3af;
    }
  }

  .readout {
    margin: 0.5rem 0 0;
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

    /* The date gives way before a figure does. */
    strong {
      margin-right: auto;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      font-weight: 600;
      color: #111827;
    }

    > span {
      flex-shrink: 0;
    }

    /* What each figure is, quieter than the figure. */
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

  .table-header {
    margin: 1.5rem 0 0.5rem;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 1rem;

    h4 {
      margin: 0;
      font-size: 0.8125rem;
      font-weight: 600;
      color: #374151;
    }
  }

  .note {
    margin: 0.75rem 0 0;
    display: flex;
    align-items: flex-start;
    gap: 0.375rem;
    font-size: 0.75rem;
    color: #6b7280;
    line-height: 1.5;

    svg {
      flex-shrink: 0;
      margin-top: 0.125rem;
      height: 0.875rem;
      width: 0.875rem;
      color: #9ca3af;
    }
  }

  .table-scroll {
    /* The table scrolls with the tab, not inside a box of its own: its
       heading pins under the sidebar's header and its total to the bottom of
       the sidebar, so both are on screen whenever any of it is. */
    background-color: #fff;
    border: 1px solid #d1d5db;
    border-bottom: none;
    border-radius: 0.375rem 0.375rem 0 0;
  }

  .table-total {
    position: sticky;
    bottom: 0;
    padding: 0 0 0.625rem;
    /* The sidebar's own background, so rows do not show under the total. */
    background-color: #f9fafb;

    table {
      border: 1px solid #d1d5db;
      border-top: none;
      border-radius: 0 0 0.375rem 0.375rem;
    }
  }

  table {
    width: 100%;
    border-collapse: separate;
    border-spacing: 0;
    font-variant-numeric: tabular-nums;
  }

  th,
  td {
    padding: 0.4375rem 1rem;
    font-size: 0.8125rem;
    font-weight: 400;
    color: #111827;
    text-align: right;
    white-space: nowrap;
    border-bottom: 1px solid #d1d5db;
  }

  th:first-child {
    text-align: left;
  }

  td {
    width: 6.5rem;
  }

  thead th:first-child {
    border-top-left-radius: 0.375rem;
  }

  thead th:last-child {
    border-top-right-radius: 0.375rem;
  }

  tfoot th {
    border-bottom-left-radius: 0.375rem;
  }

  tfoot td:last-child {
    border-bottom-right-radius: 0.375rem;
  }

  thead th {
    position: sticky;
    top: var(--panel-header-height, 0px);
    font-size: 0.6875rem;
    font-weight: 600;
    color: #6b7280;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    background-color: #eceef1;
    border-bottom: 1px solid #9ca3af;
  }

  tbody tr:nth-child(even) th,
  tbody tr:nth-child(even) td {
    background-color: #f4f5f7;
  }

  tr.quiet th,
  tr.quiet td {
    color: #9ca3af;
  }

  tfoot th,
  tfoot td {
    font-weight: 600;
    background-color: #eceef1;
    border-top: 1px solid #9ca3af;
    border-bottom: none;
  }
`;
