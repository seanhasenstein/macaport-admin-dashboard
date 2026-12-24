import React from 'react';
import styled from 'styled-components';
import { format } from 'date-fns';
import { colors as statusColors } from '../../constants/colors';
import PanelToolbar from './PanelToolbar';
import ProductPicker from './ProductPicker';
import StatusFilter from './StatusFilter';
import useStoredState from '../../hooks/useStoredState';
import { downloadCsv } from '../../utils/downloadCsv';
import {
  ItemCounts,
  ItemView,
  ITEM_VIEWS,
  itemsCsv,
  linesInView,
  ProductItemStats,
  sortSizes,
  unitsInView,
} from '../../utils/storeStats';

// Measuring has to come before the browser paints; on the server there is
// nothing to measure.
const useLayoutEffect =
  typeof window === 'undefined' ? React.useEffect : React.useLayoutEffect;

// Which size columns to keep when all of them are too wide for the room:
// the run from the smallest size sold to the largest, then the sizes either
// side of it, nearest first, for as long as they fit. If even that run is
// too wide, only the sizes that sold.
function sizesThatFit(widths: number[], room: number, sold: number[]) {
  let from = sold[0];
  let to = sold[sold.length - 1];
  let used = 0;
  for (let i = from; i <= to; i++) used += widths[i];
  if (used > room) return sold;
  let above = true;
  let below = true;
  while (above || below) {
    if (above) {
      if (to + 1 < widths.length && used + widths[to + 1] <= room) {
        to += 1;
        used += widths[to];
      } else {
        above = false;
      }
    }
    if (below) {
      if (from > 0 && used + widths[from - 1] <= room) {
        from -= 1;
        used += widths[from];
      } else {
        below = false;
      }
    }
  }
  return widths.map((_, index) => index).slice(from, to + 1);
}

// Up to this many unsold colors are listed without being asked for: two
// rows of them at the panel's usual width. With more, the last place goes
// to the link that shows the rest.
const OPEN_COLORS = 6;

type Props = {
  items: {
    products: ProductItemStats[];
    totals: ItemCounts;
    unsold: { id: string; name: string; merchandiseCode: string }[];
  };
  // The name the CSV is saved under, without the extension.
  fileName: string;
  // The store's product ids in the order the store lists them.
  storeOrder: string[];
  // Where this store's choices on the tab are remembered.
  storageKey: string;
  // True once nothing more can be sold in the period shown: the store has
  // closed, or the period is a past year.
  salesOver: boolean;
  // Takes the user to the orders still to be worked on.
  onShowOutstanding: () => void;
  // Opens one order.
  onOpenOrder: (orderId: string) => void;
  // A status to switch to, asked for from outside the tab. Applied once,
  // then reported back so it is not applied again.
  requestedView?: ItemView | null;
  onViewApplied?: () => void;
};

type Sort = 'units' | 'sales' | 'name' | 'code' | 'store';

const SORTS: { sort: Sort; label: string }[] = [
  { sort: 'units', label: 'Most units' },
  { sort: 'sales', label: 'Highest sales' },
  { sort: 'name', label: 'Name A–Z' },
  { sort: 'code', label: 'Merchandise code' },
  { sort: 'store', label: 'Store order' },
];

// The search shows whenever there is more than one product, the same as
// the product picker.
const SEARCH_FROM = 2;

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

// The states shown under each product, in the same order every time so a
// column can be read down the panel.
const STRIP: { view: ItemView; label: string }[] = [
  { view: 'unfulfilled', label: 'Unfulfilled' },
  { view: 'backordered', label: 'Backordered' },
  { view: 'fulfilled', label: 'Fulfilled' },
  { view: 'shipped', label: 'Shipped' },
  { view: 'personalized', label: 'Personalized' },
];

