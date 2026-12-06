import { NextApiResponse } from 'next';
import nc from 'next-connect';
import { Db, ObjectId } from 'mongodb';
import { getServerSession } from 'next-auth';
import { authOptions } from '../auth/[...nextauth]';
import { withAuth } from '../../../utils/withAuth';
import {
  OrderItem,
  RefundEmailRecord,
  Request,
  ReturnedItem,
} from '../../../interfaces';
import database from '../../../middleware/db';
import {
  inventoryProduct,
  memberBenefit,
  order as orderModel,
  shipping as shippingModel,
} from '../../../db';
import { memberEnded } from '../../../utils/memberBenefit';
import {
  applyChoices,
  computeRefund,
  itemsToCancel,
  itemsToCancelNow,
  REFUND_REASONS,
  refundedStillQueued,
  refundStatus,
  STILL_TO_FULFILL,
  RefundChoices,
  RefundInput,
  restockRule,
} from '../../../utils/refund';
import { handleUpdateOrderStatus } from '../../../utils/order';
import { sendRefundEmail } from '../../../utils/email';
import {
  MAX_CUSTOMER_NOTE_LENGTH,
  nextRefundNumber,
  refundEmailContent,
} from '../../../utils/refundEmail';

// The credit side of a refund. Recomputes the split from the same input the
// admin previewed, restores the member's allowance with a conditional
// update, records the refund on the order, emails the customer unless the
// admin chose to tell them another way, and saves what happened to that
// email. Never calls Stripe: the card refund is made
// there by hand.
const MAX_NOTE_LENGTH = 300;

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

    // "Cancel order" on an order whose unshipped items were all refunded
    // earlier: nothing is left to give back, so no refund is worked out.
    const cancelOnly = req.body?.mode === 'cancel';
    const input = cancelOnly ? null : readInput(req.body);
    if (!cancelOnly && !input) {
      return res.status(400).json({ error: 'Invalid refund input.' });
    }
    const choices: RefundChoices = {
      restoreCredit: req.body?.restoreCredit !== false,
      restock: Array.isArray(req.body?.restock)
        ? req.body.restock.filter((id: unknown) => typeof id === 'string')
        : [],
    };

    // Off when the admin chose to tell the customer themselves.
    const emailCustomer = req.body?.emailCustomer !== false;
    // Also cancel, on the order, the lines that come back in full before
    // they have shipped, so nobody goes on to make and send them.
    const cancelItems = req.body?.cancelItems === true;
    // "Cancel order" also takes off the lines an earlier refund paid back
    // and left queued. A plain refund cancels only what it brings back.
    const cancelEarlier = req.body?.cancelEarlier === true;
    // Why: one of the common reasons, the admin's own words, or both.
    // Internal, optional.
    const reason = (REFUND_REASONS as readonly string[]).includes(
      req.body?.reason
    )
      ? (req.body.reason as string)
      : '';
    const note =
      typeof req.body?.note === 'string'
        ? req.body.note.trim().slice(0, MAX_NOTE_LENGTH)
        : '';
    // A few words for the customer, shown in their email. Dropped when no
    // email is sent, since nobody would read it.
    const customerNote =
      emailCustomer && typeof req.body?.customerNote === 'string'
        ? req.body.customerNote.trim().slice(0, MAX_CUSTOMER_NOTE_LENGTH)
        : '';

    const found = await orderModel.getOrderById(req.db, storeId, orderId);
    if (!found) {
      return res.status(404).json({ error: 'Order not found.' });
    }
    const { order, storeName } = found;
    // A canceled order can still be refunded: kept shipping, or a line that
    // was canceled from its own menu, may still be on the card. Only
    // canceling has nothing left to do there.
    if (cancelOnly && order.orderStatus === 'Canceled') {
      return res.status(400).json({ error: 'This order is canceled.' });
    }

    const session = await getServerSession(req, res, authOptions);
    const admin = session?.user?.email ?? '';
    const user = (session?.user as { id?: string } | undefined)?.id ?? admin;

    if (!input) {
      const canceling = refundedStillQueued(order);
      if (canceling.length === 0) {
        return res.status(400).json({ error: 'Nothing to cancel.' });
      }
      const canceled = await cancelLines(
        req.db,
        storeId,
        orderId,
        canceling,
        user
      );
      if (note || reason) {
        await req.db.collection('stores').updateOne(
          { _id: new ObjectId(storeId), 'orders.orderId': orderId },
          {
            $push: {
              'orders.$.refund.notes': {
                text: note,
                ...(reason && { reason }),
                noMoney: true,
                at: new Date().toISOString(),
                by: admin,
              },
            },
          }
        );
      }
      // No money moved and inventory was settled when the items were
      // refunded, so there is nothing to email or restock.
      return res.json({
        split: null,
        emailed: false,
        emailSkipped: false,
        redirectedTo: null,
        creditNotConfirmed: 0,
        restocked: 0,
        notRestocked: 0,
        canceled: canceled.count,
        orderCanceled: canceled.orderCanceled,
      });
    }

    const benefit = order.benefit
      ? await memberBenefit.getById(req.db, order.benefit.benefitId)
      : null;
    // A member whose benefit was ended could not spend restored credit, so
    // none is restored and the customer is not told it was.
    if (memberEnded(benefit, order.benefit?.email)) {
      choices.restoreCredit = false;
    }
    const shipping = await shippingModel.findShippingData(req.db);
    if (!shipping) {
      return res.status(409).json({
        error:
          'Store settings have not been set up yet. Open the settings menu next to Search and save them first.',
      });
    }

    const computed = computeRefund({ order, benefit, shipping }, input);
    const split = applyChoices(computed, choices);
    // Restock only what this call newly accepted as returned, so a repeat
    // submission cannot add the same garments to inventory twice. A printed
    // garment is never restocked, whatever the request says: inventory
    // counts blanks.
    const previouslyReturned = new Map(
      (order.refund?.returnedItems ?? []).map(r => [r.id, r.quantity])
    );
    // The returned lines to take out of the queue, where the admin said so.
    const canceling = !cancelItems
      ? []
      : cancelEarlier
      ? itemsToCancel(order, split.cumulativeReturned)
      : itemsToCancelNow(order, split.cumulativeReturned);
    // Lines this refund pays back in full that stay on the order to be made
    // and shipped (a goodwill refund, say). Their blanks are still going to
    // be used, so they are never restocked, and the customer is not told
    // they were canceled.
    const keptQueued =
      input.mode === 'items'
        ? itemsToCancelNow(order, split.cumulativeReturned)
            .filter(item => !canceling.some(c => c.id === item.id))
            .map(item => item.id)
        : [];
    const restocking = split.cumulativeReturned
      .map(r => ({
        id: r.id,
        quantity: r.quantity - (previouslyReturned.get(r.id) ?? 0),
      }))
      .filter(r => {
        const item = order.items.find(i => i.id === r.id);
        return (
          r.quantity > 0 &&
          choices.restock.includes(r.id) &&
          !keptQueued.includes(r.id) &&
          Boolean(item) &&
          restockRule(item as OrderItem) !== 'never'
        );
      });
    // An order that cost nothing can still be canceled: there is no money
    // to give back, but its items must come off the queue.
    if (
      split.card === 0 &&
      split.creditRestored === 0 &&
      restocking.length === 0 &&
      canceling.length === 0
    ) {
      return res.status(400).json({ error: 'Nothing to refund.' });
    }

    // Credit can only go back to a benefit that still exists. Checked before
    // anything is written.
    if (split.creditRestored > 0 && (!benefit || !order.benefit)) {
      return res.status(409).json({
        error:
          'The benefit this order used no longer exists, so its credit cannot be restored.',
      });
    }

    // The customer is told unless nothing changed for them (restock only).
    // Their email is recorded with the refund as pending, before it is
    // sent, so a request that dies mid-send still leaves a trace. When the
    // admin chose not to send it, the same record says the customer was
    // told another way, and by whom.
    const recordedAt = new Date().toISOString();
    const emailRecord: RefundEmailRecord | null =
      split.card > 0 || split.creditRestored > 0
        ? {
            id: new ObjectId().toHexString(),
            status: emailCustomer ? 'pending' : 'told',
            to: order.customer.email,
            at: recordedAt,
            by: admin,
            recordedAt,
            recordedBy: admin,
            ...refundEmailContent(order, split, customerNote, keptQueued),
          }
        : null;
    const refundNote =
      note || reason
        ? {
            text: note,
            ...(reason && { reason }),
            ...(emailRecord ? { refundId: emailRecord.id } : { noMoney: true }),
            at: recordedAt,
            by: admin,
          }
        : null;

    // 1. record it on the order, before anything is given back.
    // One write, and only if the order's refund is still as it was read. Of
    // two people (or two tabs) confirming the same refund, the second finds
    // the order changed and is told to look again, so the credit cannot be
    // restored twice, nor the garments restocked or the customer emailed
    // twice. Only the refund's own fields are written, so a Stripe
    // confirmation saved by someone else in the meantime is left alone.
    const stores = req.db.collection('stores');
    const before = order.refund;
    const recorded = await stores.updateOne(
      {
        _id: new ObjectId(storeId),
        orders: {
          $elemMatch: {
            orderId,
            'refund.updatedAt': before?.updatedAt ?? null,
          },
        },
      },
      {
        $set: {
          'orders.$.refund.status': refundStatus(split),
          'orders.$.refund.amount': split.cumulativeCard,
          'orders.$.refund.card': split.cumulativeCard,
          'orders.$.refund.creditRestored': split.cumulativeRestored,
          'orders.$.refund.returnedItems': split.cumulativeReturned,
          'orders.$.refund.updatedAt': recordedAt,
          ...(input.mode === 'items' && {
            'orders.$.refund.shipping': input.shipping ?? 'reprice',
          }),
        },
        ...((emailRecord || refundNote) && {
          $push: {
            ...(emailRecord && { 'orders.$.refund.emails': emailRecord }),
            ...(refundNote && { 'orders.$.refund.notes': refundNote }),
          },
        }),
      }
    );
    if (recorded.modifiedCount !== 1) {
      return res.status(409).json({
        error:
          'This order was changed by someone else just now. Close this and open the order again.',
      });
    }

    // 2. restore the credit, if any, and only if the member still has it.
    // The refund is already on the order, so the order never shows less
    // than was given back. When the member turns out not to have it, the
    // record is taken off again and nothing has changed.
    let creditNotConfirmed = 0;
    if (split.creditRestored > 0 && benefit && order.benefit) {
      let result: 'restored' | 'insufficient' | 'notFound' | 'unknown';
      try {
        result = await memberBenefit.restoreUsed(
          req.db,
          benefit._id,
          order.benefit.email,
          split.creditRestored
        );
      } catch (error) {
        // It may or may not have gone through. The record stays, so the
        // refund cannot be sent again and restore the credit twice, and
        // the admin is told to check the member's balance.
        console.error(
          `Refund for order ${orderId} was recorded, but restoring ${split.creditRestored} to the member threw`,
          error
        );
        result = 'unknown';
        creditNotConfirmed = split.creditRestored;
      }
      if (result === 'insufficient' || result === 'notFound') {
        // Puts the refund's fields back as they were read and takes this
        // refund's email record and reason back out, but only while the
        // order still carries this record.
        const fields = [
          'status',
          'amount',
          'card',
          'creditRestored',
          'returnedItems',
          'updatedAt',
          ...(input.mode === 'items' ? ['shipping'] : []),
        ] as const;
        const set: Record<string, unknown> = {};
        const unset: Record<string, ''> = {};
        for (const field of fields) {
          const was = before?.[field as keyof typeof before];
          if (was === undefined) unset[`orders.$.refund.${field}`] = '';
          else set[`orders.$.refund.${field}`] = was;
        }
        // A list this refund started goes altogether, rather than staying
        // behind empty. The filter below means no other refund has been
        // recorded since, so the list holds nothing but this refund's entry.
        const pull: Record<string, unknown> = {};
        if (emailRecord) {
          if (before?.emails === undefined) {
            unset['orders.$.refund.emails'] = '';
          } else pull['orders.$.refund.emails'] = { id: emailRecord.id };
        }
        if (refundNote) {
          if (before?.notes === undefined) {
            unset['orders.$.refund.notes'] = '';
          } else {
            pull['orders.$.refund.notes'] = { at: recordedAt, by: admin };
          }
        }
        const undone = await stores
          .updateOne(
            {
              _id: new ObjectId(storeId),
              orders: {
                $elemMatch: { orderId, 'refund.updatedAt': recordedAt },
              },
            },
            {
              ...(Object.keys(set).length > 0 && { $set: set }),
              ...(Object.keys(unset).length > 0 && { $unset: unset }),
              ...(Object.keys(pull).length > 0 && { $pull: pull }),
            }
          )
          .then(r => r.modifiedCount === 1)
          .catch(() => false);
        const why =
          result === 'notFound'
            ? 'The member is no longer on the benefit, so their credit cannot be restored.'
            : 'The member has less used than this refund would restore.';
        if (!undone) {
          console.error(
            `Refund for order ${orderId} is recorded with ${split.creditRestored} of credit that was not restored (${result}).`
          );
          return res.status(500).json({
            error: `${why} The refund is on the order all the same and could not be taken off. Check the order before doing anything else.`,
          });
        }
        return res.status(409).json({ error: why });
      }
    }

    // From here the refund is on the order. A step that fails below is
    // reported in the response and never as an error: an error would invite
    // sending the same refund again, and it would be recorded twice.

    // 3. put returned garments back on the shelf, where the admin said so
    let restocked = 0;
    for (const returned of restocking) {
      const item = order.items.find(i => i.id === returned.id);
      if (!item) continue;
      try {
        const found = await inventoryProduct.addToInventoryProductSkuInventory(
          req.db,
          item.sku.inventoryProductId,
          item.sku.inventorySkuId,
          returned.quantity
        );
        if (found) restocked += returned.quantity;
      } catch (error) {
        console.error(
          `Refund for order ${orderId} was recorded but ${returned.id} could not be restocked`,
          error
        );
      }
    }

    // 4. take the returned lines out of the queue, where the admin said so.
    // Inventory is not touched here: step 3 is the only thing that restocks.
    let canceled = { count: 0, orderCanceled: false };
    if (canceling.length > 0) {
      try {
        canceled = await cancelLines(req.db, storeId, orderId, canceling, user);
      } catch (error) {
        console.error(
          `Refund for order ${orderId} was recorded but its items could not be canceled`,
          error
        );
      }
    }

    // 5. tell the customer, and save whether the email went out
    const { emailed, redirectedTo } =
      emailRecord && emailCustomer
        ? await sendRefundEmail(req.db, {
            storeId,
            orderId,
            storeName,
            firstName: order.customer.firstName,
            placedAt: order.createdAt,
            record: emailRecord,
            number: nextRefundNumber(order),
            by: admin,
          })
        : { emailed: false, redirectedTo: null };

    res.json({
      split,
      emailed,
      emailSkipped: Boolean(emailRecord) && !emailCustomer,
      redirectedTo,
      // Credit that should have gone back to the member but whose restore
      // failed part way, so it may or may not have. Zero when all is well.
      creditNotConfirmed,
      // Only what found its inventory record; a product deleted since the
      // order has nowhere to go back to.
      restocked,
      notRestocked:
        restocking.reduce((sum, r) => sum + r.quantity, 0) - restocked,
      // What was in fact canceled. Fewer than asked for shows in the modal
      // as still to do.
      canceled: canceled.count,
      // Every line is now canceled, so the order itself reads Canceled.
      orderCanceled: canceled.orderCanceled,
    });
  });

