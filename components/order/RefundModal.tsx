import React from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRightIcon,
  ArrowTopRightOnSquareIcon,
  CheckCircleIcon,
  ChevronDownIcon,
  ExclamationTriangleIcon,
  EyeIcon,
  LockClosedIcon,
  MinusCircleIcon,
  MinusIcon,
  PlusIcon,
  XCircleIcon,
  XMarkIcon,
} from '@heroicons/react/20/solid';
import { useQuery } from 'react-query';
import { format } from 'date-fns';
import { Order, OrderItem, Store } from '../../interfaces';
import useOutsideClick from '../../hooks/useOutsideClick';
import useEscapeKeydownClose from '../../hooks/useEscapeKeydownClose';
import { useBenefitQuery } from '../../hooks/useBenefitQuery';
import {
  useMarkStripeRefunded,
  useRefundMutation,
  useUndoStripeRefunded,
} from '../../hooks/useRefundMutation';
import { fetchShippingData } from '../../queries/fetchShippingData';
import { formatPhoneNumber, formatToMoney } from '../../utils';
import {
  applyChoices,
  benefitLabelFor,
  computeRefund,
  defaultShippingChoice,
  itemsPartlyReturned,
  itemsToCancel,
  itemsToCancelNow,
  refundedStillQueued,
  refundLeft,
  REFUND_REASONS,
  RefundInput,
  restockRule,
  restoredPhrase,
  ShippingChoice,
} from '../../utils/refund';
import {
  MAX_CUSTOMER_NOTE_LENGTH,
  nextRefundNumber,
  personalizationLines,
  refundEmail,
  refundEmailContent,
} from '../../utils/refundEmail';
import {
  memberDisplayName,
  memberEnded,
  normalizeEmail,
  orderAdjustments,
  splitAdjustments,
  parseDollars,
  stripeRefundDue,
} from '../../utils/memberBenefit';
import {
  RefundDone,
  RefundResult,
  refundResult,
  ResultRow,
  ResultTone,
} from '../../utils/refundResult';
import { ModalStyles, ModalSpinner } from '../modals/modalStyles';

type Props = {
  order: Order;
  store: Store;
  closeModal: () => void;
  // Opened from "Cancel order": every item that has not shipped starts out
  // coming back, to be canceled along with the refund.
  // 'cancel' selects everything not yet shipped. 'cancelRefunded' selects
  // nothing: it is for taking off the order what was already paid back.
  preset?: 'cancel' | 'cancelRefunded';
};

// One icon for each way a part of a refund can have gone.
// Left for the admin to do by hand, or meant to happen and did not.
const needsAdmin = (row: ResultRow) =>
  row.tone === 'due' || row.tone === 'failed';

const RESULT_ICON: Record<ResultTone, typeof CheckCircleIcon> = {
  due: ExclamationTriangleIcon,
  done: CheckCircleIcon,
  failed: XCircleIcon,
  none: MinusCircleIcon,
};

function possessive(name: string) {
  return name.endsWith('s') ? `${name}'` : `${name}'s`;
}

// Makes a text area as tall as what is typed in it.
function fitToContent(area: HTMLTextAreaElement) {
  area.style.height = 'auto';
  area.style.height = `${area.scrollHeight + 2}px`;
}

// "-$1.70" for what an adjustment took off.
function signedMoney(cents: number) {
  return `${cents < 0 ? '-' : ''}${formatToMoney(Math.abs(cents), true)}`;
}

const ORDER_STATUS_LABEL: Record<Order['orderStatus'], string> = {
  Unfulfilled: 'Unfulfilled',
  Printed: 'Printed',
  Fulfilled: 'Fulfilled',
  PartiallyShipped: 'Partially shipped',
  Shipped: 'Shipped',
  Canceled: 'Canceled',
  Completed: 'Completed',
};

// Why a returning item's "Back to inventory" is unticked or missing, for
// the cases restockRule() does not send back by default.
function restockNote(item: OrderItem) {
  const rule = restockRule(item);
  if (rule === 'default') return '';
  const status = item.status?.current;
  if (rule === 'never') {
    const stage =
      status === 'Shipped'
        ? 'has shipped'
        : status === 'Fulfilled'
        ? 'has been fulfilled'
        : 'was fulfilled before it was canceled';
    return `This item ${stage}, so it has been printed. Inventory counts blank garments only, so it cannot go back into inventory.`;
  }
  return 'This item was canceled on the order and may have gone back into inventory then. Ticking the box would add it a second time.';
}

// How much of the customer's email shows before it is opened in full: its
// title, who it is for, and the start of any note.
const PREVIEW_PEEK = 380;

