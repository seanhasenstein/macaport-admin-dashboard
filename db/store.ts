import { Db, ObjectId, WithoutId } from 'mongodb';
import { formatISO } from 'date-fns';
import {
  Order,
  Store,
  StoreProduct,
  Color,
  ProductSku,
  StoreStatusFilter,
  StoresTableStore,
} from '../interfaces';
import { createId } from '../utils';
import { STILL_TO_FULFILL } from '../utils/refund';

interface StoreWithId extends Omit<Store, '_id'> {
  _id: ObjectId;
}

export async function getStoreById(db: Db, id: string) {
  const result = await db
    .collection('stores')
    .findOne<Store>({ _id: new ObjectId(id) });
  if (!result) throw new Error('Invalid store ID provided.');
  return result;
}

/**
 * Pulls EVERY store with its full embedded `products[]` and `orders[]`.
 * In production that is ~270 MB / ~2.7M JS objects per call (measured
 * 2026-09-28) and takes minutes. Do not use this for anything user-facing;
 * write a filtered/projected query or an aggregation instead.
 */
export async function getStores(db: Db) {
  const result = await db.collection<Store>('stores').find().toArray();
  return result;
}

// ---------------------------------------------------------------------------
// Stores-table aggregation
//
// The homepage and /stores tables render 8 scalar fields per store. Both used
// to fetch every store document (with all embedded products and orders) and
// reduce them in JS. The stages below do the same reduction inside Mongo so
// only ~300 bytes per store cross the wire.
//
// Behavior must match the old JS exactly:
//   - store status: utils/index.ts getStoreStatus (real Date comparison, so we
//     use $dateFromString — openDate/closeDate are ISO strings WITH UTC offsets
//     and a lexicographic compare would be wrong near midnight boundaries)
//   - order tallies: an 'Unfulfilled' order with meta.receiptPrinted === true
//     counts as printed, not unfulfilled (see utils/store.ts
//     getStoresOrderStatusNumbers for the same rule on the store page)
// ---------------------------------------------------------------------------

const FAR_FUTURE = new Date('9999-01-01T00:00:00Z');
const SETTLED_ORDER_STATUSES = ['Shipped', 'Canceled'];

// A refund someone still has to finish. Must match refundToFinish in
// utils/store.ts, which the store page counts with:
//   - the card is owed more than has been marked refunded in Stripe
//   - a refund email is failed or still pending
//   - an item paid back in full is still queued to be made and sent
// The item check only runs on orders that have returned items at all
// ($and stops at the first false), so it costs nothing on the rest.
const REFUND_TO_FINISH = {
  $or: [
    {
      $gt: [
        {
          $subtract: [
            { $ifNull: ['$$o.refund.card', 0] },
            { $ifNull: ['$$o.refund.stripeRefunded', 0] },
          ],
        },
        0,
      ],
    },
    {
      $anyElementTrue: {
        $map: {
          input: { $ifNull: ['$$o.refund.emails', []] },
          as: 'e',
          in: { $in: ['$$e.status', ['failed', 'pending']] },
        },
      },
    },
    {
      $and: [
        { $gt: [{ $size: { $ifNull: ['$$o.refund.returnedItems', []] } }, 0] },
        {
          $anyElementTrue: {
            $map: {
              input: { $ifNull: ['$$o.items', []] },
              as: 'i',
              in: {
                $and: [
                  { $in: ['$$i.status.current', STILL_TO_FULFILL] },
                  { $gt: ['$$i.quantity', 0] },
                  {
                    $gte: [
                      {
                        $sum: {
                          $map: {
                            input: {
                              $filter: {
                                input: '$$o.refund.returnedItems',
                                as: 'r',
                                cond: { $eq: ['$$r.id', '$$i.id'] },
                              },
                            },
                            as: 'r',
                            in: '$$r.quantity',
                          },
                        },
                      },
                      '$$i.quantity',
                    ],
                  },
                ],
              },
            },
          },
        },
      ],
    },
  ],
};

// An order still in hand with at least one item waiting on stock. It is
// also counted under its own status: this says why it is waiting.
const HAS_BACKORDERED_ITEM = {
  $and: [
    { $not: { $in: ['$$o.orderStatus', SETTLED_ORDER_STATUSES] } },
    {
      $anyElementTrue: {
        $map: {
          input: { $ifNull: ['$$o.items', []] },
          as: 'i',
          in: {
            $and: [
              { $eq: ['$$i.status.current', 'Backordered'] },
              { $gt: ['$$i.quantity', 0] },
            ],
          },
        },
      },
    },
  ],
};

function orderCount(cond: Record<string, unknown>) {
  return { $size: { $filter: { input: '$$orders', as: 'o', cond } } };
}

