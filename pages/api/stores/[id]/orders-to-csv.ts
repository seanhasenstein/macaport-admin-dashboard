import { NextApiResponse } from 'next';
import nc from 'next-connect';
import { createObjectCsvStringifier } from 'csv-writer';
import { format, utcToZonedTime } from 'date-fns-tz';
import { withAuth } from '../../../../utils/withAuth';
import { ClientInvoice, Order, Request, Store } from '../../../../interfaces';
import { MemberBenefit } from '../../../../core/memberBenefits/types';
import database from '../../../../middleware/db';
import { store } from '../../../../db';
import {
  calculateStripeFee,
  calculateTotalItems,
  formatPhoneNumber,
  formatToMoney,
} from '../../../../utils';
import { hydrateOrderItemsWithArtworkId } from '../../../../utils/orderItem';
import { filterOrdersByView, OrderView } from '../../../../utils/store';
import {
  DEFAULT_INVOICE_GRACE_DAYS,
  formatBenefitAmount,
  cardRefunded,
  cardCharged,
  stripeRefundDue,
  orderAdjustments,
  orderBenefitAmount,
  orderInvoiceState,
} from '../../../../utils/memberBenefit';
import { clientInvoice, memberBenefit } from '../../../../db';

type Field = {
  id: number;
  field: string;
  checked: boolean;
};

