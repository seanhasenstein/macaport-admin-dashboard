import { NextApiResponse } from 'next';
import nc from 'next-connect';
import { ObjectId } from 'mongodb';
import { getServerSession } from 'next-auth';
import { authOptions } from '../auth/[...nextauth]';
import { withAuth } from '../../../utils/withAuth';
import { Request } from '../../../interfaces';
import database from '../../../middleware/db';
import { order as orderModel } from '../../../db';
import { sendRefundEmail } from '../../../utils/email';
import { refundNumberOf } from '../../../utils/refundEmail';

// A refund that is still on its way out is left alone for this long, so a
// click in another tab does not send the customer the same email twice.
const STILL_SENDING_MS = 60 * 1000;

// Deals with a refund email that did not go out: send it again as it was
// first meant, or close it off because the customer was told another way.
// The refund itself is not touched.
const handler = nc<Request, NextApiResponse>()
  .use(database)
  .post(async (req, res) => {
    const storeId = req.query.sid;
    const orderId = req.query.oid;
    if (!storeId || !ObjectId.isValid(storeId) || !orderId) {
      return res
        .status(400)
        .json({ error: 'A store and order id are required.' });
    }
    const id = req.body?.id;
    const action = req.body?.action;
    if (typeof id !== 'string' || (action !== 'resend' && action !== 'told')) {
      return res.status(400).json({ error: 'Invalid request.' });
    }

    const found = await orderModel.getOrderById(req.db, storeId, orderId);
    if (!found) return res.status(404).json({ error: 'Order not found.' });
    const record = found.order.refund?.emails?.find(e => e.id === id);
    if (!record) {
      return res.status(404).json({ error: 'Refund email not found.' });
    }
    if (record.status === 'sent' || record.status === 'told') {
      return res.status(409).json({
        error: 'This email has already been dealt with. Reload to see it.',
      });
    }
    if (
      record.status === 'pending' &&
      Date.now() - new Date(record.at).getTime() < STILL_SENDING_MS
    ) {
      return res.status(409).json({
        error: 'This email is still being sent. Try again in a minute.',
      });
    }

    const session = await getServerSession(req, res, authOptions);
    const admin = session?.user?.email ?? '';
    // `at` and `by` are about to move to now. On a record from before the
    // refund's own time was kept apart, they are the only copy of when and
    // by whom the refund was recorded, so they are kept first.
    const recorded = {
      recordedAt: record.recordedAt ?? record.at,
      recordedBy: record.recordedBy ?? record.by,
    };

    if (action === 'told') {
      const prefix = 'orders.$[order].refund.emails.$[email]';
      // Only while it is still unsent, so this cannot overwrite a resend
      // that went through a moment ago.
      const result = await req.db.collection('stores').updateOne(
        { _id: new ObjectId(storeId) },
        {
          $set: {
            [`${prefix}.status`]: 'told',
            [`${prefix}.at`]: new Date().toISOString(),
            [`${prefix}.by`]: admin,
            [`${prefix}.recordedAt`]: recorded.recordedAt,
            [`${prefix}.recordedBy`]: recorded.recordedBy,
          },
        },
        {
          arrayFilters: [
            { 'order.orderId': orderId },
            // As it was read: a resend that started since has moved it.
            {
              'email.id': id,
              'email.status': record.status,
              'email.at': record.at,
            },
          ],
        }
      );
      if (result.modifiedCount !== 1) {
        return res.status(409).json({
          error: 'This email just changed. Reload and try again.',
        });
      }
      return res.json({ status: 'told' });
    }

    // Claim it before sending, by putting it back to "pending" as of now.
    // A second click, here or in another tab, then finds it still being
    // sent and is turned away, so the customer gets one email.
    const claim = await req.db.collection('stores').updateOne(
      { _id: new ObjectId(storeId) },
      {
        $set: {
          'orders.$[order].refund.emails.$[email].status': 'pending',
          'orders.$[order].refund.emails.$[email].at': new Date().toISOString(),
          'orders.$[order].refund.emails.$[email].by': admin,
          'orders.$[order].refund.emails.$[email].recordedAt':
            recorded.recordedAt,
          'orders.$[order].refund.emails.$[email].recordedBy':
            recorded.recordedBy,
        },
      },
      {
        arrayFilters: [
          { 'order.orderId': orderId },
          {
            'email.id': id,
            'email.status': record.status,
            'email.at': record.at,
          },
        ],
      }
    );
    if (claim.modifiedCount !== 1) {
      return res.status(409).json({
        error: 'This email just changed. Reload and try again.',
      });
    }

    const { emailed, redirectedTo } = await sendRefundEmail(req.db, {
      storeId,
      orderId,
      storeName: found.storeName,
      firstName: found.order.customer.firstName,
      placedAt: found.order.createdAt,
      record,
      // Its place among the order's refunds, as when it was first sent.
      number: refundNumberOf(found.order, record.id),
      by: admin,
    });
    if (!emailed) {
      return res.status(502).json({
        error:
          'The email failed to send again. Tell the customer another way, then mark them as told.',
      });
    }
    res.json({ status: 'sent', redirectedTo });
  });

export default withAuth(handler);
