import React from 'react';
import styled from 'styled-components';

type CsvButtonProps = {
  onClick: () => void;
  // What the file holds, shown on hover.
  title: string;
  label?: string;
};

export function CsvButton({
  onClick,
  title,
  label = 'Download CSV',
}: CsvButtonProps) {
  return (
    <CsvButtonStyles type="button" onClick={onClick} title={title}>
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 20 20"
        fill="currentColor"
        aria-hidden="true"
      >
        <path d="M10.75 2.75a.75.75 0 00-1.5 0v8.614L6.295 8.235a.75.75 0 10-1.09 1.03l4.25 4.5a.75.75 0 001.09 0l4.25-4.5a.75.75 0 00-1.09-1.03l-2.955 3.129V2.75z" />
        <path d="M3.5 12.75a.75.75 0 00-1.5 0v2.5A2.75 2.75 0 004.75 18h10.5A2.75 2.75 0 0018 15.25v-2.5a.75.75 0 00-1.5 0v2.5c0 .69-.56 1.25-1.25 1.25H4.75c-.69 0-1.25-.56-1.25-1.25v-2.5z" />
      </svg>
      {label}
    </CsvButtonStyles>
  );
}

type Props = {
  // The status bar: what is being counted. It stays in view while the list
  // scrolls.
  status: React.ReactNode;
  // Which products, when there is more than one to choose from.
  picker?: React.ReactNode;
  sort?: React.ReactNode;
  // What is listed below: "6 products · $7,124.00 at listed prices".
  children: React.ReactNode;
  // Something to do with what is listed, such as going to its orders.
  action?: { label: string; onClick: () => void; title?: string };
  search?: {
    value: string;
    onChange: (value: string) => void;
    placeholder: string;
    label: string;
  };
  csv: CsvButtonProps;
};

// A tab's controls: the status bar, then one row of tools, then a line
// saying what the list below holds.
export default function PanelToolbar({
  status,
  picker,
  sort,
  children,
  action,
  search,
  csv,
}: Props) {
  return (
    <PanelToolbarStyles>
      <div className="status-row">{status}</div>
      <div className="tools">
        {picker}
        {search ? (
          <input
            type="search"
            className="search"
            value={search.value}
            onChange={e => search.onChange(e.target.value)}
            placeholder={search.placeholder}
            aria-label={search.label}
          />
        ) : (
          <span className="gap" />
        )}
        {sort}
        <CsvButton {...csv} label="CSV" />
      </div>
      <div className="showing">
        <p>{children}</p>
        {action && (
          <button type="button" onClick={action.onClick} title={action.title}>
            {action.label}
          </button>
        )}
      </div>
    </PanelToolbarStyles>
  );
}

const CsvButtonStyles = styled.button`
  flex-shrink: 0;
  padding: 0.3125rem 0.625rem;
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  font-family: inherit;
  font-size: 0.8125rem;
  font-weight: 500;
  color: #374151;
  background-color: #fff;
  border: 1px solid #d1d5db;
  border-radius: 0.3125rem;
  box-shadow: 0 1px 2px 0 rgb(0 0 0 / 0.05);
  cursor: pointer;

  &:hover {
    background-color: #f9fafb;
    color: #111827;
  }

  &:focus-visible {
    outline: 2px solid #1c44b9;
    outline-offset: 2px;
  }

  svg {
    height: 0.9375rem;
    width: 0.9375rem;
    color: #6b7280;
  }
`;

// No box of its own: a wrapper would end the status row's sticking where
// the wrapper ends.
const PanelToolbarStyles = styled.div`
  display: contents;

  .status-row {
    position: sticky;
    top: var(--panel-header-height, 0px);
    z-index: 2;
    margin: -0.625rem -1.75rem 0;
    padding: 0.625rem 1.75rem 0.375rem;
    background-color: #f9fafb;
  }

  /* The gap above is the row's own, not the status row's: that row sits on
     top with a solid background, and would cover the top of a focus ring. */
  .tools {
    margin-top: 0.25rem;
    display: flex;
    align-items: center;
    gap: 0.5rem;

    /* One height for everything in the row, whatever each control's own
       padding and line height come to. */
    > button,
    .trigger,
    .search,
    select {
      box-sizing: border-box;
      height: 2rem;
      padding-top: 0;
      padding-bottom: 0;
    }

    /* The same thin ring as the search box, in place of the browser's
       outline and the app's own focus glow. */
    select:focus,
    select:focus-visible,
    > button:focus-visible {
      outline: none;
      border-color: #1c44b9;
      box-shadow: 0 0 0 1px #1c44b9;
    }

    /* The app gives every label a bottom margin, which would lift the sort
       above its neighbours. */
    label {
      margin: 0;
    }
  }

  .gap {
    flex: 1;
  }

  .search {
    padding: 0.3125rem 0.625rem;
    flex: 1;
    min-width: 5rem;
    font-family: inherit;
    font-size: 0.8125rem;
    color: #111827;
    background-color: #fff;
    border: 1px solid #d1d5db;
    border-radius: 0.3125rem;

    /* A single thin ring, with the app's own focus glow switched off. */
    &:focus,
    &:focus-visible {
      outline: none;
      border-color: #1c44b9;
      box-shadow: 0 0 0 1px #1c44b9;
    }
  }

  .showing {
    margin: 0.75rem 0 0;
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 1rem;
    font-size: 0.8125rem;
    color: #6b7280;
    line-height: 1.4;

    p {
      margin: 0;
      min-width: 0;
    }

    button {
      flex-shrink: 0;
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
`;
