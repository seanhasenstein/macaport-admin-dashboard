import React from 'react';
import styled from 'styled-components';
import { colors as statusColors } from '../../constants/colors';
import PanelToolbar from './PanelToolbar';
import ProductPicker from './ProductPicker';
import useStoredState from '../../hooks/useStoredState';
import StatusFilter from './StatusFilter';
import {
  ItemView,
  personalizationCsv,
  PersonalizedProduct,
} from '../../utils/storeStats';
import { downloadCsv } from '../../utils/downloadCsv';

type View = Exclude<ItemView, 'personalized'>;

type Props = {
  stats: { products: PersonalizedProduct[]; totals: Record<View, number> };
  // The name the CSV is saved under, without the extension.
  fileName: string;
  // Where this store's choices on the tab are remembered.
  storageKey: string;
  // Opens an order in the order sidebar.
  onOpenOrder: (orderId: string) => void;
};

type Sort = 'units' | 'name' | 'code';

const SORTS: { sort: Sort; label: string }[] = [
  { sort: 'units', label: 'Most units' },
  { sort: 'name', label: 'Name A–Z' },
  { sort: 'code', label: 'Merchandise code' },
];

const VIEWS: { view: View; label: string }[] = [
  { view: 'all', label: 'All personalized' },
  { view: 'unfulfilled', label: 'Unfulfilled' },
  { view: 'backordered', label: 'Backordered' },
  { view: 'fulfilled', label: 'Fulfilled' },
  { view: 'shipped', label: 'Shipped' },
];

// The search shows whenever there is more than one product, the same as
// the product picker.
const SEARCH_FROM = 2;

// Where a line is printed, when every part of it goes in the same place:
// said once under the line instead of after each part.
function sharedLocation(parts: { location?: string }[]) {
  const places = new Set(parts.map(part => (part.location ?? '').trim()));
  const [only] = Array.from(places);
  return places.size === 1 && only ? only.toLowerCase() : '';
}

function count(value: number) {
  return value.toLocaleString('en-US');
}

