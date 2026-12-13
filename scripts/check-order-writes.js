/*
 * Checks that the dashboard's order writes change orders in place and never
 * write a store's whole `orders` array back, which would erase an order the
 * storefront pushed in the meantime.
 *
 * It starts its own throwaway mongod on 127.0.0.1 with an empty temporary
 * data directory, and deletes that directory when it finishes. It reads no
 * .env file and never connects to any other database, so it is safe to run
 * anywhere that has `mongod` installed:
 *
 *   yarn check:order-writes
 *
 * Synthetic orders only. Each section prints one line when it passes; a
 * failed assertion stops the run with a non-zero exit. Run it after any
 * change to db/order.ts, db/store.ts or an API route that writes a store.
 */
const assert = require('assert');
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { MongoClient, ObjectId } = require('mongodb');
const compileForCheck = require('./lib/compileForCheck');

if (spawnSync('mongod', ['--version']).error) {
  console.error('mongod is not installed, so this check cannot run.');
  process.exit(1);
}

const build = compileForCheck('check-order-writes', [
  'db/order.ts',
  'db/store.ts',
  'utils/order.ts',
]);
const orderDb = require(build + '/db/order.js');
const storeDb = require(build + '/db/store.js');
const { handleUpdateOrderStatus } = require(build + '/utils/order.js');

// --- synthetic data --------------------------------------------------------

const item = (id, status) => ({
  id,
  name: 'Item ' + id,
  quantity: 1,
  status: {
    current: status,
    meta: { Unfulfilled: { user: 'system', updatedAt: 'then' } },
  },
});

const order = (orderId, orderStatus, statuses, meta = {}) => ({
  orderId,
  orderStatus,
  items: statuses.map((s, i) => item(`${orderId}-${i}`, s)),
  meta: { receiptPrinted: false, ...meta },
});

const seedOrders = () => [
  order('A', 'Unfulfilled', ['Unfulfilled', 'Backordered', 'Canceled']),
  order('B', 'PartiallyShipped', ['Shipped', 'Unfulfilled', 'Fulfilled']),
  order('C', 'Fulfilled', ['Fulfilled', 'Fulfilled']),
  order('D', 'Unfulfilled', ['Unfulfilled', 'Fulfilled'], {
    receiptPrinted: true,
  }),
  order('E', 'Shipped', ['Shipped']),
  order('F', 'Canceled', ['Canceled']),
  // Status out of step with its items, as old data can be.
  order('G', 'Fulfilled', ['Unfulfilled']),
];

const lateOrder = () => order('LATE', 'Unfulfilled', ['Unfulfilled']);

// --- what the code did before, as plain functions over the orders array ----
// These are the old read-modify-write bodies. The new updates must leave the
// orders that were there exactly as these would have.

const oldFulfillAll = (orders, orderId, userId) =>
  orders.map(o =>
    o.orderId !== orderId
      ? o
      : {
          ...o,
          orderStatus:
            o.orderStatus === 'PartiallyShipped'
              ? 'PartiallyShipped'
              : 'Fulfilled',
          items: o.items.map(i =>
            i.status.current === 'Unfulfilled' ||
            i.status.current === 'Backordered'
              ? {
                  ...i,
                  status: {
                    current: 'Fulfilled',
                    meta: {
                      ...i.status.meta,
                      Fulfilled: { user: userId, updatedAt: 'T' },
                    },
                  },
                }
              : i
          ),
        }
  );

const oldUnmark = (orders, orderId) =>
  orders.map(o =>
    o.orderId === orderId
      ? { ...o, meta: { ...o.meta, receiptPrinted: false } }
      : o
  );

const oldMark = (orders, orderIds) =>
  orders.map(o =>
    orderIds.includes(o.orderId) && o.orderStatus === 'Unfulfilled'
      ? { ...o, meta: { ...o.meta, receiptPrinted: true } }
      : o
  );

const oldShip = (orders, userId) =>
  orders.map(o =>
    handleUpdateOrderStatus(
      o,
      o.items.map(i =>
        i.status.current === 'Fulfilled'
          ? {
              ...i,
              status: {
                current: 'Shipped',
                meta: {
                  ...i.status.meta,
                  Shipped: { user: userId, updatedAt: 'T' },
                },
              },
            }
          : i
      )
    )
  );

// Timestamps written during the run become 'T' so results can be compared.
const normalize = orders =>
  JSON.parse(
    JSON.stringify(orders, (key, value) =>
      key === 'updatedAt' && value !== 'then' ? 'T' : value
    )
  );

// --- throwaway mongod ------------------------------------------------------

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

async function startMongod() {
  const dbPath = fs.mkdtempSync(path.join(os.tmpdir(), 'check-order-writes-'));
  const port = await freePort();
  const child = spawn(
    'mongod',
    ['--dbpath', dbPath, '--port', String(port), '--bind_ip', '127.0.0.1'],
    { stdio: 'ignore' }
  );
  const client = new MongoClient(`mongodb://127.0.0.1:${port}`, {
    serverSelectionTimeoutMS: 30000,
  });
  await client.connect();
  return {
    client,
    stop: async () => {
      await client.close();
      child.kill();
      await new Promise(resolve => child.on('exit', resolve));
      fs.rmSync(dbPath, { recursive: true, force: true });
    },
  };
}