// Records a refund. Macaport refunds the card in Stripe by hand; this works
// out how much that should be and how much goes back onto the member's
// allowance, shows the email the customer will get, then records it and
// sends that email.
export default function RefundModal({
  order,
  store,
  closeModal,
  preset,
}: Props) {
  const ref = React.useRef<HTMLDivElement>(null);
  const canceling = preset === 'cancel' || preset === 'cancelRefunded';
  const [mode, setMode] = React.useState<'items' | 'amount'>('items');
  const [quantities, setQuantities] = React.useState<Record<string, string>>(
    () => {
      if (preset !== 'cancel') return {};
      // Everything still to come back on every item that has not shipped.
      const before = new Map(
        (order.refund?.returnedItems ?? []).map(r => [r.id, r.quantity])
      );
      return Object.fromEntries(
        order.items
          .filter(item => item.status?.current !== 'Shipped')
          .map(item => [item.id, item.quantity - (before.get(item.id) ?? 0)])
          .filter(([, quantity]) => quantity > 0)
          .map(([id, quantity]) => [id, String(quantity)])
      );
    }
  );
  const [amountInput, setAmountInput] = React.useState('');
  const [restoreCredit, setRestoreCredit] = React.useState(true);
  const [restock, setRestock] = React.useState<Set<string>>(
    () =>
      new Set(
        order.items.filter(i => restockRule(i) === 'default').map(i => i.id)
      )
  );
  // Whether the shipping charge is worked out again or left as charged.
  const [shippingChoice, setShippingChoice] = React.useState<ShippingChoice>(
    () => defaultShippingChoice(order)
  );
  // Take fully returned, unshipped lines out of the queue as well.
  const [cancelItems, setCancelItems] = React.useState(true);
  // Why, for whoever opens the order later: a common reason, the admin's
  // own words, or both. Never sent to the customer.
  const [reason, setReason] = React.useState('');
  const [note, setNote] = React.useState('');
  // A few words for the customer, shown in their email. The preview follows
  // a moment behind the typing, so it does not reload on every key.
  const [customerNote, setCustomerNote] = React.useState('');
  const [previewNote, setPreviewNote] = React.useState('');
  React.useEffect(() => {
    const timer = setTimeout(() => setPreviewNote(customerNote), 400);
    return () => clearTimeout(timer);
  }, [customerNote]);
  // On unless the admin would rather tell the customer themselves.
  const [emailCustomer, setEmailCustomer] = React.useState(true);
  const [done, setDone] = React.useState<RefundDone | null>(null);
  // "Mark refunded in Stripe" was clicked on the result, and not undone.
  const [stripeMarked, setStripeMarked] = React.useState(false);

  // When the result replaces the form, focus goes to its title: the button
  // that had it is gone, and a screen reader then says what happened. The
  // same when marking or undoing swaps the buttons under it.
  const titleRef = React.useRef<HTMLHeadingElement>(null);
  React.useEffect(() => {
    if (done) titleRef.current?.focus();
  }, [done, stripeMarked]);

  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [previewHeight, setPreviewHeight] = React.useState(640);

  const refund = useRefundMutation({ order, store });
  const markStripeRefunded = useMarkStripeRefunded({ order, store });
  const undoStripeRefunded = useUndoStripeRefunded({ order, store });
  const marking = markStripeRefunded.isLoading || undoStripeRefunded.isLoading;
  const markError = (markStripeRefunded.error ||
    undoStripeRefunded.error) as Error | null;
  const busy = refund.isLoading || marking;

  // A stray click outside must not throw away the picked quantities.
  useOutsideClick(true, closeModal, ref, true);
  useEscapeKeydownClose(true, closeModal, busy);

  // The benefit this order drew on, which is where the server restores
  // credit to. The store may have replaced it since.
  const benefitQuery = useBenefitQuery(
    store._id,
    Boolean(order.benefit),
    order.benefit?.benefitId
  );
  const shippingQuery = useQuery(['shipping'], fetchShippingData, {
    staleTime: 1000 * 60 * 10,
  });

  const alreadyReturned = new Map(
    (order.refund?.returnedItems ?? []).map(r => [r.id, r.quantity])
  );
  const returnable = (item: Order['items'][number]) =>
    item.quantity - (alreadyReturned.get(item.id) ?? 0);
  const returning = (item: Order['items'][number]) =>
    Math.min(
      Math.max(0, Math.floor(Number(quantities[item.id] || 0))),
      returnable(item)
    );

  const setQuantity = (item: Order['items'][number], value: number) => {
    const next = Math.min(Math.max(0, value), returnable(item));
    setQuantities(q => ({ ...q, [item.id]: next > 0 ? String(next) : '' }));
  };
  const returnAll = () =>
    setQuantities(
      Object.fromEntries(
        order.items
          .filter(item => returnable(item) > 0)
          .map(item => [item.id, String(returnable(item))])
      )
    );

  const totalReturnable = order.items.reduce(
    (sum, item) => sum + returnable(item),
    0
  );
  const totalReturning = order.items.reduce(
    (sum, item) => sum + returning(item),
    0
  );
  const anyReturnedBefore = alreadyReturned.size > 0;

  const input: RefundInput | null = React.useMemo(() => {
    if (mode === 'amount') {
      const cents = parseDollars(amountInput);
      if (cents === null) return null;
      return { mode: 'amount', amount: cents };
    }
    const returnedItems = order.items
      .map(item => ({ id: item.id, quantity: returning(item) }))
      .filter(r => r.quantity > 0);
    if (returnedItems.length === 0) return null;
    return { mode: 'items', returnedItems, shipping: shippingChoice };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, amountInput, quantities, order, shippingChoice]);

  const ready =
    shippingQuery.data && (!order.benefit || benefitQuery.data !== undefined);

  const member = order.benefit
    ? benefitQuery.data?.members.find(
        m =>
          normalizeEmail(m.email) === normalizeEmail(order.benefit?.email ?? '')
      )
    : undefined;
  // The benefit has loaded and the member (or the whole benefit) is not on
  // it any more. There is nowhere to restore credit to, and the server
  // refuses to try, so the refund goes ahead as the card part alone.
  const memberGone =
    Boolean(order.benefit) && benefitQuery.data !== undefined && !member;
  const ended =
    memberGone || memberEnded(benefitQuery.data, order.benefit?.email);
  const computed =
    ready && input && shippingQuery.data
      ? computeRefund(
          {
            order,
            benefit: order.benefit ? benefitQuery.data ?? null : null,
            shipping: shippingQuery.data,
          },
          input
        )
      : null;
  // What re-pricing would do to the shipping charge. The choice is only
  // offered when that differs from what was charged; otherwise both
  // options come to the same refund.
  const repricedShipping =
    ready && input?.mode === 'items' && shippingQuery.data
      ? computeRefund(
          {
            order,
            benefit: order.benefit ? benefitQuery.data ?? null : null,
            shipping: shippingQuery.data,
          },
          { ...input, shipping: 'reprice' }
        ).shippingAfter
      : null;
  const shippingBefore = order.summary.shipping ?? 0;
  const shippingMatters =
    repricedShipping !== null && repricedShipping !== shippingBefore;
  const split = computed
    ? applyChoices(computed, {
        restoreCredit: restoreCredit && !ended,
        restock: [],
      })
    : null;
  // Lines this refund pays back in full that "Leave it in the queue" keeps
  // on the order to be made and shipped. Their blanks are still going to be
  // used, so they are not restocked, and the customer's email does not say
  // they were canceled. The server works out the same list.
  const keptQueued =
    mode === 'items' && split && !cancelItems
      ? itemsToCancelNow(order, split.cumulativeReturned).map(i => i.id)
      : [];
  const neverRestock = new Set([
    ...order.items.filter(i => restockRule(i) === 'never').map(i => i.id),
    ...keptQueued,
  ]);
  const restockIds =
    input?.mode === 'items'
      ? input.returnedItems
          .map(r => r.id)
          .filter(id => restock.has(id) && !neverRestock.has(id))
      : [];

  const memberName = member
    ? memberDisplayName(member)
    : `${order.customer.firstName} ${order.customer.lastName}`.trim();
  // Known from the order alone, so the benefit can be named before there is
  // anything to work out.
  const benefitLabel = order.benefit
    ? benefitLabelFor({
        order,
        benefit: benefitQuery.data ?? null,
        shipping: { price: 0, freeMinimum: 0 },
      })
    : '';
  // Only a credit can be given back in part by an amount.
  const hasCredit = order.benefit?.type === 'credit';

  const moneyMoves = Boolean(
    split && (split.card > 0 || split.creditRestored > 0)
  );
  // Built by the same function, from the same split, as the route uses, so
  // this is the email that goes out.
  const emailPreview =
    split && moneyMoves
      ? refundEmail({
          orderId: order.orderId,
          storeName: store.name,
          firstName: order.customer.firstName,
          placedAt: order.createdAt,
          number: nextRefundNumber(order),
          ...refundEmailContent(
            order,
            split,
            emailCustomer ? previewNote : '',
            keptQueued
          ),
        })
      : null;

  // Lines that come back in full but are still queued to be made and sent.
  // A refund does not change an item's status, so they are canceled with
  // it unless the admin unticks that; then the warning takes over.
  // "Cancel order" on an order whose unshipped items were all refunded
  // earlier and left queued: there is nothing more to give back, so the
  // only thing to confirm is taking them off the order.
  const queuedRefunded = refundedStillQueued(order);
  const cancelOnly =
    canceling && mode === 'items' && !input && queuedRefunded.length > 0;
  // A refund cancels only the lines it brings back itself. One refunded
  // earlier and left queued was left on purpose, so it stays unless this is
  // "Cancel order", which takes everything that has not shipped.
  const toCancel =
    mode === 'items' && split
      ? canceling
        ? itemsToCancel(order, split.cumulativeReturned)
        : itemsToCancelNow(order, split.cumulativeReturned)
      : cancelOnly
      ? queuedRefunded
      : [];
  // Of the lines to cancel, those an earlier refund already paid back.
  const earlierInCancel = split
    ? toCancel.filter(item => queuedRefunded.some(q => q.id === item.id)).length
    : 0;
  // Refunded earlier, still queued, and not touched by this refund.
  const earlierLeftQueued =
    mode === 'items' && split && !canceling ? queuedRefunded.length : 0;
  const cancelsWholeOrder =
    toCancel.length > 0 &&
    order.items.every(
      item =>
        item.status?.current === 'Canceled' ||
        toCancel.some(c => c.id === item.id)
    );
  const toCancelNote =
    toCancel.length > 0 && !cancelItems
      ? `Cancel ${
          toCancel.length === 1 ? 'it' : 'them'
        } afterwards from the order's refund panel if ${
          toCancel.length === 1 ? 'it is' : 'they are'
        } not meant to be fulfilled. That leaves inventory as it is.`
      : '';
  // The member's own record shows less used than this refund would give
  // back (their allowance was reset, or some was restored by hand). The
  // server refuses that rather than take their usage below zero, so it is
  // said here first.
  const restoreShort = Boolean(
    split &&
      member &&
      split.creditRestored > 0 &&
      (member.used ?? 0) < split.creditRestored
  );
  // What confirming will cancel, and whether that is the whole order.
  const cancelCount = cancelItems ? toCancel.length : 0;
  const cancelsOrder = cancelCount > 0 && cancelsWholeOrder;
  const nothing =
    split &&
    split.card === 0 &&
    split.creditRestored === 0 &&
    restockIds.length === 0 &&
    cancelCount === 0;
  // Lines that come back in part cannot be canceled: the rest is wanted.
  const partlyReturned =
    mode === 'items' && split
      ? itemsPartlyReturned(order, split.cumulativeReturned)
      : [];

  const handleConfirm = () => {
    // As the order stands now, before this refund is added to it.
    const earlier = {
      earlierCardDue: stripeRefundDue(order),
      earlierCard: order.refund?.card ?? 0,
      earlierRestored: order.refund?.creditRestored ?? 0,
      earlierRefunds: nextRefundNumber(order) - 1,
    };
    if (cancelOnly) {
      refund.mutate(
        { mode: 'cancel', reason, note: note.trim() },
        {
          onSuccess: data =>
            setDone({
              split: data.split,
              emailed: false,
              emailSkipped: false,
              redirectedTo: null,
              creditNotConfirmed: 0,
              restocked: 0,
              notRestocked: 0,
              canceled: data.canceled,
              orderCanceled: data.orderCanceled,
              toCancel: Math.max(0, toCancel.length - data.canceled),
              askedToCancel: true,
              inventoryInPlay: true,
              ...earlier,
            }),
        }
      );
      return;
    }
    if (!input) return;
    refund.mutate(
      {
        ...input,
        restoreCredit: restoreCredit && !ended,
        restock: restockIds,
        emailCustomer,
        reason,
        note: note.trim(),
        customerNote: emailCustomer ? customerNote.trim() : '',
        cancelItems: cancelItems && toCancel.length > 0,
        cancelEarlier: canceling,
      },
      {
        onSuccess: data =>
          setDone({
            split: data.split,
            emailed: data.emailed,
            emailSkipped: data.emailSkipped,
            redirectedTo: data.redirectedTo,
            creditNotConfirmed: data.creditNotConfirmed,
            restocked: data.restocked,
            notRestocked: data.notRestocked,
            canceled: data.canceled,
            orderCanceled: data.orderCanceled,
            toCancel: Math.max(0, toCancel.length - data.canceled),
            askedToCancel: cancelItems,
            inventoryInPlay: input.mode === 'items',
            ...earlier,
          }),
      }
    );
  };

  // A discount comes before the tax; a credit pays toward the whole order.
  const { priceCuts, payments } = splitAdjustments(orderAdjustments(order));
  const previousCard = order.refund?.card ?? 0;
  const previousRestored = order.refund?.creditRestored ?? 0;
  // What an amount refund can still reach.
  const { card: cardLeft, benefit: creditLeft } = refundLeft(order);
  // An amount beyond that is recorded as what is left, and the admin is
  // told so before confirming.
  const amountMax = cardLeft + (hasCredit ? creditLeft : 0);
  const amountOver =
    mode === 'amount' && (parseDollars(amountInput) ?? 0) > amountMax;
  const stripeUrl = `https://dashboard.stripe.com/payments/${order.stripeId}`;
  // The columns of the items table, for the notes that span it.
  const itemColumns = anyReturnedBefore ? 6 : 5;
  const breakdown = mode === 'items' ? split?.breakdown ?? null : null;
  // Credit the re-pricing frees up but that is not being given back: the
  // member has left, the benefit has ended, or the admin unticked it.
  const notRestored =
    breakdown && computed && split && split.benefitType === 'credit'
      ? computed.creditRestored - split.creditRestored
      : 0;

  const cardSub = !split
    ? ''
    : split.card > 0
    ? 'You make this refund in Stripe'
    : 'Nothing to refund to the card';
  const benefitSub = !split
    ? ''
    : computed && computed.creditRestored > 0 && memberGone
    ? 'The member is no longer on the benefit, so nothing is restored'
    : computed && computed.creditRestored > 0 && ended
    ? 'The benefit was ended, so nothing is restored'
    : computed && computed.creditRestored > 0 && !restoreCredit
    ? 'Not restored'
    : split.creditRestored > 0
    ? `Restored to ${memberName} when you confirm`
    : 'Nothing to restore';

  // What confirming will do, in a line that stays in view while the rest
  // of the form scrolls.
  const restockCount =
    input?.mode === 'items'
      ? input.returnedItems
          .filter(r => restockIds.includes(r.id))
          .reduce((sum, r) => sum + r.quantity, 0)
      : 0;
  // One fact for each thing this refund could do, whether or not it will:
  // a choice that turns something off is said outright ("Not emailed"),
  // because a missing line is easy to overlook. A thing this refund could
  // never do (credit on an order without a benefit) has no line at all.
  const willDo: Array<{
    label: string;
    value: string;
    // Amber for what still has to be done by hand, green for what happens
    // the moment the refund is recorded, grey for what will not happen.
    tone?: 'due' | 'done' | 'none';
  }> = [];
  if (cancelOnly && cancelItems) {
    const count = `${toCancel.length} item${toCancel.length === 1 ? '' : 's'}`;
    willDo.push(
      { label: 'To the card', value: 'Nothing more', tone: 'none' },
      {
        label: 'Order',
        value: cancelsWholeOrder ? 'Canceled' : `${count} canceled`,
      },
      { label: 'Inventory', value: 'Not changed', tone: 'none' },
      { label: 'Customer', value: 'Not emailed', tone: 'none' }
    );
  }
  if (split && !nothing) {
    willDo.push(
      split.card > 0
        ? {
            label: 'To the card',
            value: formatToMoney(split.card, true),
            tone: 'due',
          }
        : { label: 'To the card', value: 'Nothing', tone: 'none' }
    );
    if (order.benefit) {
      const couldRestore = computed ? computed.creditRestored : 0;
      willDo.push({
        label: `Member's ${
          order.benefit.type === 'credit' ? 'credit' : 'benefit'
        }`,
        ...(split.creditRestored > 0
          ? {
              value: `${restoredPhrase(
                split.benefitType,
                split.creditRestored
              )} restored`,
              tone: 'done' as const,
            }
          : {
              value: couldRestore > 0 ? 'Not restored' : 'Nothing to restore',
              tone: 'none' as const,
            }),
      });
    }
    if (toCancel.length > 0) {
      const count = `${toCancel.length} item${
        toCancel.length === 1 ? '' : 's'
      }`;
      willDo.push({
        label: 'Order',
        value: cancelsOrder
          ? 'Canceled'
          : cancelItems
          ? `${count} canceled`
          : `${count} left in the queue`,
      });
    }
    if (input?.mode === 'items') {
      willDo.push(
        restockCount > 0
          ? { label: 'Inventory', value: `${restockCount} back in stock` }
          : { label: 'Inventory', value: 'Nothing restocked', tone: 'none' }
      );
    }
    willDo.push(
      moneyMoves && emailCustomer
        ? { label: 'Customer', value: 'Emailed' }
        : { label: 'Customer', value: 'Not emailed', tone: 'none' }
    );
  }
  const confirmLabel = busy
    ? 'Recording...'
    : cancelOnly
    ? cancelsWholeOrder
      ? 'Cancel order'
      : `Cancel ${toCancel.length} item${toCancel.length === 1 ? '' : 's'}`
    : cancelsOrder
    ? split && split.card > 0 && split.creditRestored === 0
      ? `Cancel order and refund ${formatToMoney(split.card, true)}`
      : moneyMoves
      ? 'Cancel order and record refund'
      : 'Cancel order'
    : split && !moneyMoves
    ? 'Record return'
    : split && split.card > 0 && split.creditRestored === 0
    ? `Record ${formatToMoney(split.card, true)} refund`
    : 'Record refund';
  const shippedCount = order.items.filter(
    item => item.status?.current === 'Shipped'
  ).length;
  // Nothing left on the order for "Cancel order" to cancel.
  const nothingToCancel =
    canceling &&
    order.items.every(
      item =>
        item.status?.current === 'Shipped' ||
        item.status?.current === 'Canceled'
    );

  const result = done
    ? refundResult(done, { order, memberName, stripeMarked })
    : null;

  // One row of the result, with what can be done about it inside it.
  const resultRow = (row: ResultRow, shown: RefundResult) => {
    const Icon = RESULT_ICON[row.tone];
    return (
      <div key={row.key} className={`result-row ${row.tone}`}>
        <dt>
          <Icon aria-hidden="true" />
          {row.label}
        </dt>
        <dd>
          <span className="result-value">{row.value}</span>
          {row.detail && <span className="result-detail">{row.detail}</span>}
          {row.note && <span className="result-note">{row.note}</span>}
          {row.key === 'card' && shown.cardDue > 0 && (
            <span className="result-actions">
              <a
                className="result-open"
                href={stripeUrl}
                target="_blank"
                rel="noreferrer"
              >
                Open in Stripe
                <ArrowTopRightOnSquareIcon aria-hidden="true" />
              </a>
              <button
                type="button"
                className="result-mark"
                onClick={() => {
                  undoStripeRefunded.reset();
                  markStripeRefunded.mutate(undefined, {
                    onSuccess: () => setStripeMarked(true),
                  });
                }}
                disabled={marking}
              >
                {markStripeRefunded.isLoading
                  ? 'Saving...'
                  : 'Mark refunded in Stripe'}
              </button>
            </span>
          )}
          {row.key === 'card' && stripeMarked && (
            <button
              type="button"
              className="result-undo"
              onClick={() => {
                markStripeRefunded.reset();
                undoStripeRefunded.mutate(undefined, {
                  onSuccess: () => setStripeMarked(false),
                });
              }}
              disabled={marking}
            >
              {undoStripeRefunded.isLoading ? 'Undoing...' : 'Undo'}
            </button>
          )}
          {row.key === 'card' && markError && (
            <span className="result-error" role="alert">
              {markError.message}
            </span>
          )}
        </dd>
      </div>
    );
  };

  // Rendered on the body: inside the orders table its styles (buttons,
  // table cells) would override the modal's.
  return createPortal(
    <ModalStyles>
      <div ref={ref} className={result ? 'modal' : 'modal wide'}>
        <button
          type="button"
          className="close-button"
          onClick={closeModal}
          disabled={busy}
          aria-label="Close"
        >
          <XMarkIcon aria-hidden="true" />
        </button>
        <h3 ref={titleRef} tabIndex={-1}>
          {result
            ? result.title
            : cancelOnly && !cancelsWholeOrder
            ? 'Cancel refunded items'
            : canceling
            ? 'Cancel this order'
            : 'Record a refund'}
        </h3>
        {result ? (
          <>
            <div className="order-summary result-order">
              <dl className="facts">
                <div>
                  <dt>Order</dt>
                  <dd>
                    #{order.orderId}
                    {order.createdAt && (
                      <span className="sub">
                        Placed{' '}
                        {format(new Date(order.createdAt), 'MMM d, yyyy')}
                      </span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Status</dt>
                  <dd>
                    <span
                      className={`status-pill ${order.orderStatus.toLowerCase()}`}
                    >
                      {ORDER_STATUS_LABEL[order.orderStatus] ??
                        order.orderStatus}
                    </span>
                  </dd>
                </div>
                <div>
                  <dt>Customer</dt>
                  <dd>
                    {`${order.customer.firstName} ${order.customer.lastName}`.trim()}
                    <span className="sub">{order.customer.email}</span>
                  </dd>
                </div>
              </dl>
              <dl className="totals">
                <div>
                  <dt>Paid by card</dt>
                  <dd>{formatToMoney(order.summary.total, true)}</dd>
                </div>
                <div>
                  <dt>
                    Refunded to card
                    {result.standing.refunds > 1 && (
                      <span className="sub">
                        in {result.standing.refunds} refunds
                      </span>
                    )}
                  </dt>
                  <dd>{signedMoney(-result.standing.refundedToCard)}</dd>
                </div>
                {order.benefit && result.standing.restored > 0 && (
                  <div>
                    <dt>
                      {order.benefit.type === 'credit' ? 'Credit' : 'Benefit'}{' '}
                      restored
                    </dt>
                    <dd>
                      {restoredPhrase(
                        order.benefit.type,
                        result.standing.restored
                      )}
                    </dd>
                  </div>
                )}
                <div className="total">
                  <dt>Card total now</dt>
                  <dd>
                    {formatToMoney(
                      Math.max(
                        0,
                        order.summary.total - result.standing.refundedToCard
                      ),
                      true
                    )}
                  </dd>
                </div>
              </dl>
            </div>
            <p
              className={`result-summary${
                result.attention > 0 ? ' attention' : ''
              }`}
              role="status"
            >
              {result.summary}
            </p>
            {result.attention > 0 && (
              <dl className="result-list">
                {result.rows
                  .filter(row => needsAdmin(row))
                  .map(row => resultRow(row, result))}
              </dl>
            )}
            {result.restSummary && (
              <p className="result-summary">{result.restSummary}</p>
            )}
            {result.attention < result.rows.length && (
              <dl className="result-list">
                {result.rows
                  .filter(row => !needsAdmin(row))
                  .map(row => resultRow(row, result))}
              </dl>
            )}
            <div className="form-footer">
              {result.cardDue > 0 && (
                <p className="footer-note">
                  The order shows &ldquo;Stripe refund due&rdquo; until you mark
                  it.
                </p>
              )}
              <div className="buttons">
                <button
                  type="button"
                  className="primary-button"
                  onClick={closeModal}
                  disabled={marking}
                >
                  Close
                </button>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="order-summary">
              <dl className="facts">
                <div>
                  <dt>Order</dt>
                  <dd>
                    #{order.orderId}
                    {order.createdAt && (
                      <span className="sub">
                        Placed{' '}
                        {format(
                          new Date(order.createdAt),
                          "MMM d, yyyy 'at' h:mm a"
                        )}
                      </span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Status</dt>
                  <dd>
                    <span
                      className={`status-pill ${order.orderStatus.toLowerCase()}`}
                    >
                      {ORDER_STATUS_LABEL[order.orderStatus] ??
                        order.orderStatus}
                    </span>
                  </dd>
                </div>
                <div>
                  <dt>Customer</dt>
                  <dd>
                    {`${order.customer.firstName} ${order.customer.lastName}`.trim()}
                    <span className="sub">{order.customer.email}</span>
                    {order.customer.phone && (
                      <span className="sub">
                        {formatPhoneNumber(order.customer.phone)}
                      </span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Store</dt>
                  <dd>{store.name}</dd>
                </div>
                <div>
                  <dt>Shipping</dt>
                  <dd>
                    {order.shippingMethod === 'None'
                      ? 'None'
                      : `${order.shippingMethod}${
                          order.shippingMethod === 'Store Pickup'
                            ? ''
                            : ' shipping'
                        }`}
                  </dd>
                </div>
              </dl>
              <dl className="totals">
                <div>
                  <dt>Subtotal</dt>
                  <dd>{formatToMoney(order.summary.subtotal, true)}</dd>
                </div>
                {priceCuts.map((a, i) => (
                  <div key={`${a.label}-${i}`}>
                    <dt>{a.label}</dt>
                    <dd>{signedMoney(a.amount)}</dd>
                  </div>
                ))}
                <div>
                  <dt>Sales tax</dt>
                  <dd>{formatToMoney(order.summary.salesTax, true)}</dd>
                </div>
                <div>
                  <dt>Shipping</dt>
                  <dd>{formatToMoney(order.summary.shipping, true)}</dd>
                </div>
                {payments.map((a, i) => (
                  <div key={`${a.label}-${i}`}>
                    <dt>{a.label}</dt>
                    <dd>{signedMoney(a.amount)}</dd>
                  </div>
                ))}
                <div className="total">
                  <dt>Paid by card</dt>
                  <dd>{formatToMoney(order.summary.total, true)}</dd>
                </div>
                {previousCard > 0 && (
                  <div className="refunded">
                    <dt>Already refunded to card</dt>
                    <dd>{signedMoney(-previousCard)}</dd>
                  </div>
                )}
                {order.benefit && previousRestored > 0 && (
                  <div className="refunded">
                    <dt>Already restored</dt>
                    <dd>
                      {restoredPhrase(order.benefit.type, previousRestored)}
                    </dd>
                  </div>
                )}
              </dl>
            </div>

            <fieldset className="form-fields" disabled={busy}>
              <section className="form-section">
                <div className="section-head">
                  <h4>
                    {canceling
                      ? 'What is being canceled'
                      : 'What is being refunded'}
                  </h4>
                  <p>
                    {cancelOnly
                      ? 'What is listed under "Items that have not shipped" was refunded earlier, so confirming moves no money. It only takes it off the order, so nobody makes or ships it.'
                      : canceling
                      ? `Every item that has not shipped is selected. Lower a quantity to keep that item on the order.${
                          shippedCount > 0 && !nothingToCancel
                            ? ` ${shippedCount} item${
                                shippedCount === 1 ? ' has' : 's have'
                              } already shipped and ${
                                shippedCount === 1 ? 'stays' : 'stay'
                              } as ${
                                shippedCount === 1 ? 'it is' : 'they are'
                              }, unless the customer is sending ${
                                shippedCount === 1 ? 'it' : 'them'
                              } back.`
                            : ''
                        }`
                      : 'Pick the items being returned or taken off the order, or enter an amount when it is not about an item.'}
                  </p>
                </div>

                {nothingToCancel && (
                  <div
                    className="callout"
                    role="note"
                    style={{ margin: '0 0 1rem' }}
                  >
                    <ExclamationTriangleIcon aria-hidden="true" />
                    <span>
                      <strong>There is nothing left to cancel.</strong> Every
                      item on this order has shipped or is already canceled. To
                      refund something the customer sent back, set its quantity
                      below.
                    </span>
                  </div>
                )}

                {!canceling && (
                  <div className="field">
                    <div className="option-cards cols-2" role="radiogroup">
                      <label
                        htmlFor="refund-mode-items"
                        aria-label="Items"
                        className={`option-card${
                          mode === 'items' ? ' selected' : ''
                        }`}
                      >
                        <input
                          type="radio"
                          id="refund-mode-items"
                          name="refund-mode"
                          checked={mode === 'items'}
                          onChange={() => setMode('items')}
                        />
                        <span className="option-body">
                          <span className="option-label">Items</span>
                          <span className="option-description">
                            {order.benefit
                              ? 'The split comes from re-pricing what the customer kept.'
                              : 'The refund comes from re-pricing what the customer kept.'}
                          </span>
                        </span>
                      </label>
                      <label
                        htmlFor="refund-mode-amount"
                        aria-label="An amount"
                        className={`option-card${
                          mode === 'amount' ? ' selected' : ''
                        }`}
                      >
                        <input
                          type="radio"
                          id="refund-mode-amount"
                          name="refund-mode"
                          checked={mode === 'amount'}
                          onChange={() => setMode('amount')}
                        />
                        <span className="option-body">
                          <span className="option-label">An amount</span>
                          <span className="option-description">
                            {hasCredit
                              ? "Card first, up to what it paid, then the member's credit."
                              : 'Goes back to the card, up to what it paid.'}
                          </span>
                        </span>
                      </label>
                    </div>
                  </div>
                )}

                {mode === 'items' ? (
                  <>
                    <div className="table-toolbar">
                      <span>
                        {totalReturnable === 0
                          ? 'Everything on this order has been refunded.'
                          : `${totalReturning} of ${totalReturnable} item${
                              totalReturnable === 1 ? '' : 's'
                            } selected`}
                      </span>
                      <span className="list-actions">
                        <button
                          type="button"
                          className="link-button"
                          onClick={returnAll}
                          disabled={
                            totalReturnable === 0 ||
                            totalReturning === totalReturnable
                          }
                        >
                          Select all
                        </button>
                        <button
                          type="button"
                          className="link-button"
                          onClick={() => setQuantities({})}
                          disabled={totalReturning === 0}
                        >
                          Clear
                        </button>
                      </span>
                    </div>
                    <div className="table-frame">
                      <table className="item-table">
                        <thead>
                          <tr>
                            <th>Item</th>
                            <th className="num">Ordered</th>
                            {anyReturnedBefore && (
                              <th className="num">Refunded before</th>
                            )}
                            <th className="num">Refunding now</th>
                            <th className="num money">Amount</th>
                            <th className="num">Back to inventory</th>
                          </tr>
                        </thead>
                        <tbody>
                          {order.items.map(item => {
                            const before = alreadyReturned.get(item.id) ?? 0;
                            const max = returnable(item);
                            const now = returning(item);
                            const caution = now > 0 ? restockNote(item) : '';
                            return (
                              <React.Fragment key={item.id}>
                                <tr
                                  className={caution ? 'has-note' : undefined}
                                >
                                  <td>
                                    <span className="item-name">
                                      {item.name}
                                    </span>
                                    <span className="sub">
                                      {item.sku.color.label} ·{' '}
                                      {item.sku.size.label} ·{' '}
                                      {formatToMoney(item.price, true)} each
                                      {item.status?.current && (
                                        <>
                                          <span className="status-gap"> </span>
                                          <span
                                            className={`item-status ${item.status.current.toLowerCase()}`}
                                          >
                                            {item.status.current}
                                          </span>
                                        </>
                                      )}
                                    </span>
                                    {personalizationLines(item).map(line => (
                                      <span key={line} className="sub">
                                        {line}
                                      </span>
                                    ))}
                                  </td>
                                  <td className="num">{item.quantity}</td>
                                  {anyReturnedBefore && (
                                    <td className="num">{before}</td>
                                  )}
                                  <td className="num">
                                    {max === 0 ? (
                                      <span className="quiet">
                                        All refunded
                                      </span>
                                    ) : (
                                      <span className="stepper">
                                        <button
                                          type="button"
                                          aria-label={`Refund one fewer ${item.name}`}
                                          disabled={now === 0}
                                          onClick={() =>
                                            setQuantity(item, now - 1)
                                          }
                                        >
                                          <MinusIcon aria-hidden="true" />
                                        </button>
                                        <input
                                          type="text"
                                          inputMode="numeric"
                                          autoComplete="off"
                                          value={now > 0 ? String(now) : ''}
                                          placeholder="0"
                                          aria-label={`Quantity of ${item.name} to refund, up to ${max}`}
                                          onChange={e =>
                                            setQuantity(
                                              item,
                                              Number(
                                                e.target.value.replace(
                                                  /\D/g,
                                                  ''
                                                )
                                              )
                                            )
                                          }
                                        />
                                        <button
                                          type="button"
                                          aria-label={`Refund one more ${item.name}`}
                                          disabled={now >= max}
                                          onClick={() =>
                                            setQuantity(item, now + 1)
                                          }
                                        >
                                          <PlusIcon aria-hidden="true" />
                                        </button>
                                      </span>
                                    )}
                                  </td>
                                  <td
                                    className={`num money${
                                      now > 0 ? '' : ' quiet'
                                    }`}
                                  >
                                    {formatToMoney(item.price * now, true)}
                                  </td>
                                  <td className="num">
                                    {now > 0 && !neverRestock.has(item.id) ? (
                                      <input
                                        type="checkbox"
                                        checked={restock.has(item.id)}
                                        aria-label={`Put ${item.name} back into inventory`}
                                        onChange={e =>
                                          setRestock(prev => {
                                            const next = new Set(prev);
                                            if (e.target.checked)
                                              next.add(item.id);
                                            else next.delete(item.id);
                                            return next;
                                          })
                                        }
                                      />
                                    ) : (
                                      <span
                                        className="quiet"
                                        aria-hidden="true"
                                      >
                                        —
                                      </span>
                                    )}
                                  </td>
                                </tr>
                                {Boolean(caution) && (
                                  <tr className="item-note">
                                    <td colSpan={itemColumns}>
                                      <span
                                        className="item-caution"
                                        role="note"
                                      >
                                        <ExclamationTriangleIcon aria-hidden="true" />
                                        <span>{caution}</span>
                                      </span>
                                    </td>
                                  </tr>
                                )}
                              </React.Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    <p className="table-hint">
                      <strong>Back to inventory</strong> adds that quantity to
                      the blank garment&apos;s stock count when you confirm.
                      Untick it for anything that cannot be sold again.
                    </p>
                  </>
                ) : (
                  <div className="field">
                    <label htmlFor="refund-amount">Amount</label>
                    <div className="adorned prefix">
                      <span className="adornment">$</span>
                      <input
                        id="refund-amount"
                        type="text"
                        inputMode="decimal"
                        autoComplete="off"
                        placeholder="0.00"
                        value={amountInput}
                        onChange={e => setAmountInput(e.target.value)}
                      />
                    </div>
                    {amountInput.trim() &&
                    parseDollars(amountInput) === null ? (
                      <p className="hint error-hint">
                        Enter a dollar amount like 25 or 24.99.
                      </p>
                    ) : amountOver ? (
                      <p className="hint warn-hint">
                        That is more than is left to refund. Only{' '}
                        {formatToMoney(amountMax, true)} will be recorded
                        {hasCredit
                          ? `: ${formatToMoney(
                              cardLeft,
                              true
                            )} to the card and ${formatToMoney(
                              creditLeft,
                              true
                            )} to the member's credit`
                          : ''}
                        .
                      </p>
                    ) : (
                      <p className="hint">
                        Up to {formatToMoney(cardLeft, true)} can still go back
                        to the card
                        {hasCredit
                          ? `, then up to ${formatToMoney(
                              creditLeft,
                              true
                            )} to the member's credit`
                          : ''}
                        .
                      </p>
                    )}
                  </div>
                )}
              </section>

              <section className="form-section">
                <div className="section-head">
                  <h4>{order.benefit ? 'The split' : 'The refund'}</h4>
                  <p>
                    {order.benefit
                      ? `What goes back to the card, and what goes back to ${possessive(
                          memberName
                        )} ${benefitLabel}.`
                      : 'What goes back to the card.'}
                  </p>
                </div>

                <div className="refund-panel">
                  <div className="amounts">
                    <div
                      className={`amount${
                        !split
                          ? ' empty'
                          : split.card > 0
                          ? ' has-value due'
                          : ''
                      }`}
                    >
                      <span className="amount-label">Back to the card</span>
                      <span className="amount-value">
                        {split ? formatToMoney(split.card, true) : '—'}
                      </span>
                      {cardSub && <span className="amount-sub">{cardSub}</span>}
                    </div>
                    {order.benefit && (
                      <div
                        className={`amount${
                          !split
                            ? ' empty'
                            : split.creditRestored > 0
                            ? ' has-value'
                            : ''
                        }`}
                      >
                        <span className="amount-label">
                          Back to {benefitLabel}
                        </span>
                        <span className="amount-value">
                          {split
                            ? restoredPhrase(
                                split.benefitType,
                                split.creditRestored
                              )
                            : '—'}
                        </span>
                        {benefitSub && (
                          <span className="amount-sub">{benefitSub}</span>
                        )}
                      </div>
                    )}
                  </div>

                  {shippingQuery.isSuccess && !shippingQuery.data && (
                    <p className="panel-note error">
                      Store settings have not been set up yet. Save them from
                      the settings menu next to Search, then reopen this.
                    </p>
                  )}
                  {!ready &&
                    (shippingQuery.isLoading || benefitQuery.isLoading) && (
                      <p className="panel-note">Loading pricing details...</p>
                    )}
                  {!split && ready && (
                    <p className="panel-note">
                      {cancelOnly
                        ? previousCard > 0
                          ? `Nothing more goes back: ${formatToMoney(
                              previousCard,
                              true
                            )} was already refunded to the card for this order.`
                          : 'No money moves: nothing is left to refund to the card for this order.'
                        : mode === 'items'
                        ? `Set how many of each item are being refunded, and the ${
                            order.benefit ? 'amounts show' : 'amount shows'
                          } here.`
                        : 'Enter an amount, and where it goes shows here.'}
                    </p>
                  )}

                  {split && shippingMatters && repricedShipping !== null && (
                    <div className="panel-row">
                      <div className="field">
                        <span className="group-label">Shipping</span>
                        <div
                          className="option-cards cols-2"
                          role="radiogroup"
                          aria-label="Shipping on this refund"
                        >
                          <label
                            htmlFor="refund-shipping-keep"
                            aria-label="Leave shipping as charged"
                            className={`option-card${
                              shippingChoice === 'keep' ? ' selected' : ''
                            }`}
                          >
                            <input
                              type="radio"
                              id="refund-shipping-keep"
                              name="refund-shipping"
                              checked={shippingChoice === 'keep'}
                              onChange={() => setShippingChoice('keep')}
                            />
                            <span className="option-body">
                              <span className="option-label">
                                Leave shipping as charged
                              </span>
                              <span className="option-description">
                                {shippingBefore > 0
                                  ? `The customer still pays the ${formatToMoney(
                                      shippingBefore,
                                      true
                                    )} shipping.`
                                  : 'Shipping stays free, as it was on the order.'}
                              </span>
                            </span>
                          </label>
                          <label
                            htmlFor="refund-shipping-reprice"
                            aria-label="Re-price shipping"
                            className={`option-card${
                              shippingChoice === 'reprice' ? ' selected' : ''
                            }`}
                          >
                            <input
                              type="radio"
                              id="refund-shipping-reprice"
                              name="refund-shipping"
                              checked={shippingChoice === 'reprice'}
                              onChange={() => setShippingChoice('reprice')}
                            />
                            <span className="option-body">
                              <span className="option-label">
                                Re-price shipping
                              </span>
                              <span className="option-description">
                                {repricedShipping === 0
                                  ? `Refund the ${formatToMoney(
                                      shippingBefore,
                                      true
                                    )} shipping.`
                                  : shippingBefore === 0
                                  ? `What is kept no longer earns free shipping, so ${formatToMoney(
                                      repricedShipping,
                                      true
                                    )} shipping is charged and the refund is that much smaller.`
                                  : `Shipping becomes ${formatToMoney(
                                      repricedShipping,
                                      true
                                    )} instead of ${formatToMoney(
                                      shippingBefore,
                                      true
                                    )}.`}
                              </span>
                            </span>
                          </label>
                        </div>
                      </div>
                    </div>
                  )}

                  {computed && computed.creditRestored > 0 && !ended && (
                    <div className="panel-row">
                      <div className="field">
                        <div className="checkbox-row">
                          <label htmlFor="refund-restore-credit">
                            <input
                              id="refund-restore-credit"
                              type="checkbox"
                              checked={restoreCredit}
                              onChange={e => setRestoreCredit(e.target.checked)}
                            />
                            Restore{' '}
                            {restoredPhrase(
                              computed.benefitType,
                              computed.creditRestored
                            )}{' '}
                            to {memberName}
                          </label>
                        </div>
                        <p className="hint">
                          Untick if the member has left or the program has
                          ended. The card refund is unaffected.
                        </p>
                        {restoreShort && member && (
                          <p className="inline-caution" role="note">
                            <ExclamationTriangleIcon aria-hidden="true" />
                            <span>
                              <strong>This cannot be restored as it is.</strong>{' '}
                              {memberName} has{' '}
                              {restoredPhrase(
                                computed.benefitType,
                                member.used ?? 0
                              )}{' '}
                              used on the benefit, less than this would give
                              back, so recording it would be refused. Untick the
                              box to go ahead without restoring, then use
                              Restore used on the member benefit panel for the
                              right amount.
                            </span>
                          </p>
                        )}
                      </div>
                    </div>
                  )}

                  {split && (
                    <div className="panel-rows">
                      {breakdown && (
                        <>
                          <div className="row">
                            <span className="muted">Items</span>
                            <span>{formatToMoney(breakdown.items, true)}</span>
                          </div>
                          {breakdown.benefit !== 0 && (
                            <div className="row">
                              <span className="muted">{benefitLabel}</span>
                              <span>{signedMoney(breakdown.benefit)}</span>
                            </div>
                          )}
                          <div className="row">
                            <span className="muted">Sales tax</span>
                            <span>{signedMoney(breakdown.salesTax)}</span>
                          </div>
                          {(breakdown.shipping !== 0 ||
                            breakdown.shippingKept > 0) && (
                            <div className="row">
                              <span className="muted">
                                Shipping
                                {breakdown.shipping < 0
                                  ? ', now charged on what is kept'
                                  : breakdown.shipping > 0
                                  ? ''
                                  : shippingMatters
                                  ? ', left as charged'
                                  : ', still charged on what is kept'}
                              </span>
                              <span>
                                {breakdown.shipping === 0
                                  ? 'Not refunded'
                                  : signedMoney(breakdown.shipping)}
                              </span>
                            </div>
                          )}
                          {notRestored > 0 && (
                            <div className="row">
                              <span className="muted">
                                Paid with {benefitLabel}, not restored
                              </span>
                              <span>{signedMoney(-notRestored)}</span>
                            </div>
                          )}
                          <div className="row sum">
                            <span>
                              {order.benefit ? 'Total going back' : 'Refund'}
                            </span>
                            <span>
                              {formatToMoney(
                                breakdown.total - notRestored,
                                true
                              )}
                            </span>
                          </div>
                        </>
                      )}
                      <div className={`row${breakdown ? ' gap' : ''}`}>
                        <span className="muted">Card paid</span>
                        <span>{formatToMoney(split.cardPaid, true)}</span>
                      </div>
                      {previousCard > 0 && (
                        <div className="row">
                          <span className="muted">
                            Already refunded to card
                          </span>
                          <span>{signedMoney(-previousCard)}</span>
                        </div>
                      )}
                      {mode === 'items' && (
                        <div className="row">
                          <span className="muted">
                            Left on the card after this refund
                          </span>
                          <span>
                            {formatToMoney(
                              Math.max(
                                0,
                                split.cardPaid - previousCard - split.card
                              ),
                              true
                            )}
                          </span>
                        </div>
                      )}
                      {mode === 'items' &&
                        !breakdown &&
                        (shippingMatters || split.shippingBefore > 0) && (
                          <div className="row">
                            <span className="muted">
                              Shipping after this refund
                            </span>
                            <span>
                              {formatToMoney(split.shippingAfter, true)}
                              {shippingMatters &&
                                (shippingChoice === 'keep'
                                  ? ' (left as charged)'
                                  : ' (re-priced)')}
                            </span>
                          </div>
                        )}
                    </div>
                  )}

                  {split && !moneyMoves && (
                    <p className="panel-note warn">
                      {restockIds.length > 0 || cancelCount > 0
                        ? `Nothing goes back to the card${
                            order.benefit ? ` or to ${memberName}` : ''
                          }.${
                            cancelCount > 0
                              ? ` ${cancelCount} item${
                                  cancelCount === 1 ? ' is' : 's are'
                                } canceled on the order.`
                              : ''
                          }${
                            restockIds.length > 0
                              ? ` ${restockCount} item${
                                  restockCount === 1 ? ' goes' : 's go'
                                } back into inventory.`
                              : ''
                          }`
                        : 'Nothing to refund.'}
                    </p>
                  )}

                  {split &&
                    mode === 'items' &&
                    !split.matchesCharge &&
                    !split.full && (
                      <p className="panel-note warn" role="note">
                        <ExclamationTriangleIcon aria-hidden="true" />
                        <span>
                          <strong>Check this amount before recording.</strong>{' '}
                          This order was charged{' '}
                          {formatToMoney(split.cardPaid, true)}, but
                          today&apos;s pricing puts it at{' '}
                          {formatToMoney(split.pricedAsPlaced, true)}, most
                          likely because the rules have changed since it was
                          placed. A partial refund is worked out by today&apos;s
                          rules, so it can be off by part of that difference. If
                          it looks wrong, record the right figure as an amount
                          instead.
                        </span>
                      </p>
                    )}

                  {split && split.card > 0 && (
                    <p className="panel-note warn" role="note">
                      <ExclamationTriangleIcon aria-hidden="true" />
                      <span>
                        <strong>Confirming does not refund the card.</strong>{' '}
                        Afterwards, refund {formatToMoney(split.card, true)} in
                        Stripe yourself, then mark it refunded on the order.
                      </span>
                    </p>
                  )}
                </div>
              </section>

              {(toCancel.length > 0 || partlyReturned.length > 0) && (
                <section className="form-section">
                  <div className="section-head">
                    <h4>Items that have not shipped</h4>
                    <p>
                      {cancelOnly
                        ? 'A refund on its own does not take an item off the order. These were refunded earlier but are still queued to be made and shipped.'
                        : toCancel.length > 0
                        ? 'A refund on its own does not take an item off the order. These are being refunded but are still queued to be made and shipped, so choose what happens to them.'
                        : 'A refund on its own does not change the order, so it still shows the full quantity to be made.'}
                    </p>
                  </div>
                  <div className="refund-panel">
                    {toCancel.length > 0 && (
                      <div className="panel-row">
                        <div className="field">
                          <span className="group-label">
                            {cancelOnly
                              ? toCancel.length === 1
                                ? '1 item was refunded in full earlier'
                                : `${toCancel.length} items were refunded in full earlier`
                              : earlierInCancel > 0
                              ? `${toCancel.length} items are refunded in full, ${earlierInCancel} of them earlier`
                              : toCancel.length === 1
                              ? '1 item is being refunded in full'
                              : `${toCancel.length} items are being refunded in full`}
                          </span>
                          <div
                            className="option-cards cols-2"
                            role="radiogroup"
                            aria-label="What happens to the items that have not shipped"
                          >
                            <label
                              htmlFor="refund-cancel-yes"
                              aria-label="Cancel on the order"
                              className={`option-card${
                                cancelItems ? ' selected' : ''
                              }`}
                            >
                              <input
                                type="radio"
                                id="refund-cancel-yes"
                                name="refund-cancel"
                                checked={cancelItems}
                                onChange={() => setCancelItems(true)}
                              />
                              <span className="option-body">
                                <span className="option-label">
                                  Cancel {toCancel.length === 1 ? 'it' : 'them'}{' '}
                                  on the order
                                </span>
                                <span className="option-description">
                                  Nobody makes or ships{' '}
                                  {toCancel.length === 1 ? 'it' : 'them'}.
                                </span>
                              </span>
                            </label>
                            <label
                              htmlFor="refund-cancel-no"
                              aria-label="Leave in the queue"
                              className={`option-card${
                                cancelItems ? '' : ' selected'
                              }`}
                            >
                              <input
                                type="radio"
                                id="refund-cancel-no"
                                name="refund-cancel"
                                checked={!cancelItems}
                                onChange={() => setCancelItems(false)}
                              />
                              <span className="option-body">
                                <span className="option-label">
                                  Leave {toCancel.length === 1 ? 'it' : 'them'}{' '}
                                  in the queue
                                </span>
                                <span className="option-description">
                                  {toCancel.length === 1
                                    ? 'It stays'
                                    : 'They stay'}{' '}
                                  on the order to be made and shipped, so
                                  nothing goes back into inventory for{' '}
                                  {toCancel.length === 1 ? 'it' : 'them'}.
                                </span>
                              </span>
                            </label>
                          </div>
                          <ul
                            className="cancel-list"
                            aria-label={
                              cancelItems
                                ? 'Items that will be canceled'
                                : 'Items that will stay in the queue'
                            }
                          >
                            {toCancel.map(item => (
                              <li key={item.id}>
                                <span className="cancel-item">
                                  <span className="item-name">{item.name}</span>
                                  <span className="sub">
                                    {[
                                      item.sku.color?.label,
                                      item.sku.size?.label,
                                      ...personalizationLines(item),
                                    ]
                                      .filter(Boolean)
                                      .join(' · ')}
                                  </span>
                                </span>
                                <span className="cancel-qty">
                                  Qty {item.quantity}
                                </span>
                                <span className="cancel-change">
                                  <span
                                    className={`item-status ${item.status.current.toLowerCase()}`}
                                  >
                                    {item.status.current}
                                  </span>
                                  {cancelItems ? (
                                    <>
                                      <ArrowRightIcon aria-hidden="true" />
                                      <span className="sr-only">becomes</span>
                                      <span className="item-status canceled">
                                        Canceled
                                      </span>
                                    </>
                                  ) : (
                                    <span className="cancel-stays">
                                      Stays in the queue
                                    </span>
                                  )}
                                </span>
                              </li>
                            ))}
                          </ul>
                          {toCancelNote && (
                            <p className="inline-caution" role="note">
                              <ExclamationTriangleIcon aria-hidden="true" />
                              <span>{toCancelNote}</span>
                            </p>
                          )}
                          {earlierLeftQueued > 0 && (
                            <p className="hint">
                              {earlierLeftQueued === 1
                                ? '1 item refunded earlier is still queued and is not changed here.'
                                : `${earlierLeftQueued} items refunded earlier are still queued and are not changed here.`}{' '}
                              Cancel {earlierLeftQueued === 1 ? 'it' : 'them'}{' '}
                              from the order&apos;s refund panel if{' '}
                              {earlierLeftQueued === 1 ? 'it is' : 'they are'}{' '}
                              not meant to go out.
                            </p>
                          )}
                          <p className="hint">
                            {cancelOnly
                              ? 'Inventory is not changed: that was settled when the item was refunded.'
                              : 'Inventory follows the Back to inventory column, not this choice.'}
                            {cancelItems && cancelsWholeOrder
                              ? ' Every item on the order will then be canceled, so the order becomes Canceled.'
                              : ''}
                          </p>
                        </div>
                      </div>
                    )}

                    {partlyReturned.length > 0 && (
                      <div className="panel-row">
                        <div className="field">
                          <span className="group-label">
                            {partlyReturned.length === 1
                              ? '1 item is being refunded in part'
                              : `${partlyReturned.length} items are being refunded in part`}
                          </span>
                          <ul
                            className="cancel-list"
                            aria-label="Items to make fewer of"
                          >
                            {partlyReturned.map(item => {
                              const back =
                                split?.cumulativeReturned.find(
                                  r => r.id === item.id
                                )?.quantity ?? 0;
                              return (
                                <li key={item.id}>
                                  <span className="cancel-item">
                                    <span className="item-name">
                                      {item.name}
                                    </span>
                                    <span className="sub">
                                      {[
                                        item.sku.color?.label,
                                        item.sku.size?.label,
                                        ...personalizationLines(item),
                                      ]
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </span>
                                  </span>
                                  <span className="cancel-qty">
                                    {back} of {item.quantity} refunded
                                  </span>
                                  <span className="cancel-change">
                                    <span className="cancel-stays">
                                      Still make {item.quantity - back}
                                    </span>
                                  </span>
                                </li>
                              );
                            })}
                          </ul>
                          <p className="inline-caution" role="note">
                            <ExclamationTriangleIcon aria-hidden="true" />
                            <span>
                              {partlyReturned.length === 1
                                ? 'It has'
                                : 'They have'}{' '}
                              not shipped, and the order still shows the full
                              quantity. Tell whoever fulfils it to make fewer.
                            </span>
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                </section>
              )}

              <section className="form-section">
                <div className="section-head">
                  <h4>
                    Reason <span className="optional">(optional)</span>
                    <span className="audience internal">
                      <LockClosedIcon aria-hidden="true" />
                      Macaport only
                    </span>
                  </h4>
                  <p>Shown on the order. Never sent to the customer.</p>
                </div>
                <div className="field-row reason-row reason-card">
                  <div className="field">
                    <label htmlFor="refund-reason">Reason</label>
                    <select
                      id="refund-reason"
                      value={reason}
                      onChange={e => setReason(e.target.value)}
                    >
                      <option value="">No reason given</option>
                      {REFUND_REASONS.map(r => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="refund-note">Details</label>
                    {/* One line until the words need more, then it grows,
                        so a long explanation stays in view while typing. */}
                    <textarea
                      id="refund-note"
                      className="grows"
                      rows={1}
                      autoComplete="off"
                      maxLength={300}
                      placeholder={
                        reason === 'Other'
                          ? 'What happened'
                          : 'Anything worth adding'
                      }
                      value={note}
                      onChange={e => {
                        setNote(e.target.value);
                        fitToContent(e.currentTarget);
                      }}
                    />
                  </div>
                </div>
              </section>

              {emailPreview && (
                <section className="form-section">
                  <div className="section-head">
                    <h4>Email to the customer</h4>
                    <p>
                      Sent when you confirm, unless you choose to tell the
                      customer yourself. Once sent it cannot be unsent.
                    </p>
                  </div>
                  <div className="field">
                    <div
                      className="option-cards cols-2"
                      role="radiogroup"
                      aria-label="Email the customer about this refund"
                    >
                      <label
                        htmlFor="refund-email-yes"
                        aria-label="Email the customer"
                        className={`option-card${
                          emailCustomer ? ' selected' : ''
                        }`}
                      >
                        <input
                          type="radio"
                          id="refund-email-yes"
                          name="refund-email"
                          checked={emailCustomer}
                          onChange={() => setEmailCustomer(true)}
                        />
                        <span className="option-body">
                          <span className="option-label">
                            Email the customer
                          </span>
                          <span className="option-description">
                            The email below goes out when you confirm.
                          </span>
                        </span>
                      </label>
                      <label
                        htmlFor="refund-email-no"
                        aria-label="Do not email"
                        className={`option-card${
                          emailCustomer ? '' : ' selected'
                        }`}
                      >
                        <input
                          type="radio"
                          id="refund-email-no"
                          name="refund-email"
                          checked={!emailCustomer}
                          onChange={() => setEmailCustomer(false)}
                        />
                        <span className="option-body">
                          <span className="option-label">Do not email</span>
                          <span className="option-description">
                            You tell them yourself. The order records that.
                          </span>
                        </span>
                      </label>
                    </div>
                  </div>
                  {!emailCustomer && (
                    <div className="callout" role="note" style={{ margin: 0 }}>
                      <ExclamationTriangleIcon aria-hidden="true" />
                      <span>
                        <strong>No email will be sent.</strong> The order will
                        show that the customer was told another way, by you.
                      </span>
                    </div>
                  )}
                  {emailCustomer && (
                    <div className="email-card">
                      <dl className="email-head">
                        <dt>To</dt>
                        <dd>{order.customer.email}</dd>
                        <dt>Subject</dt>
                        <dd className="subject">{emailPreview.subject}</dd>
                      </dl>
                      <div className="email-note">
                        <div className="email-note-head">
                          <label htmlFor="refund-customer-note">
                            Add a note to the email{' '}
                            <span className="optional">(optional)</span>
                          </label>
                          <span className="audience customer">
                            <EyeIcon aria-hidden="true" />
                            The customer reads this
                          </span>
                        </div>
                        <p className="email-note-about">
                          Anything you want to tell the customer in your own
                          words. It appears near the top of the email, under
                          &ldquo;A note from Macaport&rdquo;.
                        </p>
                        <textarea
                          id="refund-customer-note"
                          rows={3}
                          maxLength={MAX_CUSTOMER_NOTE_LENGTH}
                          placeholder="Write a note to the customer"
                          value={customerNote}
                          onChange={e => setCustomerNote(e.target.value)}
                        />
                        <p className="email-note-count" aria-live="polite">
                          {customerNote.length > 0
                            ? `${customerNote.length} of ${MAX_CUSTOMER_NOTE_LENGTH} characters`
                            : 'Left empty, the email goes out without a note.'}
                        </p>
                      </div>
                      {/* A click anywhere on the cut-off email opens it. The
                          button below it is the same control for the
                          keyboard, so this needs no key handler of its own. */}
                      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
                      <div
                        className={`email-peek${previewOpen ? ' open' : ''}`}
                        style={
                          previewOpen ? undefined : { maxHeight: PREVIEW_PEEK }
                        }
                        onClick={
                          previewOpen ? undefined : () => setPreviewOpen(true)
                        }
                      >
                        <p className="email-peek-label">
                          The email the customer will get
                        </p>
                        <iframe
                          id="refund-email-preview"
                          title="Refund email preview"
                          // No scripts. Same-origin only so its height can be
                          // read once it has loaded.
                          sandbox="allow-same-origin"
                          tabIndex={-1}
                          srcDoc={emailPreview.html}
                          style={{ height: previewHeight }}
                          onLoad={e => {
                            const frame = e.currentTarget;
                            const doc = frame.contentDocument;
                            if (!doc) return;
                            // The frame is as tall as the email, so it never
                            // scrolls. Without this a fraction of a pixel of
                            // overflow gives it a scrollbar of its own.
                            doc.documentElement.style.overflow = 'hidden';
                            // Measured with the frame collapsed: a document
                            // is never shorter than its frame, so a shorter
                            // email would otherwise keep the old height.
                            frame.style.height = '0px';
                            const height = Math.ceil(
                              Math.max(
                                doc.documentElement.scrollHeight,
                                doc.body.getBoundingClientRect().height
                              )
                            );
                            frame.style.height = `${height || previewHeight}px`;
                            if (height) setPreviewHeight(height);
                          }}
                        />
                      </div>
                      {previewHeight > PREVIEW_PEEK && (
                        <button
                          type="button"
                          className="email-toggle"
                          aria-expanded={previewOpen}
                          aria-controls="refund-email-preview"
                          onClick={() => setPreviewOpen(open => !open)}
                        >
                          {previewOpen
                            ? 'Show less of the email'
                            : 'Show the whole email'}
                          <ChevronDownIcon aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  )}
                </section>
              )}
            </fieldset>

            {refund.isError && (
              <div className="error-message">
                {(refund.error as Error)?.message}
              </div>
            )}

            <div className="form-footer sticky">
              <div className="footer-summary">
                {willDo.length > 0 ? (
                  <>
                    <span className="footer-label">When you confirm</span>
                    <dl className="footer-facts">
                      {willDo.map(fact => (
                        <div
                          key={fact.label}
                          className={fact.tone ? `fact ${fact.tone}` : 'fact'}
                        >
                          <dt>{fact.label}</dt>
                          <dd>{fact.value}</dd>
                        </div>
                      ))}
                    </dl>
                  </>
                ) : (
                  <span className="footer-note">
                    {split
                      ? 'There is nothing to record yet.'
                      : 'Nothing is recorded until you confirm.'}
                  </span>
                )}
              </div>
              <span className="footer-note">
                {split && split.card > 0
                  ? 'Stripe is not touched. You refund the card there.'
                  : ''}
              </span>
              <div className="buttons">
                <button
                  type="button"
                  className="secondary-button"
                  onClick={closeModal}
                  disabled={busy}
                >
                  {canceling ? 'Keep the order' : 'Cancel'}
                </button>
                <button
                  type="button"
                  className="primary-button"
                  onClick={handleConfirm}
                  disabled={
                    cancelOnly
                      ? !cancelItems || busy
                      : !split || nothing || restoreShort || busy
                  }
                >
                  {confirmLabel}
                </button>
              </div>
            </div>
            <ModalSpinner isLoading={busy} />
          </>
        )}
      </div>
    </ModalStyles>,
    document.body
  );
}
