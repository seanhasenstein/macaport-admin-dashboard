import React from 'react';
import styled from 'styled-components';

import { colors } from '../../constants/colors';
import { StoresTableStore } from '../../interfaces';
import { getStoreStatus } from '../../utils';

// One kind of work still to do on orders.
export type WorkKind =
  | 'toFulfill'
  | 'toShip'
  | 'partial'
  | 'backordered'
  | 'refunds';

const KINDS: {
  kind: WorkKind;
  label: string;
  // The color the stores table gives the same orders, and the pale one
  // that goes behind it.
  color: string;
  tint: string;
  // A shade of the color dark enough to read as text.
  ink: string;
  count: (store: StoresTableStore) => number;
}[] = [
  {
    kind: 'toFulfill',
    label: 'Unfulfilled',
    color: colors.unfulfilled.dot,
    tint: '#fef2f2',
    ink: '#991b1b',
    count: store =>
      store.ordersStatusTotals.unfulfilled + store.ordersStatusTotals.printed,
  },
  {
    kind: 'toShip',
    label: 'Ready to ship',
    color: colors.fulfilled.dot,
    tint: '#fefce8',
    ink: '#854d0e',
    count: store => store.ordersStatusTotals.fulfilled,
  },
  {
    kind: 'partial',
    label: 'Partially shipped',
    color: colors.partiallyShipped.color,
    tint: '#fdf4ff',
    ink: '#86198f',
    count: store => store.ordersStatusTotals.partiallyShipped,
  },
  {
    kind: 'backordered',
    label: 'Backordered',
    color: '#6366f1',
    tint: '#eef2ff',
    ink: '#3730a3',
    // Old cached rows have no figure for it.
    count: store => store.backordered ?? 0,
  },
  {
    kind: 'refunds',
    label: 'Refunds to finish',
    color: '#d97706',
    tint: '#fffbeb',
    ink: '#92400e',
    count: store => store.refundsToFinish,
  },
];

export function workCount(store: StoresTableStore, kind: WorkKind) {
  return KINDS.find(option => option.kind === kind)?.count(store) ?? 0;
}

// What goes beside the heading of the table of stores. On the right, how
// many stores it lists. With a filter on, the kind of work as a tag in its
// color next to the heading: clicking it takes the filter off.
export function WorkFilter({
  kind,
  shown,
  of,
  onClear,
}: {
  kind: WorkKind | null;
  // How many stores the table is showing, out of how many.
  shown: number;
  of: number;
  onClear: () => void;
}) {
  const option = KINDS.find(each => each.kind === kind);
  return (
    <WorkFilterStyles>
      {option && (
        <button
          type="button"
          className="tag"
          style={
            {
              '--kind-color': option.color,
              '--kind-tint': option.tint,
              '--kind-ink': option.ink,
            } as React.CSSProperties
          }
          aria-label={`${option.label}: remove this filter`}
          title="Remove this filter"
          onClick={onClear}
        >
          <span className="swatch" aria-hidden="true" />
          {option.label}
          <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
            <path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z" />
          </svg>
        </button>
      )}
      <span className="right">
        <span className="shown">
          {option ? (
            <>
              Showing <strong>{count(shown)}</strong> of{' '}
              <strong>{count(of)}</strong> stores
            </>
          ) : (
            <>
              <strong>{count(of)}</strong> {of === 1 ? 'store' : 'stores'}
            </>
          )}
        </span>
        {option && (
          <button type="button" className="clear-filter" onClick={onClear}>
            Clear filter
          </button>
        )}
      </span>
    </WorkFilterStyles>
  );
}