/**
 * Single pass over the raw store document that emits the table row plus the
 * helper fields (_openAt, _closeAt, _outstanding) later stages need. This
 * must be the first heavy stage so nothing downstream ever sees a full
 * 1 MB document (important for $sort and $facet memory limits).
 */
function storesTableRowStage() {
  return {
    $project: {
      _id: 1,
      name: 1,
      openDate: 1,
      closeDate: 1,
      _openAt: {
        $dateFromString: {
          dateString: '$openDate',
          onError: null,
          onNull: null,
        },
      },
      _closeAt: {
        $dateFromString: {
          dateString: '$closeDate',
          onError: FAR_FUTURE, // '' or garbage → never closes
          onNull: FAR_FUTURE,
        },
      },
      products: { $size: { $ifNull: ['$products', []] } },
      ordersCount: { $size: { $ifNull: ['$orders', []] } },
      _outstanding: {
        $let: {
          vars: { orders: { $ifNull: ['$orders', []] } },
          in: orderCount({
            $not: { $in: ['$$o.orderStatus', SETTLED_ORDER_STATUSES] },
          }),
        },
      },
      refundsToFinish: {
        $let: {
          vars: { orders: { $ifNull: ['$orders', []] } },
          in: orderCount(REFUND_TO_FINISH),
        },
      },
      backordered: {
        $let: {
          vars: { orders: { $ifNull: ['$orders', []] } },
          in: orderCount(HAS_BACKORDERED_ITEM),
        },
      },
      ordersStatusTotals: {
        $let: {
          vars: { orders: { $ifNull: ['$orders', []] } },
          in: {
            unfulfilled: orderCount({
              $and: [
                { $eq: ['$$o.orderStatus', 'Unfulfilled'] },
                { $ne: ['$$o.meta.receiptPrinted', true] },
              ],
            }),
            printed: orderCount({
              $or: [
                { $eq: ['$$o.orderStatus', 'Printed'] },
                {
                  $and: [
                    { $eq: ['$$o.orderStatus', 'Unfulfilled'] },
                    { $eq: ['$$o.meta.receiptPrinted', true] },
                  ],
                },
              ],
            }),
            fulfilled: orderCount({ $eq: ['$$o.orderStatus', 'Fulfilled'] }),
            partiallyShipped: orderCount({
              $eq: ['$$o.orderStatus', 'PartiallyShipped'],
            }),
            shipped: orderCount({ $eq: ['$$o.orderStatus', 'Shipped'] }),
            canceled: orderCount({ $eq: ['$$o.orderStatus', 'Canceled'] }),
            total: { $size: '$$orders' },
          },
        },
      },
    },
  };
}

function storeStatusStage(now: Date) {
  return {
    $addFields: {
      _status: {
        $switch: {
          branches: [
            { case: { $lt: [now, '$_openAt'] }, then: 'upcoming' },
            { case: { $lt: [now, '$_closeAt'] }, then: 'open' },
          ],
          default: 'closed',
        },
      },
    },
  };
}

const stripHelperFieldsStage = {
  $project: {
    _openAt: 0,
    _closeAt: 0,
    _status: 0,
    _outstanding: 0,
    _group: 0,
    _sortKey: 0,
  },
};

/**
 * Homepage work queue: open + upcoming stores, plus closed stores that still
 * have an order that is neither Shipped nor Canceled, or a refund left to
 * finish. Ordered closed → open →
 * upcoming; closed and open by closeDate ascending (no closeDate sorts last),
 * upcoming by openDate ascending.
 */
export async function getHomepageStores(db: Db, now = new Date()) {
  const pipeline = [
    storesTableRowStage(),
    storeStatusStage(now),
    {
      $match: {
        $or: [
          { _status: { $in: ['open', 'upcoming'] } },
          { _outstanding: { $gt: 0 } },
          // A closed store whose orders have all shipped or been canceled
          // still belongs here while a refund on one of them is unfinished.
          { refundsToFinish: { $gt: 0 } },
        ],
      },
    },
    {
      $addFields: {
        _group: {
          $switch: {
            branches: [
              { case: { $eq: ['$_status', 'closed'] }, then: 0 },
              { case: { $eq: ['$_status', 'open'] }, then: 1 },
            ],
            default: 2,
          },
        },
        _sortKey: {
          $cond: [{ $eq: ['$_status', 'upcoming'] }, '$_openAt', '$_closeAt'],
        },
      },
    },
    { $sort: { _group: 1, _sortKey: 1, _id: 1 } },
    stripHelperFieldsStage,
  ];

  return db
    .collection<Store>('stores')
    .aggregate<StoresTableStore>(pipeline)
    .toArray();
}

// ---------------------------------------------------------------------------
// Orders for the all-stores sales figures
// ---------------------------------------------------------------------------

