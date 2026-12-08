import React from 'react';
import styled from 'styled-components';
import useOutsideClick from '../../hooks/useOutsideClick';

type Props = {
  products: { id: string; name: string; merchandiseCode?: string }[];
  // The ids that are ticked, or null for all of them.
  picked: Set<string> | null;
  onChange: (picked: Set<string> | null) => void;
};

// With more products than this, the list can be filtered by typing.
const FILTER_FROM = 8;

// A dropdown with a checkbox per product, to narrow a tab to some of them.
export default function ProductPicker({ products, picked, onChange }: Props) {
  const [open, setOpen] = React.useState(false);
  const [filter, setFilter] = React.useState('');
  // The next time the list opens it starts unfiltered.
  React.useEffect(() => {
    if (!open) setFilter('');
  }, [open]);
  const wrapperRef = React.useRef<HTMLDivElement>(null);
  useOutsideClick(open, setOpen, wrapperRef);

  const isPicked = (id: string) => picked === null || picked.has(id);
  const pickedCount = products.filter(p => isPicked(p.id)).length;
  const toggle = (id: string) => {
    const next = new Set(products.filter(p => isPicked(p.id)).map(p => p.id));
    if (next.has(id)) next.delete(id);
    else next.add(id);
    // Everything ticked is the same as no choice made.
    onChange(next.size === products.length ? null : next);
  };

  const filterable = products.length > FILTER_FROM;
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  // Every word has to be in the name or the code.
  const matches =
    filterable && words.length > 0
      ? products.filter(product => {
          const text = `${product.name} ${
            product.merchandiseCode ?? ''
          }`.toLowerCase();
          return words.every(word => text.includes(word));
        })
      : products;
  const filtered = matches.length !== products.length;
  // Ticks or unticks the products listed, leaving the rest as they are.
  const setListed = (on: boolean) => {
    const next = new Set(products.filter(p => isPicked(p.id)).map(p => p.id));
    for (const product of matches) {
      if (on) next.add(product.id);
      else next.delete(product.id);
    }
    onChange(next.size === products.length ? null : next);
  };

  return (
    <ProductPickerStyles
      ref={wrapperRef}
      onKeyDown={e => {
        // Closes the list only, not the sidebar it is in.
        if (e.key === 'Escape' && open) {
          e.stopPropagation();
          setOpen(false);
        }
      }}
    >
      <button
        type="button"
        className={picked === null ? 'trigger' : 'trigger narrowed'}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className="trigger-label">Products</span>
        {picked === null
          ? `All ${products.length}`
          : `${pickedCount} of ${products.length}`}
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 20 20"
          fill="currentColor"
          aria-hidden="true"
        >
          <path
            fillRule="evenodd"
            d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
            clipRule="evenodd"
          />
        </svg>
      </button>

      {open && (
        <div className="list" role="group" aria-label="Products to show">
          {filterable && (
            <input
              type="search"
              className="filter"
              value={filter}
              onChange={e => setFilter(e.target.value)}
              placeholder="Filter products"
              aria-label="Filter products by name or code"
              // The list was opened to pick from, so typing starts here.
              // eslint-disable-next-line jsx-a11y/no-autofocus
              autoFocus
            />
          )}
          <div className="list-actions">
            <button
              type="button"
              disabled={matches.every(product => isPicked(product.id))}
              onClick={() => setListed(true)}
            >
              {filtered ? 'Select matches' : 'Select all'}
            </button>
            <button
              type="button"
              disabled={!matches.some(product => isPicked(product.id))}
              onClick={() => setListed(false)}
            >
              {filtered ? 'Clear matches' : 'Select none'}
            </button>
          </div>
          {matches.length === 0 ? (
            <p className="no-match">No products match.</p>
          ) : (
            <ul>
              {matches.map(product => (
                <li key={product.id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={isPicked(product.id)}
                      onChange={() => toggle(product.id)}
                    />
                    <span className="name">{product.name}</span>
                    {product.merchandiseCode && (
                      <span className="code">{product.merchandiseCode}</span>
                    )}
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </ProductPickerStyles>
  );
}

const ProductPickerStyles = styled.div`
  position: relative;

  .trigger {
    padding: 0.3125rem 0.5rem 0.3125rem 0.625rem;
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    font-family: inherit;
    font-size: 0.8125rem;
    font-weight: 500;
    color: #111827;
    background-color: #fff;
    border: 1px solid #d1d5db;
    border-radius: 0.3125rem;
    box-shadow: 0 1px 2px 0 rgb(0 0 0 / 0.05);
    cursor: pointer;

    &:hover {
      background-color: #f9fafb;
    }

    /* The same thin ring as the search box beside it, kept on for as long
       as the list is open. */
    &:focus-visible,
    &[aria-expanded='true'] {
      outline: none;
      border-color: #1c44b9;
      box-shadow: 0 0 0 1px #1c44b9;
    }

    &.narrowed {
      color: #1c44b9;
      background-color: #eef2ff;
      border-color: #1c44b9;
    }

    svg {
      height: 1rem;
      width: 1rem;
      color: #6b7280;
    }
  }

  .trigger-label {
    font-weight: 400;
    color: #6b7280;
  }

  .list {
    position: absolute;
    top: calc(100% + 0.375rem);
    left: 0;
    z-index: 10;
    width: 22rem;
    max-width: calc(100vw - 4rem);
    background-color: #fff;
    border: 1px solid #d1d5db;
    border-radius: 0.5rem;
    box-shadow: 0 10px 15px -3px rgb(0 0 0 / 0.1),
      0 4px 6px -4px rgb(0 0 0 / 0.1);
  }

  .list-actions {
    padding: 0.5rem 0.75rem;
    display: flex;
    gap: 1rem;
    border-bottom: 1px solid #e5e7eb;

    button {
      padding: 0;
      font-family: inherit;
      font-size: 0.8125rem;
      font-weight: 500;
      color: #1c44b9;
      background: none;
      border: none;
      cursor: pointer;

      &:hover:not(:disabled) {
        text-decoration: underline;
      }

      &:disabled {
        color: #9ca3af;
        cursor: default;
      }

      &:focus-visible {
        outline: 2px solid #1c44b9;
        outline-offset: 2px;
      }
    }
  }

  ul {
    margin: 0;
    padding: 0.25rem 0;
    max-height: 18rem;
    overflow-y: auto;
    list-style: none;
  }

  /* The app gives every label a bottom margin, which would leave a strip
     between rows that the highlight does not cover. */
  label {
    margin: 0;
    padding: 0.4375rem 0.75rem;
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.8125rem;
    color: #111827;
    cursor: pointer;

    &:hover,
    &:focus-within {
      background-color: #eef2ff;
    }
  }

  input[type='checkbox'] {
    flex-shrink: 0;
    margin: 0;
  }

  .filter {
    box-sizing: border-box;
    margin: 0.5rem 0.75rem 0;
    padding: 0.3125rem 0.625rem;
    width: calc(100% - 1.5rem);
    font-family: inherit;
    font-size: 0.8125rem;
    color: #111827;
    background-color: #fff;
    border: 1px solid #d1d5db;
    border-radius: 0.3125rem;

    &:focus,
    &:focus-visible {
      outline: none;
      border-color: #1c44b9;
      box-shadow: 0 0 0 1px #1c44b9;
    }
  }

  .no-match {
    margin: 0;
    padding: 0.75rem;
    font-size: 0.8125rem;
    color: #6b7280;
  }

  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .code {
    flex-shrink: 0;
    margin-left: auto;
    padding: 0.125rem 0.375rem;
    font-size: 0.6875rem;
    font-weight: 600;
    color: #374151;
    letter-spacing: 0.025em;
    background-color: #f3f4f6;
    border: 1px solid #d1d5db;
    border-radius: 0.25rem;
  }
`;