const WorkFilterStyles = styled.span`
  flex: 1;
  display: flex;
  align-items: center;
  gap: 0.5rem 0.75rem;
  flex-wrap: wrap;

  .tag {
    padding: 0.1875rem 0.4375rem 0.1875rem 0.625rem;
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    font-family: inherit;
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--kind-ink);
    background-color: var(--kind-tint);
    border: 1px solid var(--kind-color);
    border-radius: 9999px;
    cursor: pointer;

    svg {
      height: 0.875rem;
      width: 0.875rem;
      opacity: 0.65;
    }

    /* A firmer outline and cross, and nothing more. */
    &:hover {
      box-shadow: 0 0 0 1px var(--kind-color);

      svg {
        opacity: 1;
      }
    }

    &:focus-visible {
      outline: 2px solid #1c44b9;
      outline-offset: 2px;
    }
  }

  .swatch {
    height: 0.5rem;
    width: 0.5rem;
    background-color: var(--kind-color);
    border-radius: 9999px;
  }

  /* At the far end of the row, so the heading is not the only thing on
     it. */
  .right {
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    gap: 0.75rem;
  }

  .shown {
    font-size: 0.8125rem;
    color: #6b7280;
    font-variant-numeric: tabular-nums;

    strong {
      font-weight: 600;
      color: #111827;
    }
  }

  /* A text link like the others on the page, set off from the count by
     a rule. */
  .clear-filter {
    padding: 0 0 0 0.75rem;
    font-family: inherit;
    font-size: 0.8125rem;
    font-weight: 500;
    line-height: 1.25;
    color: #1c44b9;
    background: none;
    border: none;
    border-left: 1px solid #d1d5db;
    border-radius: 0;
    cursor: pointer;

    &:hover {
      text-decoration: underline;
    }

    &:focus-visible {
      outline: 2px solid #1c44b9;
      outline-offset: 2px;
    }
  }
`;

function count(value: number) {
  return value.toLocaleString('en-US');
}

type Props = {
  // Every store on the homepage: all the open and upcoming ones, and any
  // closed one with an order or a refund left to finish.
  stores: StoresTableStore[];
  // The kind the table below is narrowed to, if any.
  selected: WorkKind | null;
  onSelect: (kind: WorkKind | null) => void;
};

