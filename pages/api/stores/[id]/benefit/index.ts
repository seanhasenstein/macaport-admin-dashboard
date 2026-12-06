import { NextApiResponse } from 'next';
import nc from 'next-connect';
import { ObjectId } from 'mongodb';
import { withAuth } from '../../../../../utils/withAuth';
import { Request } from '../../../../../interfaces';
import database from '../../../../../middleware/db';
import { memberBenefit } from '../../../../../db';

const handler = nc<Request, NextApiResponse>()
  .use(database)
  .get(async (req, res) => {
    const storeId = req.query.id;
    if (!storeId || !ObjectId.isValid(storeId)) {
      return res.status(400).json({ error: 'A valid store id is required.' });
    }
    // A given benefit, for an order that drew on one the store has since
    // replaced. Refunds restore credit to the order's own benefit, so that
    // is the one a refund has to be shown against.
    const { benefitId } = req.query as { benefitId?: string | string[] };
    if (typeof benefitId === 'string' && benefitId) {
      const found = await memberBenefit.getById(req.db, benefitId);
      // Only a benefit of the store in the path.
      return res.json({
        benefit: found && found.storeId === storeId ? found : null,
      });
    }
    const store = await req.db
      .collection('stores')
      .findOne(
        { _id: new ObjectId(storeId) },
        { projection: { benefitId: 1 } }
      );
    const benefit = store?.benefitId
      ? await memberBenefit.getById(req.db, store.benefitId)
      : null;
    res.json({ benefit });
  });

export default withAuth(handler);