// Sets the given lines to Canceled, and the order with them once every
// line is canceled. Inventory is not touched here. Returns how many of the
// lines are now Canceled and whether the order itself became Canceled.
//
// One write, and only for lines still waiting to be made or shipped: a line
// someone shipped (or canceled) since the order was read is left as it is.
// The order's own status is then worked out from the items as they stand in
// the database, not as they were read.
async function cancelLines(
  db: Db,
  storeId: string,
  orderId: string,
  canceling: OrderItem[],
  user: string
) {
  const ids = canceling.map(item => item.id);
  const stores = db.collection('stores');
  await stores.updateOne(
    { _id: new ObjectId(storeId) },
    {
      $set: {
        'orders.$[order].items.$[item].status.current': 'Canceled',
        'orders.$[order].items.$[item].status.meta.Canceled': {
          user,
          updatedAt: new Date().toISOString(),
        },
      },
    },
    {
      arrayFilters: [
        { 'order.orderId': orderId },
        {
          'item.id': { $in: ids },
          'item.status.current': { $in: STILL_TO_FULFILL },
        },
      ],
    }
  );

  const fresh = await orderModel.getOrderById(db, storeId, orderId);
  if (!fresh) return { count: 0, orderCanceled: false };
  // With every line canceled the order itself reads as canceled, the same
  // as when the last item is canceled from its own menu.
  const { orderStatus } = handleUpdateOrderStatus(
    fresh.order,
    fresh.order.items
  );
  if (orderStatus !== fresh.order.orderStatus) {
    // Only while the order's status is still what was just read: if
    // someone moved it on in that moment, theirs stands.
    await stores.updateOne(
      {
        _id: new ObjectId(storeId),
        orders: {
          $elemMatch: { orderId, orderStatus: fresh.order.orderStatus },
        },
      },
      { $set: { 'orders.$.orderStatus': orderStatus } }
    );
  }
  return {
    count: fresh.order.items.filter(
      item => ids.includes(item.id) && item.status?.current === 'Canceled'
    ).length,
    orderCanceled: orderStatus === 'Canceled',
  };
}

function readInput(body: any): RefundInput | null {
  if (!body) return null;
  if (body.mode === 'amount') {
    const amount = Number(body.amount);
    if (!Number.isInteger(amount) || amount <= 0) return null;
    return { mode: 'amount', amount };
  }
  if (body.mode === 'items' && Array.isArray(body.returnedItems)) {
    const returnedItems: ReturnedItem[] = [];
    for (const r of body.returnedItems) {
      const quantity = Number(r?.quantity);
      if (typeof r?.id !== 'string' || !Number.isInteger(quantity)) return null;
      if (quantity > 0) returnedItems.push({ id: r.id, quantity });
    }
    if (returnedItems.length === 0) return null;
    return {
      mode: 'items',
      returnedItems,
      shipping: body.shipping === 'keep' ? 'keep' : 'reprice',
    };
  }
  return null;
}

export default withAuth(handler);
