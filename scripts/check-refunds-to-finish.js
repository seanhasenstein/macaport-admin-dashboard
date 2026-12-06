/*
 * Checks the "refunds to finish" count on the homepage and /stores tables
 * against the store page. The tables get it from a Mongo aggregation
 * (db/store.ts); the store page counts with refundToFinish() in
 * utils/store.ts. The two are written separately and must agree, so this
 * compares them for every store.
 *
 * Read-only: it runs the two table queries and reads each store's orders.
 * DATABASE_URL must be given on the command line (it does not read
 * .env.local), and must name the database. Nothing from it is printed.
 *
 *   DATABASE_URL='<connection string>' node scripts/check-refunds-to-finish.js
 *
 * Prints a line for each store with refunds to finish, a line for any
 * store where the two counts differ, and exits non-zero if any do. Run it
 * after any change to REFUND_TO_FINISH in db/store.ts or to refundToFinish().
 */
// A driver or Node warning could otherwise print the connection string.
process.noDeprecation = true;

const path = require('path');
const { MongoClient } = require('mongodb');
const compileForCheck = require('./lib/compileForCheck');

const hideUrl = text =>
  String(text).replace(/mongodb(\+srv)?:\/\/\S+/g, '[connection string]');

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_URL is required.');
  }
  if (!new URL(url).pathname.replace(/^\//, '')) {
    throw new Error(
      'DATABASE_URL must name the database (…mongodb.net/<database>).'
    );
  }

  const build = compileForCheck('check-refunds-to-finish', [
    'db/store.ts',
    'utils/store.ts',
  ]);
  const { getHomepageStores, getPaginatedStores } = require(path.join(
    build,
    'db/store.js'
  ));
  const { refundToFinish } = require(path.join(build, 'utils/store.js'));

  const client = await MongoClient.connect(url);
  try {
    const db = client.db();
    const started = Date.now();
    const homepage = await getHomepageStores(db);
    const homepageMs = Date.now() - started;
    const all = await getPaginatedStores({
      db,
      currentPage: 1,
      pageSize: 100000,
      statusFilter: 'all',
      onlyUnfulfilled: false,
    });
    const fromTable = new Map(
      all.stores.map(s => [String(s._id), s.refundsToFinish])
    );
    const onHomepage = new Set(homepage.map(s => String(s._id)));

    let stores = 0;
    let withRefunds = 0;
    let mismatches = 0;
    const cursor = db
      .collection('stores')
      .find({}, { projection: { orders: 1 } });
    for await (const store of cursor) {
      const id = String(store._id);
      const counted = (store.orders || []).filter(refundToFinish).length;
      const table = fromTable.get(id);
      stores += 1;
      if (counted > 0) withRefunds += 1;
      if (counted !== table) {
        mismatches += 1;
        console.log(`MISMATCH ${id}: store page ${counted}, table ${table}`);
      } else if (counted > 0) {
        console.log(
          `ok ${id}: ${counted} to finish, ${
            onHomepage.has(id) ? 'on' : 'NOT on'
          } the homepage`
        );
        // A store with a refund to finish must stay on the homepage.
        if (!onHomepage.has(id)) mismatches += 1;
      }
    }
    console.log(
      `${stores} stores, ${withRefunds} with refunds to finish, ${mismatches} mismatches, homepage query ${homepageMs}ms`
    );
    if (mismatches > 0) process.exitCode = 1;
  } finally {
    await client.close();
  }
}

main().catch(err => {
  console.error(hideUrl(err && err.message ? err.message : err).slice(0, 300));
  process.exit(1);
});
