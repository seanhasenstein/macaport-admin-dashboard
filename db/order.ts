import { Db, ObjectId } from 'mongodb';
import { formatISO } from 'date-fns';

import {
  Store,
  OrderStatus,
  Order,
  OrderItemStatus,
  OrderItem,
} from '../interfaces';
import { getNextOrderItemStatus } from '../utils/orderItem';
import { handleUpdateOrderStatus } from '../utils/order';

// One order and the store's name, without loading the rest of the store
// document, which can run to many megabytes.
export async function getOrderById(db: Db, storeId: string, orderId: string) {
  if (!ObjectId.isValid(storeId)) return undefined;
  const result = await db
    .collection<StoreWithId>('stores')
    .findOne(
      { _id: new ObjectId(storeId), 'orders.orderId': orderId },
      { projection: { name: 1, 'orders.$': 1 } }
    );
  const order = result?.orders?.[0];
  if (!order) return undefined;
  return { order, storeName: result?.name ?? '' };
}

export async function updateOrderStatus(
  db: Db,
  storeId: string,
  orderId: string,
  orderStatus: OrderStatus
) {
  const result = await db.collection<StoreWithId>('stores').findOneAndUpdate(
    { _id: new ObjectId(storeId) },
    { $set: { 'orders.$[order].orderStatus': orderStatus } },
    {
      arrayFilters: [{ 'order.orderId': orderId }],
      returnDocument: 'after',
    }
  );
  return result.value;
}

interface OrderItemStatusInput {
  storeId: string;
  orderId: string;
  orderItemId: string;
  order: Order;
  orderItems: OrderItem[];
  userId: string;
  statusToSet?: OrderItemStatus;
}

interface StoreWithId extends Omit<Store, '_id'> {
  _id: ObjectId;
}

export async function updateOrderItemStatus(
  db: Db,
  input: OrderItemStatusInput
) {
  const {
    storeId,
    orderId,
    orderItemId,
    order,
    orderItems,
    userId,
    statusToSet,
  } = input;

  const orderItem = orderItems.find(item => item.id === orderItemId);

  if (orderItem) {
    const nextStatus = statusToSet
      ? statusToSet
      : getNextOrderItemStatus(orderItem.status.current);

    const previousMeta = orderItem.status.meta;

    const updatedStatus = {
      current: nextStatus,
      meta: {
        ...previousMeta,
        [nextStatus]: { user: userId, updatedAt: new Date().toISOString() },
      },
    };

    const updatedOrderItems = orderItems.map(item => {
      if (item.id === orderItemId) {
        return { ...item, status: updatedStatus };
      }
      return item;
    });
    const updatedOrder = handleUpdateOrderStatus(order, updatedOrderItems);
    const updatedOrderStatus = updatedOrder.orderStatus;

    const result = await db.collection<StoreWithId>('stores').findOneAndUpdate(
      { _id: new ObjectId(storeId) },
      {
        $set: {
          'orders.$[order].items.$[item].status': updatedStatus,
          'orders.$[order].orderStatus': updatedOrderStatus,
        },
      },
      {
        arrayFilters: [
          { 'order.orderId': orderId },
          { 'item.id': orderItemId },
        ],
        returnDocument: 'after',
      }
    );

    return result.value;
  }
}

// The three updates below, and shipAllFulfilledOrderItems after them, change
// orders in place with array filters. They must never read the store and
// write `orders` back as a whole: the storefront $pushes a new order onto
// that array at any moment, and a whole-array write would erase it.

export async function updateAllUnfulfilledOrderItemsToFulfilled(
  db: Db,
  storeId: string,
  orderId: string,
  userId: string
) {
  const result = await db.collection<StoreWithId>('stores').findOneAndUpdate(
    { _id: new ObjectId(storeId) },
    {
      $set: {
        'orders.$[order].items.$[item].status.current': 'Fulfilled',
        'orders.$[order].items.$[item].status.meta.Fulfilled': {
          user: userId,
          updatedAt: new Date().toISOString(),
        },
        // A partially shipped order stays partially shipped.
        'orders.$[notPartiallyShipped].orderStatus': 'Fulfilled',
      },
    },
    {
      arrayFilters: [
        { 'order.orderId': orderId },
        { 'item.status.current': { $in: ['Unfulfilled', 'Backordered'] } },
        {
          'notPartiallyShipped.orderId': orderId,
          'notPartiallyShipped.orderStatus': { $ne: 'PartiallyShipped' },
        },
      ],
      returnDocument: 'after',
    }
  );

  return result.value ?? undefined;
}

