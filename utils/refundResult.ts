import { Order } from '../interfaces';
import { RefundSplit, restoredPhrase } from './refund';

// What the refund modal shows once a refund or a cancel has been recorded:
// a title, one sentence saying whether anything is left for the admin, and a
// row for each thing the form said confirming would do (the card, the
// member's credit, the order, inventory, the customer), now with how it
// went. Kept apart from the modal so the wording can be checked by
// scripts/check-refunds.js.

export interface RefundDone {
  // Null when items were only canceled and no refund was worked out.
  split: RefundSplit | null;
  emailed: boolean;
  emailSkipped: boolean;
  redirectedTo: string | null;
  creditNotConfirmed: number;
  restocked: number;
  notRestocked: number;
  canceled: number;
  orderCanceled: boolean;
  // Lines paid back in full that are still queued after this.
  toCancel: number;
  // The admin asked for those lines to be canceled, so any still queued
  // are ones the cancel did not reach, not ones left on purpose.
  askedToCancel: boolean;
  // A refund by items, or a cancel: inventory could have changed.
  inventoryInPlay: boolean;
  // Cents earlier refunds on this order still had to go back to the card in
  // Stripe when this one was recorded. Stripe is marked for the order as a
  // whole, so marking this refund covers those as well.
  earlierCardDue: number;
  // The order's refunds before this one: cents to the card, credit put
  // back, and how many there were. With this refund's own figures they say
  // where the order stands now, without waiting for it to load again.
  earlierCard: number;
  earlierRestored: number;
  earlierRefunds: number;
}

// due: left for the admin to do by hand. done: happened. failed: was meant
// to happen and did not. none: nothing happened, by choice or by nature.
export type ResultTone = 'due' | 'done' | 'failed' | 'none';

export interface ResultRow {
  key: 'card' | 'benefit' | 'order' | 'inventory' | 'customer';
  label: string;
  value: string;
  tone: ResultTone;
  detail?: string;
  // Only outside production: where a redirected email really went.
  note?: string;
}

// Where the order's money stands once this refund is counted.
export interface RefundStanding {
  refundedToCard: number;
  restored: number;
  refunds: number;
}

export interface RefundResult {
  title: string;
  summary: string;
  // How many rows are due or failed. Those are listed first, under the
  // summary; the rest follow under restSummary.
  attention: number;
  // Said over the rows that need nothing, when some rows do need something.
  restSummary: string | null;
  // Cents still to refund on the card in Stripe for this refund. Zero once
  // it has been marked refunded there.
  cardDue: number;
  standing: RefundStanding;
  rows: ResultRow[];
}

const COUNT_WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five'];

function money(cents: number) {
  return restoredPhrase(null, cents);
}

function items(count: number) {
  return `${count} item${count === 1 ? '' : 's'}`;
}