// A Db whose `stores` collection pushes an order, the way the storefront
// does, immediately after any read of a whole store and before the write
// that follows it.
function dbWithOrderArrivingAfterRead(db, storeId, arriving) {
  const real = db.collection('stores');
  let pushed = false;
  const stores = new Proxy(real, {
    get(target, prop) {
      if (prop === 'findOne') {
        return async (...args) => {
          const found = await target.findOne(...args);
          if (!pushed) {
            pushed = true;
            await target.updateOne(
              { _id: storeId },
              { $push: { orders: arriving } }
            );
          }
          return found;
        };
      }
      const value = target[prop];
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return { collection: () => stores, arrived: () => pushed };
}

async function main() {
  const { client, stop } = await startMongod();
  try {
    const db = client.db('check-order-writes');
    const stores = db.collection('stores');

    const seed = async () => {
      const _id = new ObjectId();
      await stores.insertOne({
        _id,
        name: 'Check store',
        products: [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }],
        orders: seedOrders(),
      });
      return _id;
    };
    const ordersOf = async _id =>
      normalize((await stores.findOne({ _id })).orders);
    const push = _id =>
      stores.updateOne({ _id }, { $push: { orders: lateOrder() } });

    // Every case: the orders that were there end up as the old code would
    // have left them, and an order that arrives mid-way is still there.
    const check = async (label, expected, run) => {
      const _id = await seed();
      const racing = dbWithOrderArrivingAfterRead(db, _id, lateOrder());
      const returned = await run(racing, String(_id));
      // An update that does not read first gives the order no gap to arrive
      // in, so there it arrives before a second run. One that does read must
      // have kept it, which the comparison below checks.
      if (!racing.arrived()) {
        await push(_id);
        await run(db, String(_id));
      }
      const after = await ordersOf(_id);
      assert.deepStrictEqual(
        after,
        normalize([...expected(seedOrders()), lateOrder()]),
        label
      );
      assert.ok(returned, label + ': returns the store');
      assert.strictEqual(String(returned._id), String(_id));
      console.log('ok  ' + label);
    };

    for (const orderId of ['A', 'B', 'C', 'D', 'G', 'missing']) {
      await check(
        `mark all unfulfilled items fulfilled, order ${orderId}`,
        orders => oldFulfillAll(orders, orderId, 'user1'),
        (d, id) =>
          orderDb.updateAllUnfulfilledOrderItemsToFulfilled(
            d,
            id,
            orderId,
            'user1'
          )
      );
    }

    for (const orderId of ['D', 'A', 'missing']) {
      await check(
        `unmark receipt printed, order ${orderId}`,
        orders => oldUnmark(orders, orderId),
        (d, id) => orderDb.unmarkReceiptPrintedForOrder(d, id, orderId)
      );
    }

    for (const orderIds of [['A', 'B', 'D', 'G'], ['A'], []]) {
      await check(
        `mark receipts printed, orders [${orderIds}]`,
        orders => oldMark(orders, orderIds),
        (d, id) => orderDb.markReceiptsPrintedForOrders(d, id, orderIds)
      );
    }

    await check(
      'trigger shipment',
      orders => oldShip(orders, 'user1'),
      (d, id) => orderDb.shipAllFulfilledOrderItems(d, id, 'user1')
    );

    // Trigger shipment with the order arriving between its read and write,
    // which is the case the Proxy above sets up, checked on its own.
    {
      const _id = await seed();
      const racing = dbWithOrderArrivingAfterRead(db, _id, lateOrder());
      await orderDb.shipAllFulfilledOrderItems(racing, String(_id), 'user1');
      const after = await ordersOf(_id);
      assert.deepStrictEqual(after[after.length - 1], normalize(lateOrder()));
      console.log('ok  trigger shipment keeps an order placed mid-way');
    }

    // Trigger shipment on a store with nothing to ship.
    {
      const _id = new ObjectId();
      await stores.insertOne({ _id, products: [], orders: [] });
      const result = await orderDb.shipAllFulfilledOrderItems(
        db,
        String(_id),
        'user1'
      );
      assert.deepStrictEqual(result.orders, []);
      console.log('ok  trigger shipment with no orders');
    }

    // Deleting a store product touches products only.
    {
      const _id = await seed();
      const result = await storeDb.removeProductFromStore(
        db,
        String(_id),
        'p2'
      );
      assert.deepStrictEqual(
        result.products.map(p => p.id),
        ['p1', 'p3']
      );
      assert.deepStrictEqual(await ordersOf(_id), normalize(seedOrders()));
      await assert.rejects(
        storeDb.removeProductFromStore(db, String(new ObjectId()), 'p2')
      );
      console.log('ok  delete store product');
    }

    // updateStore drops `orders` however it is spelled.
    {
      const _id = await seed();
      await push(_id);
      const result = await storeDb.updateStore(db, String(_id), {
        name: 'Renamed',
        orders: [],
        'orders.0.orderStatus': 'Canceled',
      });
      assert.strictEqual(result.name, 'Renamed');
      assert.deepStrictEqual(
        await ordersOf(_id),
        normalize([...seedOrders(), lateOrder()])
      );
      console.log('ok  updateStore never writes orders');
    }

    console.log('\nAll order-write checks passed.');
  } finally {
    await stop();
  }
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