export default function StoreItemsPanel({
  items,
  fileName,
  storeOrder,
  storageKey,
  salesOver,
  onShowOutstanding,
  onOpenOrder,
  requestedView,
  onViewApplied,
}: Props) {
  const { products: allProducts, unsold } = items;
  // The products ticked in the picker, or null for all of them.
  const [pickedIds, setPickedIds] = useStoredState<string[] | null>(
    `${storageKey}:items:picked`,
    null
  );
  const picked = React.useMemo(
    () => (pickedIds ? new Set(pickedIds) : null),
    [pickedIds]
  );
  const setPicked = (next: Set<string> | null) =>
    setPickedIds(next ? Array.from(next) : null);
  const [sort, setSort] = useStoredState<Sort>(
    `${storageKey}:items:sort`,
    'units'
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
      ? items.totals
      : products.reduce<ItemCounts>(
          (sum, product) => ({
            units: sum.units + product.units,
            unfulfilled: sum.unfulfilled + product.unfulfilled,
            backordered: sum.backordered + product.backordered,
            fulfilled: sum.fulfilled + product.fulfilled,
            shipped: sum.shipped + product.shipped,
            personalized: sum.personalized + product.personalized,
            removed: sum.removed + product.removed,
            sales: sum.sales + product.sales,
          }),
          {
            units: 0,
            unfulfilled: 0,
            backordered: 0,
            fulfilled: 0,
            shipped: 0,
            personalized: 0,
            removed: 0,
            sales: 0,
          }
        );
  const [selected, setSelected] = useStoredState<ItemView>(
    `${storageKey}:items:view`,
    'all'
  );
  React.useEffect(() => {
    if (!requestedView) return;
    setSelected(requestedView);
    // The request is about the whole store, so any narrowing to some
    // products is dropped with it.
    setPickedIds(null);
    onViewApplied?.();
  }, [requestedView, setSelected, setPickedIds, onViewApplied]);
  // A view that has emptied (another period, or its last unit shipped) falls
  // back to everything.
  const view = unitsInView(totals, selected) > 0 ? selected : 'all';
  const noSales = salesOver ? 'No sales' : 'No sales yet';
  const viewName = ITEM_VIEWS.find(v => v.view === view)?.label ?? '';
  const [query, setQuery] = React.useState('');
  // The count whose orders are listed under its grid: a product, and the
  // color and size within it, either of which can be all of them.
  const [behind, setBehind] = React.useState<{
    productId: string;
    color: string | null;
    size: string | null;
  } | null>(null);
  // The products whose long list of unsold colors is shown in full.
  const [shownColors, setShownColors] = React.useState<string[]>([]);
  // The products whose table is too wide with every size the store offers,
  // each with the sizes (by their place in the product's list) that do fit.
  // Found by measuring, and measured afresh when the products or the
  // window's width change.
  const root = React.useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = React.useState<Record<string, number[]>>({});
  useLayoutEffect(() => {
    setNarrow(kept => (Object.keys(kept).length ? {} : kept));
    // Always a new object, so the tab renders and every table is measured
    // again: one that fitted before may not fit the new width.
    const remeasure = () => setNarrow({});
    window.addEventListener('resize', remeasure);
    return () => window.removeEventListener('resize', remeasure);
  }, [allProducts]);
  // Runs after every render on purpose: a table is only measured while it
  // shows every size, so once cut back it is not measured again.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const found: Record<string, number[]> = {};
    root.current
      ?.querySelectorAll<HTMLElement>('[data-can-narrow]')
      .forEach(scroller => {
        if (scroller.scrollWidth <= scroller.clientWidth + 1) return;
        const sold = (scroller.dataset.sold ?? '').split(',').map(Number);
        // While it overflows every column is as narrow as it can be, so
        // these are the widths the columns need.
        const widths = Array.from(scroller.querySelectorAll('thead th')).map(
          cell => cell.getBoundingClientRect().width
        );
        found[scroller.dataset.canNarrow ?? ''] = sizesThatFit(
          widths.slice(1, -1),
          scroller.clientWidth - widths[0] - widths[widths.length - 1] - 2,
          sold
        );
      });
    if (Object.keys(found).length > 0) {
      setNarrow(kept => ({ ...kept, ...found }));
    }
  });
  // Another status counts other lines, so the list is put away.
  React.useEffect(() => setBehind(null), [view]);

  if (allProducts.length === 0) {
    return (
      <StoreItemsPanelStyles>
        <p className="none">No items in this period.</p>
      </StoreItemsPanelStyles>
    );
  }

  // In a view, only the products with something in it.
  const place = (id: string) => {
    const index = storeOrder.indexOf(id);
    return index < 0 ? storeOrder.length : index;
  };
  const inViewProducts = products
    .filter(product => view === 'all' || unitsInView(product, view) > 0)
    .sort((a, b) =>
      sort === 'units'
        ? unitsInView(b, view) - unitsInView(a, view)
        : sort === 'sales'
        ? b.sales - a.sales
        : sort === 'name'
        ? a.name.localeCompare(b.name)
        : sort === 'code'
        ? // Products with no code go last.
          Number(!a.merchandiseCode) - Number(!b.merchandiseCode) ||
          (a.merchandiseCode ?? '').localeCompare(
            b.merchandiseCode ?? '',
            'en',
            {
              numeric: true,
            }
          ) ||
          a.name.localeCompare(b.name)
        : place(a.id) - place(b.id)
    );
  const searchable = allProducts.length >= SEARCH_FROM;
  // Every size across the products, in the order the store lists them: how
  // many of each to have on hand, whatever product they go on.
  const sizeTotals = new Map<string, number>();
  for (const product of [...products].sort(
    (a, b) => place(a.id) - place(b.id)
  )) {
    for (const size of product.sizes) {
      sizeTotals.set(size, sizeTotals.get(size) ?? 0);
    }
    for (const sku of product.skus) {
      sizeTotals.set(
        sku.size,
        (sizeTotals.get(sku.size) ?? 0) + unitsInView(sku, view)
      );
    }
  }
  // Side by side, the sizes of different products go in the usual run.
  const sizeColumns = sortSizes(Array.from(sizeTotals.keys()));
  const words = searchable
    ? query.toLowerCase().split(/\s+/).filter(Boolean)
    : [];
  // Every word has to be in the name or one of the codes.
  const shown = inViewProducts.filter(product => {
    const text = [product.name, product.merchandiseCode, product.artworkId]
      .join(' ')
      .toLowerCase();
    return words.every(word => text.includes(word));
  });
  // "Unfulfilled, by color and size": what every number in a grid is.
  const gridCaption = `${
    view === 'all' ? 'Sold' : viewName
  }, by color and size`;

  return (
    <StoreItemsPanelStyles ref={root}>
      <PanelToolbar
        status={
          <StatusFilter
            label="Units to count"
            options={ITEM_VIEWS.map(option => ({
              ...option,
              count: unitsInView(totals, option.view),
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
              onChange={setPicked}
            />
          ) : undefined
        }
        sort={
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
        }
        action={
          view === 'unfulfilled' || view === 'backordered'
            ? {
                label: 'View orders',
                onClick: onShowOutstanding,
                title:
                  'Closes this panel and shows the outstanding orders in the table',
              }
            : undefined
        }
        search={
          searchable
            ? {
                value: query,
                onChange: setQuery,
                placeholder: 'Find a product',
                label: 'Find a product by name or code',
              }
            : undefined
        }
        csv={{
          onClick: () => downloadCsv(fileName, itemsCsv(allProducts)),
          title:
            'Every product, color and size in this period, with a column for each status, whatever filter is on',
        }}
      >
        {view === 'all' ? (
          <>
            {activePick === null
              ? count(products.length)
              : `${count(products.length)} of ${count(
                  allProducts.length
                )}`}{' '}
            {allProducts.length === 1 ? 'product' : 'products'} ·{' '}
            {money(totals.sales)} at listed prices
          </>
        ) : (
          <>
            {count(unitsInView(totals, view))} {viewName.toLowerCase()}{' '}
            {unitsInView(totals, view) === 1 ? 'unit' : 'units'} across{' '}
            {count(inViewProducts.length)}{' '}
            {inViewProducts.length === 1 ? 'product' : 'products'}
          </>
        )}
      </PanelToolbar>

      <div className="products">
        {products.length > 1 &&
          sizeTotals.size > 1 &&
          totals.units > 0 &&
          words.length === 0 && (
            <section className="product sizes-card">
              <div className="product-header">
                <h4>
                  {activePick === null ? 'All products' : 'Selected products'},
                  by size
                </h4>
                <p className="product-total">
                  <strong>{count(unitsInView(totals, view))}</strong>{' '}
                  {view === 'all' ? 'sold' : viewName.toLowerCase()}
                </p>
              </div>
              <ul className="size-tiles">
                {sizeColumns
                  .filter(size => (sizeTotals.get(size) ?? 0) > 0)
                  .map(size => (
                    <li key={size}>
                      <span className="size">{size}</span>
                      <span className="units">
                        {count(sizeTotals.get(size) ?? 0)}
                      </span>
                    </li>
                  ))}
              </ul>
            </section>
          )}

        {shown.length === 0 && (
          <p className="none">
            {products.length === 0
              ? 'No products selected.'
              : `No products match "${query.trim()}".`}
          </p>
        )}

        {shown.map((product, productIndex) => {
          const inView = unitsInView(product, view);
          const skuUnits = (color: string, size: string) => {
            const sku = product.skus.find(
              s => s.color === color && s.size === size
            );
            return sku ? unitsInView(sku, view) : 0;
          };
          // Only the colors and sizes with something in this view.
          const colors = product.colors.filter(color =>
            product.sizes.some(size => skuUnits(color.label, size) > 0)
          );
          // Every size the store offers keeps its column, sold or not and
          // whatever the view, so the run is whole and a size sits in the
          // same place from filter to filter. Where that is too wide for
          // the panel, the table keeps the sizes that sold and as many of
          // the ones around them as fit; the rest are named under it.
          const soldAt = product.sizes
            .map((size, index) =>
              product.unsoldSizes.includes(size) ? -1 : index
            )
            .filter(index => index >= 0);
          const canNarrow =
            soldAt.length > 0 && soldAt.length < product.sizes.length;
          const kept = canNarrow ? narrow[product.id] : undefined;
          const sizes = kept
            ? product.sizes.filter((_, index) => kept.includes(index))
            : product.sizes;
          const droppedSizes = product.sizes.filter(
            size => !sizes.includes(size)
          );

          const picked = behind?.productId === product.id ? behind : null;
          const behindLines = picked
            ? linesInView(
                product.skus
                  .filter(
                    sku =>
                      (picked.color === null || sku.color === picked.color) &&
                      (picked.size === null || sku.size === picked.size)
                  )
                  .flatMap(sku => sku.lines),
                view
              ).sort(
                (a, b) =>
                  new Date(a.placed).getTime() - new Date(b.placed).getTime()
              )
            : [];
          // The list is open for the product as a whole.
          const wholeProduct =
            picked !== null && picked.color === null && picked.size === null;
          const hexOf = (label: string) =>
            product.colors.find(color => color.label === label)?.hex;
          const behindUnits = behindLines.reduce(
            (sum, line) => sum + line.quantity,
            0
          );
          const behindOrders = new Set(behindLines.map(line => line.orderId))
            .size;
          // A count in the grid: a button that lists the orders it is on.
          const numberCell = (
            key: string,
            units: number,
            color: string | null,
            size: string | null,
            total = false
          ) => {
            const on =
              picked !== null && picked.color === color && picked.size === size;
            const what = [color, size].filter(Boolean).join(', ') || 'all';
            return (
              <td
                key={key}
                className={[
                  'number',
                  total ? 'total' : '',
                  units === 0 ? 'zero' : '',
                  on ? 'picked' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                {units === 0 ? (
                  total ? (
                    count(units)
                  ) : (
                    '–'
                  )
                ) : (
                  <button
                    type="button"
                    className="cell-link"
                    aria-pressed={on}
                    title={`Show the orders (${what})`}
                    onClick={() =>
                      setBehind(
                        on ? null : { productId: product.id, color, size }
                      )
                    }
                  >
                    {count(units)}
                  </button>
                )}
              </td>
            );
          };

          return (
            <section key={product.id} className="product">
              <div className="product-header">
                <h4>
                  {product.name}
                  {product.merchandiseCode && (
                    <span className="code">{product.merchandiseCode}</span>
                  )}
                </h4>
                <p className="product-total">
                  <strong>{count(product.units)}</strong> sold ·{' '}
                  {money(product.sales)}
                  {inView > 0 && (
                    <button
                      type="button"
                      className="orders-link"
                      aria-pressed={wholeProduct}
                      title="Lists every order with this product, whatever the color or size"
                      onClick={() =>
                        setBehind(
                          wholeProduct
                            ? null
                            : { productId: product.id, color: null, size: null }
                        )
                      }
                    >
                      {wholeProduct ? 'Hide orders' : 'View orders'}
                    </button>
                  )}
                </p>
              </div>
              {product.artworkId && (
                <p className="artwork">
                  Artwork: <span>{product.artworkId}</span>
                </p>
              )}

              <div className="strip">
                {STRIP.map(cell => {
                  const units = unitsInView(product, cell.view);
                  return (
                    <button
                      key={cell.view}
                      type="button"
                      className={`cell ${cell.view}${
                        cell.view === view ? ' active' : ''
                      }`}
                      disabled={units === 0}
                      aria-pressed={cell.view === view}
                      onClick={() => setSelected(cell.view)}
                      title={
                        units === 0
                          ? undefined
                          : `Show only ${cell.label.toLowerCase()} units`
                      }
                    >
                      <span className="cell-label">
                        {cell.view in statusColors && <span className="dot" />}
                        {cell.label}
                      </span>
                      <span className="cell-value">
                        {units === 0 ? '–' : count(units)}
                      </span>
                    </button>
                  );
                })}
                <div className="cell removed">
                  <span className="cell-label">Canceled or returned</span>
                  <span className="cell-value">
                    {product.removed === 0 ? '–' : count(product.removed)}
                  </span>
                </div>
              </div>

              {inView > 0 && (
                <div
                  className="grid-scroll"
                  data-can-narrow={canNarrow && !kept ? product.id : undefined}
                  data-sold={canNarrow && !kept ? soldAt.join(',') : undefined}
                >
                  <p className="grid-caption">
                    {gridCaption}
                    {productIndex === 0 && (
                      <span className="hint">
                        Click a number to see its orders
                      </span>
                    )}
                  </p>
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">Color</th>
                        {sizes.map(size => (
                          <th key={size} scope="col" className="number">
                            {size}
                          </th>
                        ))}
                        <th scope="col" className="number total">
                          Total
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {colors.map(color => (
                        <tr key={color.label}>
                          <th scope="row">
                            <span className="color">
                              {color.hex && (
                                <span
                                  className="swatch"
                                  style={{ backgroundColor: color.hex }}
                                />
                              )}
                              {color.label}
                            </span>
                          </th>
                          {sizes.map(size =>
                            numberCell(
                              size,
                              skuUnits(color.label, size),
                              color.label,
                              size
                            )
                          )}
                          {numberCell(
                            'total',
                            sizes.reduce(
                              (sum, size) => sum + skuUnits(color.label, size),
                              0
                            ),
                            color.label,
                            null,
                            true
                          )}
                        </tr>
                      ))}
                    </tbody>
                    {colors.length > 1 && (
                      <tfoot>
                        <tr>
                          <th scope="row">All colors</th>
                          {sizes.map(size =>
                            numberCell(
                              size,
                              colors.reduce(
                                (sum, color) =>
                                  sum + skuUnits(color.label, size),
                                0
                              ),
                              null,
                              size
                            )
                          )}
                          {numberCell('total', inView, null, null, true)}
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              )}

              {view === 'all' &&
                product.unsoldColors.length + droppedSizes.length > 0 &&
                (() => {
                  const colorCount = product.unsoldColors.length;
                  const sizeCount = droppedSizes.length;
                  // A long list of colors shows its start until the rest is
                  // asked for.
                  const folds = colorCount > OPEN_COLORS;
                  const open = !folds || shownColors.includes(product.id);
                  const listedColors = open
                    ? product.unsoldColors
                    : product.unsoldColors.slice(0, OPEN_COLORS - 1);
                  // The same shape whatever there is to show: a heading,
                  // then a row for the colors and a row for the sizes, each
                  // with its name and count to the left.
                  return (
                    <div className="unsold-parts">
                      <p className="unsold-parts-head">{noSales}</p>
                      {colorCount > 0 && (
                        <div className="part">
                          <p className="part-label">
                            Colors <span>· {count(colorCount)}</span>
                          </p>
                          <div>
                            <ul className="colors">
                              {listedColors.map(color => (
                                <li key={color.label}>
                                  {color.hex && (
                                    <span
                                      className="swatch"
                                      style={{ backgroundColor: color.hex }}
                                    />
                                  )}
                                  <span className="name" title={color.label}>
                                    {color.label}
                                  </span>
                                </li>
                              ))}
                              {folds && (
                                <li>
                                  <button
                                    type="button"
                                    className="more"
                                    aria-expanded={open}
                                    onClick={() =>
                                      setShownColors(ids =>
                                        open
                                          ? ids.filter(id => id !== product.id)
                                          : [...ids, product.id]
                                      )
                                    }
                                  >
                                    {open
                                      ? 'Show less'
                                      : `+${count(
                                          colorCount - listedColors.length
                                        )} more`}
                                  </button>
                                </li>
                              )}
                            </ul>
                          </div>
                        </div>
                      )}
                      {sizeCount > 0 && (
                        <div className="part">
                          <p className="part-label">
                            Other sizes <span>· {count(sizeCount)}</span>
                          </p>
                          <ul className="sizes">
                            {droppedSizes.map(size => (
                              <li key={size}>{size}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  );
                })()}

              {picked && behindLines.length > 0 && (
                <div className="behind">
                  <div className="behind-head">
                    <div>
                      <p className="behind-product">
                        <strong>{product.name}</strong>
                        {product.merchandiseCode && (
                          <span className="code">
                            {product.merchandiseCode}
                          </span>
                        )}
                      </p>
                      <p>
                        <strong>
                          {[picked.color, picked.size]
                            .filter(Boolean)
                            .join(' · ') || 'All colors and sizes'}
                        </strong>
                        {count(behindUnits)}{' '}
                        {view === 'all' ? '' : `${viewName.toLowerCase()} `}
                        {behindUnits === 1 ? 'unit' : 'units'} on{' '}
                        {count(behindOrders)}{' '}
                        {behindOrders === 1 ? 'order' : 'orders'}
                      </p>
                    </div>
                    <button type="button" onClick={() => setBehind(null)}>
                      Close
                    </button>
                  </div>
                  <div className="behind-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th scope="col">Order</th>
                          {(picked.color === null || picked.size === null) && (
                            <th scope="col">Item</th>
                          )}
                          {behindLines.some(line => line.personalized) && (
                            <th scope="col">Print</th>
                          )}
                          <th scope="col" className="number">
                            Qty
                          </th>
                          <th scope="col">Status</th>
                          <th scope="col">Placed</th>
                        </tr>
                      </thead>
                      <tbody>
                        {behindLines.map(line => (
                          <tr key={line.id}>
                            <td>
                              <button
                                type="button"
                                className="order-link"
                                onClick={() => onOpenOrder(line.orderId)}
                                title="Closes this panel and opens the order"
                              >
                                #{line.orderId}
                              </button>
                              <span className="customer">
                                {line.customer || 'No name'}
                                {line.group && ` · ${line.group}`}
                              </span>
                            </td>
                            {(picked.color === null ||
                              picked.size === null) && (
                              <td>
                                <span className="color">
                                  {hexOf(line.color) && (
                                    <span
                                      className="swatch"
                                      style={{
                                        backgroundColor: hexOf(line.color),
                                      }}
                                    />
                                  )}
                                  {line.color} · {line.size}
                                </span>
                              </td>
                            )}
                            {behindLines.some(other => other.personalized) && (
                              <td
                                className={
                                  line.personalized ? 'who print' : 'who zero'
                                }
                              >
                                {line.personalized
                                  ? line.print || 'Personalized'
                                  : '–'}
                              </td>
                            )}
                            <td className="number">{count(line.quantity)}</td>
                            <td>
                              <span className={`badge ${line.status}`}>
                                {line.status}
                              </span>
                            </td>
                            <td className="placed">
                              {format(new Date(line.placed), 'M/d/yy')}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </section>
          );
        })}
      </div>

      {view === 'all' &&
        words.length === 0 &&
        activePick === null &&
        unsold.length > 0 && (
          <section className="unsold">
            <h4>
              {noSales}
              <span>
                {count(unsold.length)}{' '}
                {unsold.length === 1 ? 'product' : 'products'}
              </span>
            </h4>
            <ul>
              {unsold.map(product => (
                <li key={product.id}>
                  {product.name}
                  {product.merchandiseCode && (
                    <span className="code">{product.merchandiseCode}</span>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

      <p className="footnote">
        Every unit is counted, so three of the same size and color are three.
        {totals.removed > 0
          ? ` ${count(totals.removed)} canceled or returned ${
              totals.removed === 1 ? 'unit is' : 'units are'
            } not counted.`
          : ''}{' '}
        Dollar figures are the listed price of the units still on orders, after
        free items and before order discounts, member credit, tax and shipping.
      </p>
    </StoreItemsPanelStyles>
  );
}

const StoreItemsPanelStyles = styled.div`
  padding: 1.25rem 1.75rem 2rem;

  p {
    margin: 0;
  }

  .none {
    font-size: 0.875rem;
    color: #6b7280;
  }

  .dot {
    flex-shrink: 0;
    height: 0.5rem;
    width: 0.5rem;
    border-radius: 9999px;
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

  .products > .none {
    margin: 1.25rem 0 0;
  }

  .product {
    margin: 1.25rem 0 0;
    padding: 1rem 1.125rem 1.125rem;
    background-color: #fff;
    border: 1px solid #d1d5db;
    border-radius: 0.375rem;
  }

  .product-header {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 0.5rem 1rem;
    flex-wrap: wrap;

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

  .grid-caption {
    margin: 0 0 0.25rem;
    padding: 0 0.5rem;
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 1rem;
    font-size: 0.75rem;
    font-weight: 600;
    color: #374151;

    .hint {
      font-weight: 400;
      color: #6b7280;
    }
  }

  /* A count that lists its orders when clicked. */
  .cell-link {
    margin: -0.125rem -0.375rem;
    padding: 0.125rem 0.375rem;
    font: inherit;
    color: inherit;
    background: none;
    border: none;
    border-radius: 0.25rem;
    cursor: pointer;

    &:hover {
      color: #1c44b9;
      background-color: #e0e7ff;
    }

    &:focus-visible {
      outline: 2px solid #1c44b9;
      outline-offset: 1px;
    }
  }

  td.picked .cell-link {
    font-weight: 600;
    color: #fff;
    background-color: #1c44b9;
  }

  /* The orders behind the picked count. */
  .behind {
    margin: 0.875rem 0 0;
    background-color: #f9fafb;
    border: 1px solid #c7d2fe;
    border-radius: 0.375rem;
    overflow: hidden;

    table tbody tr:nth-child(even) td {
      background-color: transparent;
    }

    th,
    td {
      padding-left: 0.75rem;
      padding-right: 0.5rem;
    }

    /* A long name wraps before the list has to scroll sideways. */
    .who {
      white-space: normal;
    }
  }

  .behind-head {
    padding: 0.5rem 0.75rem;
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 1rem;
    font-size: 0.8125rem;
    color: #4b5563;
    background-color: #eef2ff;
    border-bottom: 1px solid #c7d2fe;

    strong {
      margin-right: 0.625rem;
      font-weight: 600;
      color: #111827;
    }

    /* The product again, since its own heading may have scrolled away. */
    .behind-product {
      margin: 0 0 0.125rem;
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.25rem 0;
      font-size: 0.875rem;

      strong {
        margin-right: 0.5rem;
      }

      .code {
        background-color: #fff;
      }
    }

    button {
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
  }

  .behind-scroll {
    max-height: 18rem;
    overflow: auto;
  }

  .order-link {
    padding: 0;
    font: inherit;
    font-size: 0.75rem;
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

  /* Its own line height, so the text sits in the middle of the pill
     whatever the row's is. */
  .badge {
    padding: 0.0625rem 0.5rem 0.125rem;
    display: inline-flex;
    align-items: center;
    font-size: 0.6875rem;
    font-weight: 600;
    line-height: 1rem;
    text-transform: capitalize;
    vertical-align: middle;
    border-radius: 9999px;
  }

  .print {
    font-weight: 500;
  }

  /* Under the order number, in the same cell. */
  .customer {
    display: block;
    font-size: 0.75rem;
    color: #6b7280;
    white-space: normal;
  }

  .placed {
    font-size: 0.75rem;
    color: #6b7280;
  }

  .orders-link {
    margin: 0 0 0 0.75rem;
    padding: 0;
    font: inherit;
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

  ${(['unfulfilled', 'backordered', 'fulfilled', 'shipped'] as const)
    .map(
      status => `
  .badge.${status} {
    color: ${statusColors[status].color};
    background-color: ${statusColors[status].backgroundColor};
  }`
    )
    .join('')}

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

  .strip {
    margin: 0.75rem 0 0;
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    border: 1px solid #d1d5db;
    border-radius: 0.3125rem;
    /* Keeps the raised selected cell under the bars pinned above the list. */
    isolation: isolate;
  }

  .cell {
    padding: 0.4375rem 0.4375rem 0.5rem;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 0.25rem;
    min-width: 0;
    font-family: inherit;
    text-align: left;
    background-color: #f9fafb;
    border: none;

    /* The line between two cells, drawn over the edge of the one before. */
    & + .cell {
      box-shadow: -1px 0 0 #d1d5db;
    }

    &:first-child {
      border-radius: calc(0.3125rem - 1px) 0 0 calc(0.3125rem - 1px);
    }

    &:last-child {
      border-radius: 0 calc(0.3125rem - 1px) calc(0.3125rem - 1px) 0;
    }

    /* The selected cell's border sits on top of the strip's own border and
       the lines either side of it. */
    &.active {
      position: relative;
      z-index: 1;
    }
  }

  button.cell:not(:disabled) {
    cursor: pointer;

    &:hover:not(.active) {
      background-color: #f3f4f6;
    }

    &:focus-visible {
      outline: 2px solid #1c44b9;
      outline-offset: -2px;
    }
  }

  .cell-label {
    display: flex;
    align-items: center;
    gap: 0.3125rem;
    font-size: 0.625rem;
    font-weight: 600;
    color: #6b7280;
    text-transform: uppercase;
    letter-spacing: 0.01em;
    line-height: 1.2;
  }

  .cell-value {
    font-size: 0.9375rem;
    font-weight: 700;
    color: #111827;
    line-height: 1;
    font-variant-numeric: tabular-nums;
  }

  .cell:disabled .cell-value,
  .cell.removed .cell-value {
    font-weight: 500;
    color: #6b7280;
  }

  .strip button.cell:disabled .dot {
    background-color: #d1d5db;
  }

  .cell.personalized.active {
    background-color: #eef2ff;
    box-shadow: 0 0 0 1px #1c44b9, inset 0 0 0 0.5px #1c44b9;

    .cell-label,
    .cell-value {
      color: #1c44b9;
    }
  }

  ${(['unfulfilled', 'backordered', 'fulfilled', 'shipped'] as const)
    .map(
      status => `
  .cell.${status} {
    .dot {
      background-color: ${statusColors[status].dot};
    }

    &.active {
      background-color: ${statusColors[status].backgroundColor};
      box-shadow: 0 0 0 1px ${statusColors[status].color}, inset 0 0 0 0.5px ${statusColors[status].color};

      .cell-label,
      .cell-value {
        color: ${statusColors[status].color};
      }
    }
  }
`
    )
    .join('')}

  /* The colors of a product nobody ordered, under its grid. */
  .unsold-parts {
    margin: 0.875rem 0 0;
    padding: 0.625rem 0.875rem 0.75rem;
    font-size: 0.75rem;
    color: #6b7280;
    background-color: #f9fafb;
    border: 1px solid #e5e7eb;
    border-radius: 0.3125rem;

    /* The name and count of a group to the left, what is in it to the
       right. */
    .part {
      margin: 0.5rem 0 0;
      display: grid;
      grid-template-columns: 6rem minmax(0, 1fr);
      gap: 0.25rem 0.75rem;
      align-items: start;
    }

    .part-label {
      margin: 0;
      line-height: 1.25rem;
      color: #4b5563;

      span {
        color: #9ca3af;
      }
    }

    ul {
      margin: 0;
      padding: 0;
      list-style: none;
    }

    .colors {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(8.5rem, 1fr));
      gap: 0.125rem 1rem;

      li {
        min-width: 0;
        height: 1.25rem;
        display: flex;
        align-items: center;
        gap: 0.375rem;
      }
    }

    .sizes {
      display: flex;
      flex-wrap: wrap;
      gap: 0.3125rem;

      li {
        padding: 0 0.4375rem;
        line-height: 1.125rem;
        background-color: #fff;
        border: 1px solid #e5e7eb;
        border-radius: 0.25rem;
      }
    }

    .name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .swatch {
      height: 0.75rem;
      width: 0.75rem;
    }

    /* Takes a color's place at the end of the list. */
    .more {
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
  }

  .unsold-parts-head {
    margin: 0;
    font-weight: 600;
    color: #374151;
  }

  /* The products nobody ordered: a quieter card than the ones above, with
     a row per product. */
  .unsold {
    margin: 1.25rem 0 0;
    padding: 0.875rem 1.125rem 1rem;
    background-color: #f9fafb;
    border: 1px solid #e5e7eb;
    border-radius: 0.375rem;

    h4 {
      margin: 0 0 0.625rem;
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 0.5rem;
      font-size: 0.8125rem;
      font-weight: 600;
      color: #374151;

      span {
        font-weight: 400;
        color: #6b7280;
      }
    }

    ul {
      margin: 0;
      padding: 0;
      list-style: none;
      background-color: #fff;
      border: 1px solid #e5e7eb;
      border-radius: 0.3125rem;
    }

    /* One product to a row, with a line between rows. */
    li {
      padding: 0.4375rem 0.75rem;
      display: flex;
      align-items: center;
      gap: 0.5rem;
      font-size: 0.8125rem;
      color: #4b5563;

      & + li {
        border-top: 1px solid #e5e7eb;
      }
    }
  }

  /* Wider than the text by the cells' side padding, so a striped row has
     room either side of what it holds. */
  .grid-scroll {
    margin: 0.875rem -0.5rem 0;
    overflow-x: auto;

    /* The size columns sit close, so a long run of sizes fits. */
    .number:not(.total) {
      padding-left: 0.375rem;
      padding-right: 0.375rem;
    }
  }

  table {
    width: 100%;
    border-collapse: collapse;
    font-variant-numeric: tabular-nums;
  }

  th,
  td {
    padding: 0.4375rem 0.625rem;
    font-size: 0.8125rem;
    font-weight: 400;
    color: #111827;
    text-align: left;
    white-space: nowrap;
    border-bottom: 1px solid #d1d5db;
  }

  th:first-child {
    padding-left: 0.5rem;
  }

  tbody tr:nth-child(even) th,
  tbody tr:nth-child(even) td {
    background-color: #f4f5f7;
  }

  thead th {
    font-size: 0.6875rem;
    font-weight: 600;
    color: #6b7280;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    border-bottom: 1px solid #9ca3af;
  }

  tbody tr:last-child th,
  tbody tr:last-child td {
    border-bottom: none;
  }

  .color {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
  }

  .swatch {
    flex-shrink: 0;
    height: 0.875rem;
    width: 0.875rem;
    border: 1px solid rgba(0, 0, 0, 0.25);
    border-radius: 9999px;
    box-shadow: 0 1px 2px 0 rgb(0 0 0 / 0.05);
  }

  .number {
    text-align: right;
  }

  .zero {
    color: #9ca3af;
  }

  .total {
    padding-right: 0.5rem;
    font-weight: 600;
  }

  tfoot th,
  tfoot td {
    font-weight: 600;
    border-top: 1px solid #9ca3af;
    border-bottom: none;
  }

  .footnote {
    margin: 1.25rem 0 0;
    font-size: 0.75rem;
    color: #6b7280;
    line-height: 1.5;
  }

  .sizes-card {
    background-color: #f9fafb;
  }

  /* One tile per size, wrapping onto as many rows as they need, so there is
     never anything to scroll sideways. */
  .size-tiles {
    margin: 0.75rem 0 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 0.375rem;
    list-style: none;

    /* A tile is as wide as its size's name needs, and no narrower than a
       short one, so "One Size" stays inside its border. */
    li {
      box-sizing: border-box;
      min-width: 3.5rem;
      padding: 0.3125rem 0.5rem 0.375rem;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 0.0625rem;
      background-color: #fff;
      border: 1px solid #e5e7eb;
      border-radius: 0.3125rem;
    }

    .size {
      font-size: 0.6875rem;
      font-weight: 600;
      color: #6b7280;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      white-space: nowrap;
    }

    .units {
      font-size: 0.875rem;
      font-weight: 600;
      color: #111827;
      font-variant-numeric: tabular-nums;
    }
  }
`;
