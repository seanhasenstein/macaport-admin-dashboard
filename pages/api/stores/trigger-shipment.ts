import { NextApiResponse } from 'next';
import nc from 'next-connect';
import { getServerSession } from 'next-auth';
import { authOptions } from '../auth/[...nextauth]';

import database from '../../../middleware/db';
import { shipAllFulfilledOrderItems } from '../../../db/order';

import { withAuth } from '../../../utils/withAuth';

import { Request } from '../../../interfaces';

const handler = nc<Request, NextApiResponse>()
  .use(database)
  .post(async (req, res) => {
    const storeId = req.query.sid as string;

    const session = await getServerSession(req, res, authOptions);
    const userId = session?.user.id || '';

    const updatedStoreResult = await shipAllFulfilledOrderItems(
      req.db,
      storeId,
      userId
    );

    res.json({ store: updatedStoreResult });
  });

export default withAuth(handler);
