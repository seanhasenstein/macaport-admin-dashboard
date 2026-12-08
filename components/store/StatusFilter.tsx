import styled from 'styled-components';
import { colors as statusColors } from '../../constants/colors';

type Props<View extends string> = {
  // What the buttons choose between, for screen readers.
  label: string;
  options: { view: View; label: string; count: number }[];
  selected: View;
  onSelect: (view: View) => void;
};

// One bar of segments, one per status, each with its count. A status with
// nothing in it cannot be picked; the first option ("all") always can.
export default function StatusFilter<View extends string>({
  label,
  options,
  selected,
  onSelect,
}: Props<View>) {
  return (
    <StatusFilterStyles role="group" aria-label={label}>
      {options.map((option, index) => (
        <button
          key={option.view}
          type="button"
          className={`view ${option.view}${
            option.view === selected ? ' active' : ''
          }`}
          aria-pressed={option.view === selected}
          disabled={option.count === 0 && index !== 0}
          onClick={() => onSelect(option.view)}
        >
          <span className="view-label">
            {option.view in statusColors && <span className="dot" />}
            {option.label}
          </span>
          <span className="view-value">
            {option.count.toLocaleString('en-US')}
          </span>
        </button>
      ))}
    </StatusFilterStyles>
  );
}

const StatusFilterStyles = styled.div`
  /* One joined bar: the segments share the width, and squeeze before they
     wrap. */
  display: flex;
  background-color: #fff;
  border: 1px solid #d1d5db;
  border-radius: 0.375rem;
  box-shadow: 0 1px 2px 0 rgb(0 0 0 / 0.05);

  .view {
    flex: 1 1 auto;
    padding: 0.3125rem 0.5rem;
    display: inline-flex;
    justify-content: center;
    align-items: center;
    gap: 0.3125rem;
    min-width: 0;
    font-family: inherit;
    background-color: transparent;
    border: none;
    border-left: 1px solid #e5e7eb;
    border-radius: 0;
    cursor: pointer;

    /* The ends follow the bar's corners, since nothing clips them. */
    &:first-child {
      border-left: none;
      border-top-left-radius: calc(0.375rem - 1px);
      border-bottom-left-radius: calc(0.375rem - 1px);
    }

    &:last-child {
      border-top-right-radius: calc(0.375rem - 1px);
      border-bottom-right-radius: calc(0.375rem - 1px);
    }

    &:hover:not(:disabled):not(.active) {
      background-color: #f3f4f6;
    }

    &:focus-visible {
      outline: 2px solid #1c44b9;
      outline-offset: -2px;
    }

    /* The selected segment is outlined in its colour. The outline sits on
       top of the bar's border and the dividers either side. */
    &.active {
      position: relative;
      z-index: 1;
      background-color: #eef2ff;
      border-left-color: transparent;
      box-shadow: 0 0 0 1px #1c44b9;

      .view-label,
      .view-value {
        font-weight: 600;
        color: #1c44b9;
      }
    }

    &:disabled {
      background-color: #f9fafb;
      cursor: default;

      .view-label,
      .view-value {
        color: #9ca3af;
      }
    }
  }

  ${(['unfulfilled', 'backordered', 'fulfilled', 'shipped'] as const)
    .map(
      status => `
  .view.${status} {
    .dot {
      background-color: ${statusColors[status].dot};
    }

    &.active {
      background-color: ${statusColors[status].backgroundColor};
      box-shadow: 0 0 0 1px ${statusColors[status].color};

      .view-label,
      .view-value {
        color: ${statusColors[status].color};
      }
    }

    &:disabled .dot {
      background-color: #d1d5db;
    }
  }`
    )
    .join('')}

  .dot {
    flex-shrink: 0;
    height: 0.4375rem;
    width: 0.4375rem;
    border-radius: 9999px;
  }

  .view-label {
    display: inline-flex;
    align-items: center;
    gap: 0.3125rem;
    min-width: 0;
    font-size: 0.75rem;
    font-weight: 500;
    color: #374151;
    line-height: 1.25rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .view-value {
    font-size: 0.75rem;
    font-weight: 500;
    color: #6b7280;
    font-variant-numeric: tabular-nums;
  }
`;
