/*
 * Checks that a database has the Atlas Search index the dashboard's Search
 * box needs, and creates it where it is missing.
 *
 * Search queries an index named "default" (dynamic mapping) on two
 * collections: stores (orders and stores) and inventoryProducts. A database
 * that was wiped or freshly created has neither, and Search then finds
 * nothing.
 *
 * DATABASE_URL must be given on the command line (it does not read
 * .env.local), and must name the database. Nothing from it is printed.
 *
 * Report only, changes nothing:
 *
 *   DATABASE_URL='<connection string>' node scripts/ensure-search-indexes.js
 *
 * Create whatever is missing, then wait until it can be searched (a minute
 * or so). An index that already exists is left alone:
 *
 *   DATABASE_URL='<connection string>' node scripts/ensure-search-indexes.js --apply
 */
// A driver or Node warning could otherwise print the connection string.
process.noDeprecation = true;

const { MongoClient } = require('mongodb');

const COLLECTIONS = ['stores', 'inventoryProducts'];
const INDEX = 'default';
const WAIT_MS = 5000;
const MAX_WAITS = 60;

const hideUrl = text =>
  String(text).replace(/mongodb(\+srv)?:\/\/\S+/g, '[connection string]');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function state(db, name) {
  const [index] = await db.collection(name).listSearchIndexes(INDEX).toArray();
  if (!index) return { exists: false, ready: false, text: 'missing' };
  return {
    exists: true,
    ready: index.queryable === true,
    text: index.queryable ? 'ready' : `not ready yet (${index.status})`,
  };
}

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
  const apply = process.argv.includes('--apply');

  const client = await MongoClient.connect(url);
  try {
    const db = client.db();
    console.log(`database: ${db.databaseName}`);
    const stores = await db.collection('stores').countDocuments();
    console.log(`stores in it: ${stores}`);

    let missing = 0;
    for (const name of COLLECTIONS) {
      const found = await state(db, name);
      console.log(`${name}: ${found.text}`);
      if (found.exists) continue;
      missing += 1;
      if (apply) {
        await db.collection(name).createSearchIndex({
          name: INDEX,
          definition: { mappings: { dynamic: true } },
        });
        console.log(`${name}: create requested`);
      }
    }

    if (!apply) {
      console.log(
        missing > 0
          ? `${missing} missing. Run again with --apply to create ${
              missing === 1 ? 'it' : 'them'
            }.`
          : 'Nothing to create.'
      );
      if (missing > 0) process.exitCode = 1;
      return;
    }

    // Atlas builds a search index in the background.
    for (let i = 0; i < MAX_WAITS; i++) {
      const states = [];
      for (const name of COLLECTIONS) states.push(await state(db, name));
      if (states.every(s => s.ready)) {
        console.log('Search is ready.');
        return;
      }
      if (i === 0) console.log('Waiting for Atlas to build the index...');
      await sleep(WAIT_MS);
    }
    console.log(
      'Still building after five minutes. Run this again without --apply to see where it is.'
    );
    process.exitCode = 1;
  } finally {
    await client.close();
  }
}

main().catch(err => {
  console.error(hideUrl(err && err.message ? err.message : err).slice(0, 300));
  process.exit(1);
});