export interface StoreOrdersForStats {
  _id: string;
  name: string;
  openDate?: string;
  closeDate?: string | null;
  orders: Order[];
}

/**
 * The orders placed from `from` up to (not including) `to`, by store, for
 * the sales figures on the homepage. With no dates it is every order.
 *
 * Each order is cut down inside Mongo to the fields utils/storeStats.ts
 * reads for money and unit counts (no customer, address, images or
 * personalization), so a year of orders is a few megabytes rather than the
 * hundreds a full store document would be. Anything that needs more of an
 * order than that must not use this.
 */
export async function getOrdersForStats(
  db: Db,
  from: Date | null,
  to: Date | null
) {
  // createdAt is an ISO string; one that cannot be read is left out.
  const placed = {
    $convert: {
      input: '$$o.createdAt',
      to: 'date',
      onError: null,
      onNull: null,
    },
  };
  const pipeline = [
    {
      $project: {
        name: 1,
        openDate: 1,
        closeDate: 1,
        orders: {
          $map: {
            input: {
              $filter: {
                input: { $ifNull: ['$orders', []] },
                as: 'o',
                cond: {
                  $let: {
                    vars: { at: placed },
                    in:
                      from && to
                        ? {
                            $and: [
                              { $gte: ['$$at', from] },
                              { $lt: ['$$at', to] },
                            ],
                          }
                        : { $ne: ['$$at', null] },
                  },
                },
              },
            },
            as: 'o',
            in: {
              orderId: '$$o.orderId',
              createdAt: '$$o.createdAt',
              orderStatus: '$$o.orderStatus',
              // For the list of latest orders: a name and no more.
              customer: {
                firstName: '$$o.customer.firstName',
                lastName: '$$o.customer.lastName',
              },
              meta: { receiptPrinted: '$$o.meta.receiptPrinted' },
              // An old order without one still adds up, to nothing.
              summary: { $ifNull: ['$$o.summary', {}] },
              refund: {
                card: '$$o.refund.card',
                amount: '$$o.refund.amount',
                returnedItems: '$$o.refund.returnedItems',
              },
              items: {
                $map: {
                  input: { $ifNull: ['$$o.items', []] },
                  as: 'i',
                  in: {
                    id: '$$i.id',
                    name: '$$i.name',
                    quantity: '$$i.quantity',
                    itemTotal: '$$i.itemTotal',
                    status: { current: '$$i.status.current' },
                    sku: {
                      storeProductId: '$$i.sku.storeProductId',
                      size: { price: '$$i.sku.size.price' },
                    },
                  },
                },
              },
              // Read by orderAdjustments() on orders from the old programs.
              sheboyganLutheranStaffDiscount:
                '$$o.sheboyganLutheranStaffDiscount',
              switchFitnessDiscount: '$$o.switchFitnessDiscount',
              teacherAppreciation: '$$o.teacherAppreciation',
            },
          },
        },
      },
    },
    { $match: { 'orders.0': { $exists: true } } },
  ];

  return db
    .collection<Store>('stores')
    .aggregate<StoreOrdersForStats>(pipeline)
    .toArray();
}

type GetPaginatedStores = {
  db: Db;
  currentPage: number;
  pageSize: number;
  statusFilter: StoreStatusFilter;
  onlyUnfulfilled: boolean;
  now?: Date;
};

/**
 * /stores: optional status filter and "only stores with unfulfilled orders"
 * filter, sorted by openDate descending then name, paginated in Mongo.
 */
export async function getPaginatedStores({
  db,
  currentPage,
  pageSize,
  statusFilter,
  onlyUnfulfilled,
  now = new Date(),
}: GetPaginatedStores) {
  const limit = pageSize;
  const skip = (currentPage - 1) * limit;

  const pipeline = [
    // Cheap pre-filter on the raw docs before the projection pass.
    ...(onlyUnfulfilled
      ? [{ $match: { 'orders.orderStatus': 'Unfulfilled' } }]
      : []),
    storesTableRowStage(),
    storeStatusStage(now),
    ...(statusFilter !== 'all' ? [{ $match: { _status: statusFilter } }] : []),
    { $sort: { _openAt: -1, name: 1, _id: 1 } },
    {
      // $facet buffers its input, so it must only ever see the small
      // projected rows — never move it above storesTableRowStage().
      $facet: {
        count: [{ $count: 'count' }],
        stores: [{ $skip: skip }, { $limit: limit }, stripHelperFieldsStage],
      },
    },
  ];

  const [result] = await db
    .collection<Store>('stores')
    .aggregate<{ count: { count: number }[]; stores: StoresTableStore[] }>(
      pipeline
    )
    .toArray();

  return {
    stores: result?.stores ?? [],
    count: result?.count[0]?.count ?? 0,
  };
}