export default function StorePersonalizationPanel({
  stats,
  fileName,
  storageKey,
  onOpenOrder,
}: Props) {
  const { products: allProducts } = stats;
  const [pickedIds, setPickedIds] = useStoredState<string[] | null>(
    `${storageKey}:personalization:picked`,
    null
  );
  const picked = React.useMemo(
    () => (pickedIds ? new Set(pickedIds) : null),
    [pickedIds]
  );
  // A choice left over from another period, with none of its products in
  // this one, counts as no choice.
  const activePick =
    picked !== null &&
    picked.size > 0 &&
    !allProducts.some(product => picked.has(product.id))
      ? null
      : picked;
  const products =
    activePick === null
      ? allProducts
      : allProducts.filter(product => activePick.has(product.id));
  // The counts at the top follow the picker.
  const totals =
    activePick === null
      ? stats.totals
      : products.reduce<Record<View, number>>(
          (sum, product) => {
            for (const line of product.lines) {
              sum.all += line.quantity;
              sum[line.status] += line.quantity;
            }
            return sum;
          },
          { all: 0, unfulfilled: 0, backordered: 0, fulfilled: 0, shipped: 0 }
        );
  const [sort, setSort] = useStoredState<Sort>(
    `${storageKey}:personalization:sort`,
    'units'
  );
  const [selected, setSelected] = useStoredState<View>(
    `${storageKey}:personalization:view`,
    'all'
  );
  // A view that has emptied falls back to everything.
  const view = totals[selected] > 0 ? selected : 'all';
  const viewName = VIEWS.find(v => v.view === view)?.label ?? '';
  const [query, setQuery] = React.useState('');

  if (allProducts.length === 0) {
    return (
      <StorePersonalizationPanelStyles>
        <p className="none">No personalized items in this period.</p>
      </StorePersonalizationPanelStyles>
    );
  }

  const searchable = allProducts.length >= SEARCH_FROM;
  const words = searchable
    ? query.toLowerCase().split(/\s+/).filter(Boolean)
    : [];
  // In a view, only the lines in it, and only the products with any. A
  // search looks at the product, what is printed, and whose order it is.
  const shown = products
    .map(product => {
      const lines = product.lines.filter(line => {
        if (view !== 'all' && line.status !== view) return false;
        const text = [
          product.name,
          product.merchandiseCode,
          product.artworkId,
          line.orderId,
          line.customer,
          line.group,
          ...line.parts.map(part => part.value),
        ]
          .join(' ')
          .toLowerCase();
        return words.every(word => text.includes(word));
      });
      return {
        ...product,
        lines,
        shownUnits: lines.reduce((sum, line) => sum + line.quantity, 0),
      };
    })
    .filter(product => product.lines.length > 0)
    .sort((a, b) =>
      sort === 'units'
        ? b.shownUnits - a.shownUnits
        : sort === 'name'
        ? a.name.localeCompare(b.name)
        : // Products with no code go last.
          Number(!a.merchandiseCode) - Number(!b.merchandiseCode) ||
          (a.merchandiseCode ?? '').localeCompare(
            b.merchandiseCode ?? '',
            'en',
            { numeric: true }
          ) ||
          a.name.localeCompare(b.name)
    );

  return (
    <StorePersonalizationPanelStyles>
      <PanelToolbar
        status={
          <StatusFilter
            label="Personalized units to list"
            options={VIEWS.map(option => ({
              ...option,
              count: totals[option.view],
            }))}
            selected={view}
            onSelect={setSelected}
          />
        }
        picker={
          allProducts.length > 1 ? (
            <ProductPicker
              products={allProducts}
              picked={activePick}
              onChange={next => setPickedIds(next ? Array.from(next) : null)}
            />
          ) : undefined
        }
        sort={
          allProducts.length > 1 ? (
            <label className="sort">
              Sort
              <select
                value={sort}
                onChange={e => setSort(e.target.value as Sort)}
              >
                {SORTS.map(option => (
                  <option key={option.sort} value={option.sort}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          ) : undefined
        }
        search={
          searchable
            ? {
                value: query,
                onChange: setQuery,
                placeholder: 'Find a name or order',
                label:
                  'Find a line by what is printed, its order, customer or product',
              }
            : undefined
        }
        csv={{
          onClick: () => downloadCsv(fileName, personalizationCsv(allProducts)),
          title:
            'Every personalized line in this period, whatever filter is on',
        }}
      >
        {view === 'all' ? (
          <>
            {count(totals.all)} personalized{' '}
            {totals.all === 1 ? 'unit' : 'units'} across{' '}
            {count(products.length)}{' '}
            {products.length === 1 ? 'product' : 'products'}
          </>
        ) : (
          <>
            {count(totals[view])} {viewName.toLowerCase()} personalized{' '}
            {totals[view] === 1 ? 'unit' : 'units'}
          </>
        )}
      </PanelToolbar>

      {shown.length === 0 && (
        <p className="none no-match">
          {products.length === 0
            ? 'No products selected.'
            : `No lines match "${query.trim()}".`}
        </p>
      )}

      {shown.map(product => (
        <section key={product.id} className="product">
          <div className="product-header">
            <h4>
              {product.name}
              {product.merchandiseCode && (
                <span className="code">{product.merchandiseCode}</span>
              )}
            </h4>
            <p className="product-total">
              <strong>{count(product.shownUnits)}</strong>{' '}
              {product.shownUnits === 1 ? 'unit' : 'units'}
            </p>
          </div>
          {product.artworkId && (
            <p className="artwork">
              Artwork: <span>{product.artworkId}</span>
            </p>
          )}

          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col" className="number">
                    Qty
                  </th>
                  <th scope="col">Item</th>
                  <th scope="col">Print</th>
                  <th scope="col">Order</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {product.lines.map(line => (
                  <tr key={line.id}>
                    <td className="number quantity">{count(line.quantity)}</td>
                    <td>
                      <span className="color">
                        {line.hex && (
                          <span
                            className="swatch"
                            style={{ backgroundColor: line.hex }}
                          />
                        )}
                        {[line.color, line.size].filter(Boolean).join(' · ')}
                      </span>
                    </td>
                    <td className="print">
                      {line.parts.map((part, index) => (
                        <span key={index} className="part">
                          <span className="part-label">{part.label}:</span>{' '}
                          <strong>{part.value}</strong>
                          {!sharedLocation(line.parts) && part.location && (
                            <span className="muted">On {part.location}</span>
                          )}
                        </span>
                      ))}
                      {sharedLocation(line.parts) && (
                        <span className="muted">
                          On {sharedLocation(line.parts)}
                        </span>
                      )}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="order-link"
                        onClick={() => onOpenOrder(line.orderId)}
                        title="Open this order"
                      >
                        #{line.orderId}
                      </button>
                      <span className="muted">
                        {[line.customer, line.group]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </td>
                    <td className="status-cell">
                      <span className={`status ${line.status}`}>
                        {VIEWS.find(v => v.view === line.status)?.label}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      <p className="footnote">
        Lines still to be made come first, oldest order first.
      </p>
    </StorePersonalizationPanelStyles>
  );
}

const StorePersonalizationPanelStyles = styled.div`
  padding: 1.25rem 1.75rem 2rem;

  p {
    margin: 0;
  }

  .none {
    font-size: 0.875rem;
    color: #6b7280;
  }

  .sort {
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

  .order-link {
    padding: 0;
    font: inherit;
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

  .no-match {
    margin: 1.25rem 0 0;
  }

  .footnote {
    margin: 1.25rem 0 0;
    font-size: 0.75rem;
    color: #6b7280;
    line-height: 1.5;
  }

  .product {
    margin: 1.25rem 0 0;
    padding: 1rem 1.125rem 0.5rem;
    background-color: #fff;
    border: 1px solid #d1d5db;
    border-radius: 0.375rem;
  }

  .product-header {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 0.5rem 1rem;

    h4 {
      margin: 0;
      display: flex;
      align-items: center;
      gap: 0.375rem 0.5rem;
      flex-wrap: wrap;
      font-size: 0.9375rem;
      font-weight: 600;
      color: #111827;
    }
  }

  .code {
    padding: 0.1875rem 0.4375rem;
    font-size: 0.6875rem;
    font-weight: 600;
    color: #374151;
    letter-spacing: 0.025em;
    line-height: 1;
    white-space: nowrap;
    background-color: #f3f4f6;
    border: 1px solid #d1d5db;
    border-radius: 0.25rem;
  }

  .artwork {
    margin: 0.25rem 0 0;
    font-size: 0.8125rem;
    color: #6b7280;

    span {
      font-weight: 500;
      color: #374151;
    }
  }

  .product-total {
    flex-shrink: 0;
    font-size: 0.875rem;
    color: #374151;
    font-variant-numeric: tabular-nums;

    strong {
      font-weight: 700;
      color: #111827;
    }
  }

  /* Wider than the text by the cells' side padding, so a striped row has
     room either side of what it holds. */
  .table-scroll {
    margin: 0.75rem -0.5rem 0;
    overflow-x: auto;
  }

  table {
    width: 100%;
    border-collapse: collapse;
  }

  th,
  td {
    padding: 0.5rem 0.625rem;
    font-size: 0.8125rem;
    font-weight: 400;
    color: #111827;
    text-align: left;
    vertical-align: top;
    line-height: 1.4;
    border-bottom: 1px solid #d1d5db;
  }

  th:first-child,
  td:first-child {
    padding-left: 0.5rem;
  }

  th:last-child,
  td:last-child {
    padding-right: 0.5rem;
  }

  tbody tr:nth-child(even) td {
    background-color: #f4f5f7;
  }

  .status-cell {
    vertical-align: middle;
  }

  thead th {
    font-size: 0.6875rem;
    font-weight: 600;
    color: #6b7280;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    border-bottom: 1px solid #9ca3af;
  }

  tbody tr:last-child td {
    border-bottom: none;
  }

  .number {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .quantity {
    font-weight: 700;
  }

  .color {
    display: flex;
    align-items: center;
    gap: 0.4375rem;
    white-space: nowrap;
  }

  .swatch {
    flex-shrink: 0;
    height: 0.875rem;
    width: 0.875rem;
    border: 1px solid rgba(0, 0, 0, 0.25);
    border-radius: 9999px;
  }

  .muted {
    display: block;
    font-size: 0.75rem;
    color: #6b7280;
  }

  .part {
    display: block;
  }

  .part-label {
    color: #6b7280;
  }

  .print strong {
    font-weight: 600;
  }

  .status {
    display: inline-block;
    padding: 0.25rem 0.5rem;
    font-size: 0.6875rem;
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
    border: 1px solid transparent;
    border-radius: 9999px;
  }

  ${(['unfulfilled', 'backordered', 'fulfilled', 'shipped'] as const)
    .map(
      status => `
  .status.${status} {
    color: ${statusColors[status].color};
    background-color: ${statusColors[status].backgroundColor};
    border-color: ${statusColors[status].color}33;
  }`
    )
    .join('')}
`;
