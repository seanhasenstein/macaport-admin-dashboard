import { NextApiResponse } from 'next';
import nc from 'next-connect';
import database from '../../../middleware/db';
import { store } from '../../../db';
import { withAuth } from '../../../utils/withAuth';
import { Request } from '../../../interfaces';
import { allStoresStats } from '../../../utils/allStoresStats';
import { asRangeChoice, choiceRange } from '../../../utils/statsRange';

// Sales across every store for one of the preset periods, ?range=last30, or
// for a run of days, ?range=custom&from=2026-11-01&to=2026-11-08.
const handler = nc<Request, NextApiResponse>()
  .use(database)
  .get(async (req, res) => {
    const { range: asked, from, to } = req.query as Record<string, unknown>;
    // No period asked for is the last thirty days; one that cannot be
    // read is an error, not a quiet answer to a different question.
    const choice =
      asked === undefined
        ? { preset: 'last30' as const }
        : asRangeChoice({ preset: asked, from, to });
    if (!choice) {
      res.status(400).json({ error: 'That is not a period.' });
      return;
    }
    const now = new Date();
    const range = choiceRange(choice, now);
    // One read covers the period and the one it is compared with.
    const rows = await store.getOrdersForStats(
      req.db,
      range.previous?.from ?? range.from,
      range.to
    );
    res.json(allStoresStats(rows, choice.preset, range, now));
  });

export default withAuth(handler);