export async function unmarkReceiptPrintedForOrder(
  db: Db,
  storeId: string,
  orderId: string
) {
  const result = await db.collection<StoreWithId>('stores').findOneAndUpdate(
    { _id: new ObjectId(storeId) },
    { $set: { 'orders.$[order].meta.receiptPrinted': false } },
    {
      arrayFilters: [{ 'order.orderId': orderId }],
      returnDocument: 'after',
    }
  );

  return result.value ?? undefined;
}

export async function markReceiptsPrintedForOrders(
  db: Db,
  storeId: string,
  orderIds: string[]
) {
  const result = await db.collection<StoreWithId>('stores').findOneAndUpdate(
    { _id: new ObjectId(storeId) },
    { $set: { 'orders.$[order].meta.receiptPrinted': true } },
    {
      arrayFilters: [
        {
          'order.orderId': { $in: orderIds },
          'order.orderStatus': 'Unfulfilled',
        },
      ],
      returnDocument: 'after',
    }
  );

  return result.value ?? undefined;
}

// Items that are, or are about to be, shipped by the update below.
const SHIPPING = { $in: ['Shipped', 'Fulfilled'] };

// Marks every Fulfilled item in the store Shipped and brings each order's
// status in line, in one update with no read before it. The filters below are
// matched against the items as they stand when the write runs, before it
// changes them, and say what handleUpdateOrderStatus says of the result. So
// an item someone cancels or fulfills a moment earlier is counted as it now
// is, not as a page or an earlier read had it. If a rule changes there,
// change it here: yarn check:order-writes compares the two.
export async function shipAllFulfilledOrderItems(
  db: Db,
  storeId: string,
  userId: string
) {
  const result = await db.collection<StoreWithId>('stores').findOneAndUpdate(
    { _id: new ObjectId(storeId) },
    {
      $set: {
        updatedAt: formatISO(new Date()),
        'orders.$[order].items.$[item].status.current': 'Shipped',
        'orders.$[order].items.$[item].status.meta.Shipped': {
          user: userId,
          updatedAt: new Date().toISOString(),
        },
        'orders.$[shipped].orderStatus': 'Shipped',
        'orders.$[partly].orderStatus': 'PartiallyShipped',
        'orders.$[canceled].orderStatus': 'Canceled',
        'orders.$[waiting].orderStatus': 'Unfulfilled',
      },
    },
    {
      arrayFilters: [
        { 'order.items.status.current': 'Fulfilled' },
        { 'item.status.current': 'Fulfilled' },
        // Something ships and nothing is left to make.
        {
          'shipped.items': {
            $elemMatch: { 'status.current': SHIPPING },
            $not: {
              $elemMatch: {
                'status.current': {
                  $nin: ['Shipped', 'Fulfilled', 'Canceled'],
                },
              },
            },
          },
        },
        // Something ships and something is left to make.
        {
          $and: [
            { 'partly.items': { $elemMatch: { 'status.current': SHIPPING } } },
            {
              'partly.items': {
                $elemMatch: {
                  'status.current': {
                    $nin: ['Shipped', 'Fulfilled', 'Canceled'],
                  },
                },
              },
            },
          ],
        },
        // Every item is canceled.
        {
          'canceled.items': {
            $type: 'array',
            $not: { $elemMatch: { 'status.current': { $ne: 'Canceled' } } },
          },
        },
        // Nothing ships and something is left to make.
        {
          'waiting.items': {
            $elemMatch: {
              'status.current': { $in: ['Unfulfilled', 'Backordered'] },
            },
            $not: { $elemMatch: { 'status.current': SHIPPING } },
          },
        },
      ],
      returnDocument: 'after',
    }
  );

  if (!result.value) throw new Error('Invalid store ID provided.');
  return result.value;
}