/**
 * Only the stores that sell the given inventory product, and only their
 * products array — used when an inventory product is edited.
 */
export async function getStoresWithInventoryProduct(
  db: Db,
  inventoryProductId: string
) {
  return db
    .collection<Store>('stores')
    .find(
      { 'products.inventoryProductId': inventoryProductId },
      { projection: { _id: 1, products: 1 } }
    )
    .toArray() as Promise<Pick<Store, '_id' | 'products'>[]>;
}

type StoreWithoutId = Omit<Store, '_id'>;

export async function createStore(db: Db, storeInput: StoreWithoutId) {
  const storeId = createId('str');
  const now = formatISO(new Date());
  const result = await db.collection<WithoutId<Store>>('stores').insertOne({
    ...storeInput,
    storeId,
    orders: [],
    products: [],
    createdAt: now,
    updatedAt: now,
  });
  return { _id: result.insertedId };
}

// Never writes `orders`. The storefront $pushes new orders onto that array at
// any moment, so setting it from a copy read earlier would erase them. Orders
// are changed in place by the functions in db/order.ts instead.
export async function updateStore(
  db: Db,
  id: string,
  updates: Record<string, any>
) {
  const safeUpdates = Object.fromEntries(
    Object.entries(updates).filter(
      ([key]) => key !== 'orders' && !key.startsWith('orders.')
    )
  );
  const result = await db
    .collection<StoreWithId>('stores')
    .findOneAndUpdate(
      { _id: new ObjectId(id) },
      { $set: { ...safeUpdates, updatedAt: formatISO(new Date()) } },
      { upsert: true, returnDocument: 'after' }
    );
  return result.value;
}

export async function addProductToStore(
  db: Db,
  storeId: string,
  product: StoreProduct
) {
  const result = await db
    .collection<StoreWithId>('stores')
    .findOneAndUpdate(
      { _id: new ObjectId(storeId) },
      { $push: { products: product } },
      { upsert: true, returnDocument: 'after' }
    );
  return result.value;
}

export async function removeProductFromStore(
  db: Db,
  storeId: string,
  productId: string
) {
  const result = await db.collection<StoreWithId>('stores').findOneAndUpdate(
    { _id: new ObjectId(storeId) },
    {
      $pull: { products: { id: productId } },
      $set: { updatedAt: formatISO(new Date()) },
    },
    { returnDocument: 'after' }
  );
  if (!result.value) throw new Error('Invalid store ID provided.');
  return result.value;
}

export async function updateStoreProduct(
  db: Db,
  storeId: string,
  productId: string,
  updatedProduct: StoreProduct
) {
  const result = await db.collection<StoreWithId>('stores').findOneAndUpdate(
    { _id: new ObjectId(storeId) },
    { $set: { 'products.$[product]': updatedProduct } },
    {
      arrayFilters: [{ 'product.id': productId }],
      returnDocument: 'after',
    }
  );
  return result.value;
}

export async function updateProductColor(
  db: Db,
  storeId: string,
  productId: string,
  colorId: string,
  updatedColor: Color
) {
  const result = await db.collection<StoreWithId>('stores').findOneAndUpdate(
    { _id: new ObjectId(storeId) },
    { $set: { 'products.$[product].colors.$[color]': updatedColor } },
    {
      arrayFilters: [{ 'product.id': productId }, { 'color.id': colorId }],
      returnDocument: 'after',
    }
  );
  return result.value;
}

export async function updateStoreProductSkuStatus(
  db: Db,
  {
    storeId,
    storeProductId,
    productSkuId,
    updatedProductSku,
  }: {
    storeId: string;
    storeProductId: string;
    productSkuId: string;
    updatedProductSku: ProductSku;
  }
) {
  const result = await db.collection<StoreWithId>('stores').findOneAndUpdate(
    { _id: new ObjectId(storeId) },
    {
      $set: {
        'products.$[product].productSkus.$[productSku]': updatedProductSku,
      },
    },
    {
      arrayFilters: [
        { 'product.id': storeProductId },
        { 'productSku.id': productSkuId },
      ],
    }
  );

  const updatedStoreProduct = result?.value?.products.find(
    (p: StoreProduct) => p.id === storeProductId
  );

  return updatedStoreProduct;
}

export async function deleteStore(db: Db, id: string) {
  const result = await db
    .collection<WithoutId<Store>>('stores')
    .findOneAndDelete({ _id: new ObjectId(id) });
  // The store's orders go with it, so nothing references its benefit now.
  const benefitId = result.value?.benefitId;
  if (benefitId && ObjectId.isValid(benefitId)) {
    await db
      .collection('memberBenefits')
      .deleteOne({ _id: new ObjectId(benefitId) });
  }
  return result.value;
}