function lowerFirst(text: string) {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

function possessive(name: string) {
  return name.endsWith('s') ? `${name}'` : `${name}'s`;
}

export function refundResult(
  done: RefundDone,
  context: {
    order: Pick<Order, 'benefit' | 'customer'>;
    // Who the credit goes back to.
    memberName: string;
    // The admin has clicked "Mark refunded in Stripe" on this screen.
    stripeMarked?: boolean;
  }
): RefundResult {
  const { split } = done;
  const { order, memberName } = context;
  const card = split?.card ?? 0;
  const restored = split?.creditRestored ?? 0;
  const moneyMoved = card > 0 || restored > 0;
  const marked = card > 0 && context.stripeMarked === true;
  const earlier = card > 0 ? done.earlierCardDue : 0;
  const rows: ResultRow[] = [];

  rows.push(
    marked
      ? {
          key: 'card',
          label: 'To the card',
          value: `${money(card)} refunded`,
          tone: 'done',
          detail:
            earlier > 0
              ? `Marked refunded in Stripe, along with ${money(
                  earlier
                )} from an earlier refund.`
              : 'Marked refunded in Stripe.',
        }
      : card > 0
      ? {
          key: 'card',
          label: 'To the card',
          value: money(card),
          tone: 'due',
          detail: `Not refunded yet. Make the refund in Stripe, then mark it here.${
            earlier > 0
              ? ` Marking also covers ${money(
                  earlier
                )} still due from an earlier refund, ${money(
                  card + earlier
                )} in all.`
              : ''
          }`,
        }
      : split
      ? {
          key: 'card',
          label: 'To the card',
          value: 'Nothing to refund',
          tone: 'none',
        }
      : {
          key: 'card',
          label: 'To the card',
          value: 'Nothing more',
          tone: 'none',
          detail: 'These items were refunded earlier.',
        }
  );

  if (split && order.benefit) {
    const label =
      order.benefit.type === 'credit' ? 'Member’s credit' : 'Member’s benefit';
    if (done.creditNotConfirmed > 0) {
      rows.push({
        key: 'benefit',
        label,
        value: `${restoredPhrase(
          order.benefit.type,
          done.creditNotConfirmed
        )} may not be restored`,
        tone: 'failed',
        detail: `Restoring it to ${memberName} hit an error and may not have gone through. Check their balance on the store page, and restore it by hand there if it is short.`,
      });
    } else if (restored > 0) {
      rows.push({
        key: 'benefit',
        label,
        value: `${restoredPhrase(split.benefitType, restored)} restored`,
        tone: 'done',
        detail: `Back on ${possessive(memberName)} ${split.benefitLabel}.`,
      });
    } else {
      rows.push({
        key: 'benefit',
        label,
        value: 'Nothing restored',
        tone: 'none',
      });
    }
  }

  const left = done.toCancel;
  if (done.canceled > 0 || left > 0) {
    const whereToCancel = `Use “Cancel ${
      left === 1 ? 'it' : 'them'
    }” in the order’s refund panel.`;
    if (left > 0 && done.askedToCancel) {
      rows.push({
        key: 'order',
        label: 'Order',
        value:
          done.canceled > 0
            ? `${items(done.canceled)} canceled, ${left} not`
            : `${items(left)} not canceled`,
        tone: 'failed',
        detail: `${
          left === 1 ? 'It' : 'They'
        } could not be canceled and may still be queued to be made and shipped. Check the order, then ${lowerFirst(
          whereToCancel
        )}`,
      });
    } else if (left > 0) {
      rows.push({
        key: 'order',
        label: 'Order',
        value: `${items(left)} left in the queue`,
        tone: 'none',
        detail: `As you chose, ${
          left === 1 ? 'it' : 'they'
        } will still be made and shipped. If that changes, ${lowerFirst(
          whereToCancel
        )}`,
      });
    } else {
      rows.push({
        key: 'order',
        label: 'Order',
        value: done.orderCanceled
          ? 'Canceled'
          : `${items(done.canceled)} canceled`,
        tone: 'done',
        detail: done.orderCanceled
          ? 'Every item on it is canceled, so nothing is left to make or ship.'
          : `No longer queued to be made and shipped.`,
      });
    }
  }

  if (done.inventoryInPlay || done.restocked > 0 || done.notRestocked > 0) {
    if (done.notRestocked > 0) {
      rows.push({
        key: 'inventory',
        label: 'Inventory',
        value:
          done.restocked > 0
            ? `${done.restocked} back in stock, ${done.notRestocked} not`
            : `${items(done.notRestocked)} not restocked`,
        tone: 'failed',
        detail: `The inventory product may no longer exist. If it does, add ${
          done.notRestocked === 1 ? 'it' : 'them'
        } to its stock count by hand.`,
      });
    } else if (done.restocked > 0) {
      rows.push({
        key: 'inventory',
        label: 'Inventory',
        value: `${done.restocked} back in stock`,
        tone: 'done',
      });
    } else {
      rows.push({
        key: 'inventory',
        label: 'Inventory',
        value: 'Not changed',
        tone: 'none',
      });
    }
  }

  if (!moneyMoved) {
    rows.push({
      key: 'customer',
      label: 'Customer',
      value: 'Not emailed',
      tone: 'none',
      detail:
        done.canceled > 0
          ? 'No money moved, so no email goes out. Let them know yourself if they have not heard.'
          : 'Nothing changed for them.',
    });
  } else if (done.emailSkipped) {
    rows.push({
      key: 'customer',
      label: 'Customer',
      value: 'Not emailed',
      tone: 'none',
      detail: 'As you chose. The order shows they were told another way.',
    });
  } else if (done.emailed) {
    rows.push({
      key: 'customer',
      label: 'Customer',
      value: 'Emailed',
      tone: 'done',
      detail: `Sent to ${order.customer.email}.`,
      ...(done.redirectedTo && {
        note: `Test environment: it went to ${done.redirectedTo} instead. That is the setup, not a fault.`,
      }),
    });
  } else {
    rows.push({
      key: 'customer',
      label: 'Customer',
      value: 'Email not sent',
      tone: 'failed',
      detail:
        'The refund email failed to send. Send it again from the order’s refund panel, or tell them another way.',
    });
  }

  const title = done.orderCanceled
    ? moneyMoved
      ? 'Order canceled and refund recorded'
      : 'Order canceled'
    : moneyMoved
    ? 'Refund recorded'
    : done.canceled > 0
    ? `${items(done.canceled)} canceled`
    : split
    ? 'Return recorded'
    : 'Nothing was canceled';

  const attention = rows.filter(
    row => row.tone === 'due' || row.tone === 'failed'
  ).length;
  const summary =
    attention === 0
      ? 'Nothing is left for you to do.'
      : `${COUNT_WORDS[attention] ?? attention} ${
          attention === 1 ? 'thing is' : 'things are'
        } left for you to do.`;

  const restSummary =
    attention > 0 && attention < rows.length
      ? 'Everything else is done.'
      : null;

  const standing = {
    refundedToCard: done.earlierCard + card,
    restored: done.earlierRestored + restored,
    refunds: done.earlierRefunds + (moneyMoved ? 1 : 0),
  };

  return {
    title,
    summary,
    attention,
    restSummary,
    cardDue: marked ? 0 : card,
    standing,
    rows,
  };
}