// The orders still to be dealt with across every store, above the table of
// the stores they are in. With none left, it says so.
export default function WorkToDo({ stores, selected, onSelect }: Props) {
  const totals = KINDS.map(option => {
    const mine = stores.filter(store => option.count(store) > 0);
    const add = (some: StoresTableStore[]) =>
      some.reduce((sum, store) => sum + option.count(store), 0);
    return {
      ...option,
      total: add(mine),
      stores: mine.length,
      // A closed store takes no more orders, so its customers are only
      // waiting: these come first.
      closed: add(
        mine.filter(
          store => getStoreStatus(store.openDate, store.closeDate) === 'closed'
        )
      ),
    };
  });
  // Escape puts the whole table back.
  React.useEffect(() => {
    if (!selected) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      // Escape in a field, a menu or a dialog is for that, not for this.
      const target = event.target as HTMLElement | null;
      if (
        target?.closest?.(
          'input, select, textarea, [role="dialog"], [role="menu"]'
        )
      ) {
        return;
      }
      onSelect(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, onSelect]);
  const caughtUp = totals.every(option => option.total === 0);
  const toPrint = stores.reduce(
    (sum, store) => sum + store.ordersStatusTotals.unfulfilled,
    0
  );

  return (
    <WorkToDoStyles aria-label="Work to do">
      <h2>Work to do</h2>
      {caughtUp ? (
        <p className="caught-up">
          <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
            <path
              fillRule="evenodd"
              clipRule="evenodd"
              d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.857-9.809a.75.75 0 00-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 10-1.06 1.061l2.5 2.5a.75.75 0 001.137-.089l4-5.5z"
            />
          </svg>
          <span>
            <strong>All caught up.</strong> No orders to fulfill or ship, and no
            refunds to finish.
          </span>
        </p>
      ) : (
        <div className="kinds">
          {totals.map(option => {
            const none = option.total === 0;
            const active = selected === option.kind;
            const detail = none
              ? 'Nothing waiting'
              : `In ${count(option.stores)} ${
                  option.stores === 1 ? 'store' : 'stores'
                }${
                  option.kind === 'toFulfill'
                    ? ` · ${
                        toPrint > 0
                          ? `${count(toPrint)} still to print`
                          : 'all printed'
                      }`
                    : ''
                }`;
            return (
              <button
                key={option.kind}
                type="button"
                className={active ? 'kind active' : none ? 'kind none' : 'kind'}
                style={
                  {
                    '--kind-color': option.color,
                    '--kind-tint': option.tint,
                    '--kind-ink': option.ink,
                  } as React.CSSProperties
                }
                // Nothing to narrow the table to.
                disabled={none}
                aria-pressed={none ? undefined : active}
                title={
                  none
                    ? undefined
                    : active
                    ? 'Clear this filter'
                    : 'Show only the stores these are in'
                }
                onClick={() => onSelect(active ? null : option.kind)}
              >
                <span className="kind-label">
                  <span
                    className="swatch"
                    style={{ backgroundColor: none ? '#d1d5db' : option.color }}
                    aria-hidden="true"
                  />
                  <span className="kind-name">{option.label}</span>
                  {active && (
                    <svg
                      className="clear"
                      viewBox="0 0 20 20"
                      fill="currentColor"
                      aria-hidden="true"
                    >
                      <path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z" />
                    </svg>
                  )}
                </span>
                <span className="kind-value">{count(option.total)}</span>
                <span className="kind-detail">{detail}</span>
                {!none && (
                  <span
                    className={
                      option.closed > 0 ? 'kind-closed some' : 'kind-closed'
                    }
                  >
                    {option.closed === 0
                      ? 'None from closed stores'
                      : option.closed === option.total
                      ? option.total === 1
                        ? 'From a closed store'
                        : 'All from closed stores'
                      : `${count(option.closed)} from closed stores`}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </WorkToDoStyles>
  );
}

const WorkToDoStyles = styled.section`
  margin: 0 0 2.5rem;

  h2 {
    margin: 0 0 0.875rem;
    font-size: 1.25rem;
    font-weight: 600;
    color: #111827;
  }

  .kinds {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 0.75rem;
  }

  .kind {
    padding: 0.875rem 1rem;
    display: flex;
    flex-direction: column;
    min-width: 0;
    font-family: inherit;
    text-align: left;
    background-color: #fff;
    border: 1px solid #d1d5db;
    border-radius: 0.375rem;
    cursor: pointer;

    &:hover:not(:disabled):not(.active) {
      background-color: #f9fafb;
      border-color: #9ca3af;
    }

    &:focus-visible {
      outline: 2px solid #1c44b9;
      outline-offset: 2px;
    }

    /* Picked: in the color of its orders. */
    &.active {
      background-color: var(--kind-tint);
      border-color: var(--kind-color);
      box-shadow: inset 0 0 0 1px var(--kind-color);
    }

    &.none {
      cursor: default;

      .kind-value {
        color: #9ca3af;
      }
    }
  }

  .kind-label {
    display: flex;
    align-items: center;
    gap: 0.4375rem;
    font-size: 0.75rem;
    font-weight: 600;
    color: #6b7280;
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }

  /* A cross in the corner of the picked one, in its color. Small enough
     to sit on the label's line beside the longest label. */
  .clear {
    margin: -0.125rem -0.25rem -0.125rem auto;
    flex-shrink: 0;
    height: 1.125rem;
    width: 1.125rem;
    padding: 0.125rem;
    color: var(--kind-ink);
    opacity: 0.6;
  }

  /* Only the cross darkens. */
  .kind:hover .clear {
    opacity: 1;
  }

  .kind-closed {
    margin-top: 0.125rem;
    font-size: 0.8125rem;
    color: #6b7280;
    line-height: 1.35;

    /* In a shade of the item's own color. */
    &.some {
      font-weight: 600;
      color: var(--kind-ink);
    }
  }

  .swatch {
    flex-shrink: 0;
    height: 0.5rem;
    width: 0.5rem;
    border-radius: 9999px;
  }

  .kind-value {
    margin: 0.5rem 0 0.375rem;
    font-size: 1.5rem;
    font-weight: 700;
    color: #111827;
    letter-spacing: -0.025em;
    line-height: 1;
    font-variant-numeric: tabular-nums;
  }

  .kind-detail {
    font-size: 0.8125rem;
    color: #6b7280;
    line-height: 1.35;
  }

  .caught-up {
    margin: 0;
    padding: 0.875rem 1rem;
    display: flex;
    align-items: center;
    gap: 0.625rem;
    font-size: 0.875rem;
    color: #065f46;
    background-color: #ecfdf5;
    border: 1px solid #a7f3d0;
    border-radius: 0.375rem;

    svg {
      flex-shrink: 0;
      height: 1.25rem;
      width: 1.25rem;
      color: #059669;
    }

    strong {
      font-weight: 600;
    }
  }

  @media (max-width: 1100px) {
    .kinds {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }

  @media (max-width: 900px) {
    .kinds {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
`;
