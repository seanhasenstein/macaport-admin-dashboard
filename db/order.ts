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

// Marks every Fulfilled item in the store Shipped and brings each order's
// status in line. Which orders change, and to what status, is worked out from
// one read; the write then names those orders by id, so an order the
// storefront adds in between is left alone.
export async function shipAllFulfilledOrderItems(
  db: Db,
  storeId: string,
  userId: string
) {
  const store = await db
    .collection<StoreWithId>('stores')
    .findOne({ _id: new ObjectId(storeId) });
  if (!store) throw new Error('Invalid store ID provided.');

  const now = new Date().toISOString();
  const orderIdsWithItemsToShip: string[] = [];
  const orderIdsByNewStatus: Record<string, string[]> = {};

  store.orders.forEach(order => {
    let hasItemToShip = false;
    const updatedOrderItems = order.items.map(item => {
      if (item.status.current === 'Fulfilled') {
        hasItemToShip = true;
        return {
          ...item,
          status: {
            current: 'Shipped' as const,
            meta: {
              ...item.status.meta,
              Shipped: { user: userId, updatedAt: now },
            },
          },
        };
      }
      return item;
    });

    if (hasItemToShip) orderIdsWithItemsToShip.push(order.orderId);

    const newStatus = handleUpdateOrderStatus(
      order,
      updatedOrderItems
    ).orderStatus;
    if (newStatus !== order.orderStatus) {
      (orderIdsByNewStatus[newStatus] ??= []).push(order.orderId);
    }
  });

  const $set: Record<string, unknown> = { updatedAt: formatISO(new Date()) };
  const arrayFilters: Record<string, unknown>[] = [];

  if (orderIdsWithItemsToShip.length > 0) {
    $set['orders.$[order].items.$[item].status.current'] = 'Shipped';
    $set['orders.$[order].items.$[item].status.meta.Shipped'] = {
      user: userId,
      updatedAt: now,
    };
    arrayFilters.push(
      { 'order.orderId': { $in: orderIdsWithItemsToShip } },
      { 'item.status.current': 'Fulfilled' }
    );
  }

  Object.entries(orderIdsByNewStatus).forEach(([status, orderIds], index) => {
    const name = `status${index}`;
    $set[`orders.$[${name}].orderStatus`] = status;
    arrayFilters.push({ [`${name}.orderId`]: { $in: orderIds } });
  });

  const result = await db
    .collection<StoreWithId>('stores')
    .findOneAndUpdate(
      { _id: new ObjectId(storeId) },
      { $set },
      { arrayFilters, returnDocument: 'after' }
    );

  return result.value;
}