const handler = nc<Request, NextApiResponse>()
  .use(database)
  .post(async (req, res) => {
    const queriedStore: Store = await store.getStoreById(req.db, req.query.id);

    const rawView = req.body.view;
    const viewFilter: OrderView =
      rawView === 'outstanding' || rawView === 'all' || rawView === undefined
        ? rawView ?? 'all'
        : Number(rawView);
    const groupFilter: string | undefined = req.body.groupFilter || undefined;
    const shippingFilter: string | undefined =
      req.body.shippingFilter || undefined;

    let scopedOrders = filterOrdersByView(
      queriedStore.orders ?? [],
      viewFilter
    );
    if (groupFilter || shippingFilter) {
      scopedOrders = scopedOrders.filter(o => {
        if (groupFilter && o.group !== groupFilter) return false;
        if (shippingFilter && o.shippingMethod !== shippingFilter) return false;
        return true;
      });
    }
    queriedStore.orders = scopedOrders;

    const headerFields = [
      { id: 'orderId', title: 'ORDER ID' },
      { id: 'date', title: 'DATE' },
      {
        id: queriedStore.groupTerm,
        title: queriedStore.groupTerm.toUpperCase(),
      },
      { id: 'customer.firstName', title: 'FIRST NAME' },
      { id: 'customer.lastName', title: 'LAST NAME' },
      { id: 'customer.email', title: 'EMAIL' },
      { id: 'customer.phone', title: 'PHONE' },
      { id: 'uniqueItems', title: 'UNIQUE ITEMS' },
      { id: 'totalItems', title: 'TOTAL ITEMS' },
      { id: 'orderStatus', title: 'ORDER STATUS' },
      // The money columns read left to right as a sum: what was charged,
      // then what went back to the card and what Stripe kept, then what is
      // left. A credit pays toward the whole order, tax and shipping
      // included, so it sits after them.
      { id: 'summary.subtotal', title: 'SUBTOTAL' },
      { id: 'summary.salesTax', title: 'SALES TAX' },
      { id: 'summary.shipping', title: 'SHIPPING' },
      { id: 'summary.adjustments', title: 'DISCOUNTS & CREDITS' },
      { id: 'summary.total', title: 'TOTAL' },
      { id: 'refund.card', title: 'REFUNDED TO CARD' },
      { id: 'summary.stripeFee', title: 'STRIPE FEE' },
      { id: 'summary.netTotal', title: 'NET TOTAL' },
      // The rest of what is known about the order's refunds. An order is
      // one row however many refunds it has had: the amounts are the sum.
      { id: 'refund.creditRestored', title: 'CREDIT RESTORED' },
      // SALES TAX less this is the tax the order still carries. Only a
      // refund of items is split into tax and the rest; what was refunded
      // without that split is in the column after, so it is not mistaken
      // for a refund with no tax in it.
      { id: 'refund.salesTax', title: 'SALES TAX REFUNDED' },
      { id: 'refund.noTaxSplit', title: 'REFUNDED WITHOUT TAX SPLIT' },
      { id: 'refund.count', title: 'REFUNDS' },
      { id: 'refund.dates', title: 'REFUND DATES' },
      { id: 'refund.reasons', title: 'REFUND REASONS' },
      { id: 'refund.stripeDue', title: 'STRIPE REFUND DUE' },
      { id: 'shippingMethod', title: 'SHIPPING METHOD' },
      { id: 'shippingAddress.street', title: 'STREET' },
      { id: 'shippingAddress.street2', title: 'STREET 2' },
      { id: 'shippingAddress.city', title: 'CITY' },
      { id: 'shippingAddress.state', title: 'STATE' },
      { id: 'shippingAddress.zipcode', title: 'ZIPCODE' },
      { id: 'stripeId', title: 'STRIPE ID' },
      { id: 'benefit.name', title: 'MEMBER BENEFIT' },
      { id: 'benefit.email', title: 'MEMBER EMAIL' },
      { id: 'benefit.funding', title: 'FUNDED BY' },
      { id: 'benefit.invoice', title: 'CLIENT INVOICE' },
    ];

    const header = headerFields.filter(hf => {
      const field: Field = req.body.fields.find(
        (f: Field) => f.field === hf.id
      );
      if (field) {
        return field.checked;
      }
    });

    const csvStringifier = createObjectCsvStringifier({
      header,
    });

    // Benefit columns: each order's own benefit (a store's benefit can be
    // replaced), the invoices of those benefits, and the return window,
    // loaded once for the whole export.
    const benefitIds = Array.from(
      new Set(
        (queriedStore.orders ?? [])
          .map(o => o.benefit?.benefitId)
          .filter((id): id is string => Boolean(id))
      )
    );
    const benefitsById = new Map<string, MemberBenefit>();
    const invoicesById = new Map<string, ClientInvoice>();
    for (const benefitId of benefitIds) {
      const found = await memberBenefit.getById(req.db, benefitId);
      if (found) benefitsById.set(benefitId, found);
      for (const inv of await clientInvoice.listByBenefit(req.db, benefitId)) {
        invoicesById.set(inv._id, inv);
      }
    }
    const settings = await req.db.collection('shipping').findOne({});
    const graceDays =
      typeof settings?.invoiceGraceDays === 'number'
        ? settings.invoiceGraceDays
        : DEFAULT_INVOICE_GRACE_DAYS;
    const legacyEmail = (o: Order) =>
      o.sheboyganLutheranStaffDiscount?.email ??
      o.switchFitnessDiscount?.email ??
      o.teacherAppreciation?.email ??
      '';
    const invoiceColumn = (o: Order) => {
      if (o.clientInvoiceId) {
        const inv = invoicesById.get(o.clientInvoiceId);
        return inv
          ? `#${inv.number} (${inv.status === 'paid' ? 'Paid' : 'Open'})`
          : 'Invoiced';
      }
      if (o.clientInvoiceExcluded) {
        return `Excluded: ${o.clientInvoiceExcluded.reason}`;
      }
      if (!o.benefit) return '';
      if (benefitsById.get(o.benefit.benefitId)?.funding !== 'client') {
        return '';
      }
      const state = orderInvoiceState(o, graceDays);
      return state === 'eligible'
        ? 'Not invoiced'
        : state === 'grace' || state === 'awaiting'
        ? 'Not yet invoiceable'
        : '';
    };

    // Summed as the rows are built, for the totals row. In cents.
    const totals = {
      orders: 0,
      totalItems: 0,
      subtotal: 0,
      adjustments: 0,
      shipping: 0,
      salesTax: 0,
      total: 0,
      refundedToCard: 0,
      stripeFee: 0,
      netTotal: 0,
      creditRestored: 0,
      salesTaxRefunded: 0,
      noTaxSplit: 0,
      refunds: 0,
      stripeDue: 0,
    };
    // Every different product, color and size ordered.
    const skus = new Set<string>();
    const signed = (cents: number) =>
      `${cents < 0 ? '-' : ''}${formatToMoney(Math.abs(cents), true)}`;
    const chicagoDate = (iso: string) =>
      format(utcToZonedTime(new Date(iso), 'America/Chicago'), 'P', {
        timeZone: 'America/Chicago',
      });

    let records: any[];
    if (!queriedStore.orders || queriedStore.orders.length === 0) {
      records = [];
    } else {
      records = queriedStore.orders.map(order => {
        const zonedDate = utcToZonedTime(
          new Date(order.createdAt),
          'America/Chicago'
        );
        const createdAt = format(zonedDate, 'Pp', {
          timeZone: 'America/Chicago',
        });

        // The fee the storefront recorded; only very old orders lack it.
        const stripeFee =
          typeof order.summary.stripeFee === 'number'
            ? order.summary.stripeFee
            : calculateStripeFee(cardCharged(order));
        const benefitAmount = orderBenefitAmount(order);
        const refundedToCard = cardRefunded(order);
        // The order's total, except on an order the old cancel zeroed:
        // there the charge survives only as the refund, and TOTAL shows it
        // so the row still reads TOTAL less REFUNDED less FEE.
        const charged = cardCharged(order);
        const netTotal = charged - refundedToCard - stripeFee;
        // Each refund that moved money left a record. One made before
        // they were kept is counted once, dated by its last change.
        const refundRecords = order.refund?.emails ?? [];
        const refundRecorded =
          refundedToCard > 0 || (order.refund?.creditRestored ?? 0) > 0;
        const refundCount = refundRecorded
          ? Math.max(1, refundRecords.length)
          : 0;
        const refundDates =
          refundRecords.length > 0
            ? refundRecords.map(e => chicagoDate(e.recordedAt ?? e.at))
            : refundRecorded && order.refund?.updatedAt
            ? [chicagoDate(order.refund.updatedAt)]
            : [];
        const refundReasons = (order.refund?.notes ?? [])
          .map(n => [n.reason, n.text].filter(Boolean).join(': '))
          .filter(Boolean);
        const stripeDue = stripeRefundDue(order);
        // Restored free items are counted in garments, not cents.
        const creditRestoredCents =
          order.benefit && order.benefit.type !== 'freeItem'
            ? order.refund?.creditRestored ?? 0
            : 0;

        // The tax in each refund that was worked out line by line. A
        // refund by amount, one on an order today's pricing does not
        // reproduce, and any made before the lines were kept have no tax
        // figure: their money is reported as not split instead.
        const salesTaxRefunded = refundRecords.reduce(
          (sum, e) => sum + (e.breakdown?.salesTax ?? 0),
          0
        );
        // A restored credit counts in cents; a restored free item does not.
        const creditCents = (e: {
          benefitType: string | null;
          creditRestored: number;
        }) => (e.benefitType === 'credit' ? e.creditRestored : 0);
        const noTaxSplit =
          refundRecords.reduce(
            (sum, e) => (e.breakdown ? sum : sum + e.card + creditCents(e)),
            0
          ) +
          // Money with no record at all: refunded before records were
          // kept, or by the old cancel.
          Math.max(
            0,
            refundedToCard - refundRecords.reduce((sum, e) => sum + e.card, 0)
          ) +
          Math.max(
            0,
            (order.benefit?.type === 'credit'
              ? order.refund?.creditRestored ?? 0
              : 0) - refundRecords.reduce((sum, e) => sum + creditCents(e), 0)
          );

        totals.orders += 1;
        totals.totalItems += calculateTotalItems(order.items);
        totals.subtotal += order.summary.subtotal;
        totals.adjustments += benefitAmount;
        totals.shipping += order.summary.shipping;
        totals.salesTax += order.summary.salesTax;
        totals.total += charged;
        totals.refundedToCard += refundedToCard;
        totals.stripeFee += stripeFee;
        totals.netTotal += netTotal;
        totals.creditRestored += creditRestoredCents;
        totals.salesTaxRefunded += salesTaxRefunded;
        totals.noTaxSplit += noTaxSplit;
        totals.refunds += refundCount;
        totals.stripeDue += stripeDue;
        order.items.forEach(item => skus.add(item.sku?.id ?? item.id));

        return {
          orderId: order.orderId,
          date: createdAt,
          [queriedStore.groupTerm]: order.group,
          ['customer.firstName']: order.customer.firstName,
          ['customer.lastName']: order.customer.lastName,
          ['customer.email']: order.customer.email,
          ['customer.phone']: formatPhoneNumber(order.customer.phone),
          uniqueItems: order.items.length,
          totalItems: calculateTotalItems(order.items),
          orderStatus: order.orderStatus,
          ['summary.subtotal']: formatToMoney(order.summary.subtotal, true),
          ['summary.adjustments']: benefitAmount
            ? `-${formatToMoney(benefitAmount, true)}`
            : '',
          ['summary.shipping']: formatToMoney(order.summary.shipping, true),
          ['summary.salesTax']: formatToMoney(order.summary.salesTax, true),
          ['summary.total']: formatToMoney(charged, true),
          ['summary.stripeFee']: formatToMoney(stripeFee, true),
          // What the order brought in: refunds to the card come off, and
          // Stripe keeps its fee on a refunded payment, so this can be
          // negative.
          ['summary.netTotal']: signed(netTotal),
          shippingMethod: order.shippingMethod,
          ['shippingAddress.street']: order.shippingAddress.street,
          ['shippingAddress.street2']: order.shippingAddress.street2,
          ['shippingAddress.city']: order.shippingAddress.city,
          ['shippingAddress.state']: order.shippingAddress.state,
          ['shippingAddress.zipcode']: order.shippingAddress.zipcode,
          stripeId: order.stripeId,
          // Orders canceled before card refunds were tracked recorded only
          // `amount`, which is what went back to the card.
          ['refund.card']:
            refundedToCard > 0 ? formatToMoney(refundedToCard, true) : '',
          ['refund.salesTax']:
            salesTaxRefunded !== 0 ? signed(salesTaxRefunded) : '',
          ['refund.noTaxSplit']:
            noTaxSplit > 0 ? formatToMoney(noTaxSplit, true) : '',
          ['refund.count']: refundCount > 0 ? `${refundCount}` : '',
          ['refund.dates']: refundDates.join('; '),
          ['refund.reasons']: refundReasons.join('; '),
          // Recorded as owed to the card but not yet marked refunded in
          // Stripe.
          ['refund.stripeDue']:
            stripeDue > 0 ? formatToMoney(stripeDue, true) : '',
          ['benefit.name']:
            orderAdjustments(order).find(a => a.kind !== 'waived')?.label ?? '',
          ['benefit.email']: order.benefit?.email ?? legacyEmail(order),
          ['benefit.funding']: (() => {
            const used = order.benefit
              ? benefitsById.get(order.benefit.benefitId)
              : undefined;
            if (!used) return '';
            return used.funding === 'client' ? 'Client' : 'Macaport';
          })(),
          ['benefit.invoice']: invoiceColumn(order),
          ['refund.creditRestored']:
            order.refund?.creditRestored && order.benefit
              ? formatBenefitAmount(
                  order.benefit.type,
                  order.refund.creditRestored
                )
              : '',
        };
      });
    }

    let notesRows: Record<string, unknown>[] = [];

    if (req.body.fields.some((f: Field) => f.field === 'note' && f.checked)) {
      notesRows = queriedStore.orders.reduce(
        (notesRowsAcc: Record<string, unknown>[], currentOrder) => {
          const row = {
            [header[0].id]: 'ORDER NOTE',
            [header[1].id]: currentOrder.note ? `${currentOrder.note}` : '',
          };
          return [...notesRowsAcc, row];
        },
        []
      );
    }

    let orderItemsRows: Record<string, unknown>[][] = [];

    if (
      req.body.fields.some((f: Field) => f.field === 'orderItems' && f.checked)
    ) {
      // format rows of orderItems for every order
      orderItemsRows = queriedStore.orders.reduce(
        (orderItemsRowsAcc: Record<string, unknown>[][], currentOrder) => {
          let rows: Record<string, unknown>[] = [];

          const hydratedOrderItems = hydrateOrderItemsWithArtworkId(
            currentOrder.items,
            queriedStore.products
          );

          hydratedOrderItems.forEach((item, i) => {
            const itemRow = {
              [header[0].id]: `${i + 1}`,
              [header[1].id]: item.name,
              [header[2].id]: `${item.merchandiseCode}`, // TODO: should be merchandiseCode?
              [header[3].id]: `${item.sku.size.label}`,
              [header[4].id]: `${item.sku.color.label}`,
              [header[5].id]: `${formatToMoney(item.price, true)}`,
              [header[6].id]: `${item.quantity}`,
              [header[7].id]: `${formatToMoney(item.itemTotal, true)}`,
            };

            let personalizationAddonRows: Record<string, any>[] = [];
            const artworkId = {
              [header[0].id]: '',
              [header[1].id]: `Artwork ID: ${item.artworkId || 'Not provided'}`,
            };
            if (item.personalizationAddons.length > 0) {
              personalizationAddonRows = item.personalizationAddons.reduce(
                (accumulator: Record<string, any>[], currentAddon) => {
                  const baseAddonRow = {
                    [header[0].id]: '',
                    [header[1].id]: `${currentAddon.addon}: ${
                      currentAddon.value
                    } [${currentAddon.location.toLowerCase()}]`,
                  };

                  const subItemRows = currentAddon.subItems.map(subitem => {
                    return {
                      [header[0].id]: '',
                      [header[1].id]: `${subitem.addon}: ${
                        subitem.value
                      } [${subitem.location.toLowerCase()}]`,
                    };
                  });

                  return [...accumulator, baseAddonRow, ...subItemRows];
                },
                []
              );
            }

            rows = [...rows, itemRow, artworkId, ...personalizationAddonRows];
          });
          return [...orderItemsRowsAcc, rows];
        },
        []
      );

      const orderItemsHeaderRow = {
        [header[0].id]: 'ORDER ITEMS',
        [header[1].id]: 'NAME',
        [header[2].id]: 'MERCH CODE',
        [header[3].id]: 'SIZE',
        [header[4].id]: 'COLOR',
        [header[5].id]: 'ITEM PRICE',
        [header[6].id]: 'QUANTITY',
        [header[7].id]: 'ITEM TOTAL',
      };

      const blankRow = header.map(h => ({ [h.id]: '' }));

      const updatedRecords = records.reduce((acc, currentRecord, i) => {
        // No note rows were built when the note field is unticked.
        const noteRowData = notesRows[i]?.[header[1].id];

        return [
          ...acc,
          currentRecord,
          noteRowData ? notesRows[i] : undefined,
          orderItemsHeaderRow,
          ...orderItemsRows[i],
          { ...blankRow },
          { ...blankRow },
        ];
      }, []);

      records = updatedRecords.filter((r: unknown) => !!r);
    }

    // One last row summing the money columns, under a blank one so it is
    // not mistaken for an order. It sums the rows as they are shown, so
    // canceled orders count toward TOTAL and come back off in REFUNDED TO
    // CARD. UNIQUE ITEMS is the number of different products, colors and
    // sizes across every order, not the sum of that column.
    if (
      records.length > 0 &&
      req.body.fields.some((f: Field) => f.field === 'totalsRow' && f.checked)
    ) {
      const summed: Record<string, string> = {
        uniqueItems: `${skus.size}`,
        totalItems: `${totals.totalItems}`,
        ['summary.subtotal']: formatToMoney(totals.subtotal, true),
        ['summary.adjustments']: totals.adjustments
          ? `-${formatToMoney(totals.adjustments, true)}`
          : '',
        ['summary.shipping']: formatToMoney(totals.shipping, true),
        ['summary.salesTax']: formatToMoney(totals.salesTax, true),
        ['summary.total']: formatToMoney(totals.total, true),
        ['refund.card']: formatToMoney(totals.refundedToCard, true),
        ['summary.stripeFee']: formatToMoney(totals.stripeFee, true),
        ['summary.netTotal']: signed(totals.netTotal),
        ['refund.creditRestored']: totals.creditRestored
          ? formatToMoney(totals.creditRestored, true)
          : '',
        ['refund.salesTax']: signed(totals.salesTaxRefunded),
        ['refund.noTaxSplit']: formatToMoney(totals.noTaxSplit, true),
        ['refund.count']: `${totals.refunds}`,
        ['refund.stripeDue']: formatToMoney(totals.stripeDue, true),
      };
      // The label goes in the first columns that are not themselves summed.
      const free = header.filter(h => !(h.id in summed));
      const totalsRow: Record<string, string> = { ...summed };
      if (free[0]) totalsRow[free[0].id] = 'TOTALS';
      if (free[1]) {
        totalsRow[free[1].id] = `${totals.orders} order${
          totals.orders === 1 ? '' : 's'
        }`;
      }
      records = [...records, {}, totalsRow];
    }

    const encodedCSVData = encodeURIComponent(
      csvStringifier.stringifyRecords(records)
    );

    res.json({
      success: true,
      csv: `${csvStringifier.getHeaderString()} ${encodedCSVData}`,
    });
  });

export default withAuth(handler);
