// The refund note the customer gets: what goes in it, how it reads, and
// which ones have not gone out. No mail transport in here, so the refund
// modal renders the very message the route sends as its preview.

import { BenefitType } from '../core/memberBenefits/types';
import {
  Order,
  OrderItem,
  RefundEmailItem,
  RefundEmailRecord,
} from '../interfaces';
import {
  BORDER,
  BORDER_SOFT,
  escapeHtml,
  FONT,
  heading,
  lede,
  MACAPORT_ADDRESS,
  noteBox,
  shellHtml,
  standardFooter,
  storePhrase,
  SUPPORT_EMAIL,
  table,
} from './emailLayout';
import type { RefundSplit } from './refund';

// What one refund's email says. Saved on the order with the outcome, so a
// failed one can be sent again exactly as it was meant.
export type RefundEmailContent = Pick<
  RefundEmailRecord,
  | 'card'
  | 'creditRestored'
  | 'benefitType'
  | 'benefitLabel'
  | 'items'
  | 'breakdown'
  | 'note'
>;

// What was printed on an item for this customer, a line each: "Name: Smith
// (back)". Two hoodies with different names on them are different items to
// the customer, so wherever a refund lists an item it says which one.
export function personalizationLines(
  item: Pick<OrderItem, 'personalizationAddons'>
): string[] {
  const lines: string[] = [];
  for (const addon of item.personalizationAddons ?? []) {
    for (const part of [addon, ...(addon.subItems ?? [])]) {
      const value = String(part.value ?? '').trim();
      if (!value) continue;
      const where = String(part.location ?? '')
        .trim()
        .toLowerCase();
      lines.push(`${part.addon}: ${value}${where ? ` (${where})` : ''}`);
    }
  }
  return lines;
}

// Which refund this is on the order, counting from 1. Each refund that
// moves money leaves one email record, so the next is one past those. A
// refund recorded before emails were tracked left none and counts as one.
export function nextRefundNumber(order: Order): number {
  return (order.refund?.emails ?? []).length + untrackedRefunds(order) + 1;
}

// The number a refund already on the order was given, for sending its
// email again under the subject it first had.
export function refundNumberOf(order: Order, emailId: string): number {
  const index = (order.refund?.emails ?? []).findIndex(e => e.id === emailId);
  return index + untrackedRefunds(order) + 1;
}

// One when the order carries money refunded before email records were
// kept: more on the card, or more credit restored, than its records add up
// to. That refund came first, so every recorded one is numbered after it.
function untrackedRefunds(order: Order): number {
  const refund = order.refund;
  const emails = refund?.emails ?? [];
  const card = emails.reduce((sum, e) => sum + (e.card ?? 0), 0);
  const restored = emails.reduce((sum, e) => sum + (e.creditRestored ?? 0), 0);
  return (refund?.card ?? 0) > card || (refund?.creditRestored ?? 0) > restored
    ? 1
    : 0;
}

// The longest note an admin can add to the email.
export const MAX_CUSTOMER_NOTE_LENGTH = 500;

// `order` is the order as it stood before this refund, so the items listed
// are the ones that came back with it and not with earlier refunds.
export function refundEmailContent(
  order: Order,
  split: Pick<
    RefundSplit,
    | 'card'
    | 'creditRestored'
    | 'benefitType'
    | 'benefitLabel'
    | 'cumulativeReturned'
    | 'breakdown'
  >,
  // A few words from the admin to the customer, if they wrote any.
  note = '',
  // Lines refunded in full that stay on the order to be made and shipped
  // (a goodwill refund, say), by order item id. They are not canceled, so
  // the customer is not told they were.
  keptQueued: string[] = []
): RefundEmailContent {
  const before = new Map(
    (order.refund?.returnedItems ?? []).map(r => [r.id, r.quantity])
  );
  const returnedNow: Array<RefundEmailItem & { price: number }> = [];
  for (const returned of split.cumulativeReturned) {
    const item = order.items.find(i => i.id === returned.id);
    const quantity = returned.quantity - (before.get(returned.id) ?? 0);
    if (!item || quantity <= 0) continue;
    const personalization = personalizationLines(item);
    returnedNow.push({
      name: item.name,
      detail: [item.sku.color?.label, item.sku.size?.label]
        .filter(Boolean)
        .join(' · '),
      ...(personalization.length > 0 && { personalization }),
      quantity,
      price: item.price,
      // Only something that reached the customer can be returned. What
      // has not shipped is canceled, unless it is staying on the order.
      kind:
        item.status?.current === 'Shipped'
          ? 'returned'
          : keptQueued.includes(item.id)
          ? 'refunded'
          : 'canceled',
    });
  }
  // The customer only sees how the refund adds up when it adds up to what
  // they are getting. Credit the admin chose not to restore breaks that, so
  // the email then gives the amounts alone.
  const given =
    split.card + (split.benefitType === 'credit' ? split.creditRestored : 0);
  const breakdown =
    split.breakdown &&
    split.breakdown.total > 0 &&
    split.breakdown.total === given
      ? split.breakdown
      : undefined;
  // Each item carries its price only alongside that list, and only when the
  // item amounts add up to its first line. An amount on an item with nothing
  // to reconcile it against the refund would raise questions, not answer
  // them.
  const priced =
    breakdown !== undefined &&
    returnedNow.reduce((sum, i) => sum + i.price * i.quantity, 0) ===
      breakdown.items;
  const items: RefundEmailItem[] = returnedNow.map(({ price, ...item }) =>
    priced ? { ...item, price } : item
  );
  const trimmed = note.trim().slice(0, MAX_CUSTOMER_NOTE_LENGTH);
  return {
    card: split.card,
    creditRestored: split.creditRestored,
    benefitType: split.benefitType,
    benefitLabel: split.benefitLabel,
    items,
    ...(breakdown && { breakdown }),
    ...(trimmed && { note: trimmed }),
  };
}

// Refund emails nobody can vouch for: the send failed, or the request died
// before it reported back. Someone still has to tell the customer.
export function unsentRefundEmails(order: Order): RefundEmailRecord[] {
  return (order.refund?.emails ?? []).filter(
    e => e.status === 'failed' || e.status === 'pending'
  );
}

function money(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}

function restoredValue(benefitType: BenefitType | null, amount: number) {
  if (benefitType === 'freeItem') {
    return `${amount} free ${amount === 1 ? 'item' : 'items'}`;
  }
  return money(amount);
}

// The small capitals above a value, as in the storefront's emails.
const labelHtml = (text: string) =>
  `<div style="margin:0;color:#737373;font-family:${FONT};font-size:12px;line-height:1.4;font-weight:600;text-transform:uppercase;letter-spacing:0.06em;">${escapeHtml(
    text
  )}</div>`;

// "October 21, 2026". The day only, in Macaport's own time zone, so the
// preview in the browser and the email sent from the server agree and an
// evening order is not dated the next day.
function placedDate(iso: string | undefined) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-US', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

// "Items returned" for what the customer sent back, "Items canceled" for
// what was taken off the order before it shipped, "Items refunded" for what
// was paid back and is still on its way. Records saved before these were
// told apart have no kind and read as returned.
function itemGroups(items: RefundEmailItem[]) {
  const canceled = items.filter(i => i.kind === 'canceled');
  const refunded = items.filter(i => i.kind === 'refunded');
  const returned = items.filter(
    i => i.kind !== 'canceled' && i.kind !== 'refunded'
  );
  return [
    {
      label: returned.length === 1 ? 'Item returned' : 'Items returned',
      items: returned,
    },
    {
      label: canceled.length === 1 ? 'Item canceled' : 'Items canceled',
      items: canceled,
    },
    {
      label: refunded.length === 1 ? 'Item refunded' : 'Items refunded',
      items: refunded,
    },
  ].filter(group => group.items.length > 0);
}

// "2 × $25.00": how an item's amount was reached.
function itemSum(item: RefundEmailItem) {
  return `${item.quantity} × ${money(item.price ?? 0)}`;
}

const ADJUSTMENT_NOTE =
  'This is an adjustment to your order, so no items are listed.';

const CARD_TIMING =
  'It goes back to the card you paid with, and usually shows on your statement within 5 to 10 business days.';

// "-$10.00" for a line that makes the refund smaller.
function signedMoney(cents: number) {
  return `${cents < 0 ? '-' : ''}${money(Math.abs(cents))}`;
}

// How the refund adds up, a row each: the items, anything a discount had
// taken off them, the tax, the shipping, the total, and where the total
// went when it was split between the card and a credit. Shipping that was
// charged and is not coming back says so, since that is the first thing a
// customer asks when the refund is less than they paid.
function breakdownRows(
  breakdown: RefundEmailContent['breakdown'],
  benefitType: BenefitType | null,
  benefitLabel: string,
  card: number,
  creditRestored: number
) {
  if (!breakdown) return [];
  const rows: Array<{
    label: string;
    value: string;
    total?: boolean;
    // Under the total: where a part of it went.
    part?: boolean;
  }> = [{ label: 'Items', value: money(breakdown.items) }];
  if (breakdown.benefit !== 0) {
    rows.push({ label: benefitLabel, value: signedMoney(breakdown.benefit) });
  }
  if (breakdown.salesTax !== 0) {
    rows.push({ label: 'Sales tax', value: signedMoney(breakdown.salesTax) });
  }
  if (breakdown.shipping > 0) {
    rows.push({ label: 'Shipping', value: money(breakdown.shipping) });
  } else if (breakdown.shipping < 0) {
    rows.push({
      label: 'Shipping, now that the order is under the free shipping minimum',
      value: signedMoney(breakdown.shipping),
    });
  } else if (breakdown.shippingKept > 0) {
    rows.push({ label: 'Shipping', value: 'Not refunded' });
  }
  rows.push({
    label: card > 0 ? 'Refund total' : 'Total restored',
    value: money(breakdown.total),
    total: true,
  });
  // A total that went two ways says how much went each way, so it can be
  // matched to the two amounts at the top of the email. Only a credit is
  // money: a restored free item or discount is not part of the total.
  if (card > 0 && creditRestored > 0 && benefitType === 'credit') {
    rows.push(
      { label: 'To your card', value: money(card), part: true },
      {
        label: `To your ${benefitLabel}`,
        value: money(creditRestored),
        part: true,
      }
    );
  }
  return rows;
}

// The refund note, in the storefront's email layout. It goes out when the
// refund is recorded, which is before anyone has refunded the card in
// Stripe, so the card line says the refund is coming, never that it is done.
export function refundEmail({
  orderId,
  storeName,
  firstName,
  placedAt,
  card,
  creditRestored,
  benefitType,
  benefitLabel,
  items,
  breakdown,
  note,
  number = 1,
}: RefundEmailContent & {
  orderId: string;
  storeName: string;
  // Which refund this is on the order, from 1. A second refund says so in
  // its subject, so mail apps do not fold it into the first one's
  // conversation, where the repeated parts get hidden.
  number?: number;
  // For the greeting. Left out, the email opens without one.
  firstName?: string;
  // When the order was placed, to help the customer tell which order this
  // is. Left out, the email names the order by number alone.
  placedAt?: string;
}) {
  const greetingName = (firstName ?? '').trim();
  const placed = placedDate(placedAt);
  const placedClause = placed ? `, placed ${placed},` : '';
  const store = storePhrase(storeName);
  const restored = restoredValue(benefitType, creditRestored);
  const title =
    card > 0
      ? 'Your refund is on its way'
      : `Your ${benefitLabel} has been restored`;
  const preheader =
    card > 0
      ? `We're refunding ${money(card)} to your card for order #${orderId}.`
      : `${restored} is back on your ${benefitLabel} for order #${orderId}.`;

  // What the customer gets back, as one box: the amount is the point of the
  // email, so it is the largest thing in it.
  const amounts: Array<{ label: string; value: string; note: string }> = [];
  if (card > 0) {
    amounts.push({
      label: 'Refund to your card',
      value: money(card),
      note: CARD_TIMING,
    });
  }
  if (creditRestored > 0) {
    amounts.push({
      label: `Restored to your ${benefitLabel}`,
      value: restored,
      note: 'Ready to use on your next order.',
    });
  }
  const amountsHtml = amounts.length
    ? `<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" bgcolor="#fafafa" style="margin:20px 0 0;border-collapse:separate;background-color:#fafafa;border:1px solid ${BORDER};border-radius:10px;"><tbody>${amounts
        .map(
          (a, i) =>
            `<tr><td style="padding:16px 18px;${
              i === 0 ? '' : `border-top:1px solid ${BORDER_SOFT};`
            }">${labelHtml(
              a.label
            )}<div style="margin:2px 0 0;color:#171717;font-family:${FONT};font-size:24px;line-height:1.3;font-weight:700;letter-spacing:-0.01em;">${escapeHtml(
              a.value
            )}</div><div style="margin:2px 0 0;color:#737373;font-family:${FONT};font-size:13px;line-height:1.5;">${escapeHtml(
              a.note
            )}</div></td></tr>`
        )
        .join('')}</tbody></table>`
    : '';

  // What came back, one row each with its quantity, so "1 of the 2 you
  // ordered" is never left to guess.
  // Split by what happened to them: an item that reached the customer was
  // returned, one that never shipped was canceled. Each kind gets its own
  // list under its own heading.
  const groups = itemGroups(items);
  // With the amounts: what each item comes to on the right, and how that
  // was reached under it. Only when every item has its price, so the rows
  // add up to the "Items" line below them.
  const showAmounts =
    Boolean(breakdown) &&
    items.length > 0 &&
    items.every(i => typeof i.price === 'number');
  const itemsHtml = groups
    .map(
      group =>
        `<div style="margin:24px 0 0;">${labelHtml(
          group.label
        )}</div><div style="margin:8px 0 0;">${table(
          group.items
            .map((i, n) => {
              const edge = `border-top:1px solid ${BORDER_SOFT};${
                n === group.items.length - 1
                  ? `border-bottom:1px solid ${BORDER_SOFT};`
                  : ''
              }`;
              return `<tr><td valign="top" style="padding:12px 12px 12px 0;${edge}color:#171717;font-family:${FONT};font-size:15px;line-height:1.45;">${escapeHtml(
                i.name
              )}${
                i.detail
                  ? `<br /><span style="color:#737373;font-size:13px;">${escapeHtml(
                      i.detail
                    )}</span>`
                  : ''
              }${(i.personalization ?? [])
                .map(
                  line =>
                    `<br /><span style="color:#737373;font-size:13px;">${escapeHtml(
                      line
                    )}</span>`
                )
                .join(
                  ''
                )}</td><td valign="top" align="right" style="padding:12px 0;${edge}color:#171717;font-family:${FONT};font-size:15px;line-height:1.45;white-space:nowrap;">${
                showAmounts && typeof i.price === 'number'
                  ? `${money(
                      i.price * i.quantity
                    )}<br /><span style="color:#737373;font-size:13px;">${itemSum(
                      i
                    )}</span>`
                  : `Qty ${i.quantity}`
              }</td></tr>`;
            })
            .join('')
        )}</div>`
    )
    .join('');

  // A refund by amount is not a return, so it has no items to list. One
  // line says so, where the list would have been.
  const adjustmentHtml =
    items.length === 0
      ? `<p style="margin:16px 0 0;color:#737373;font-family:${FONT};font-size:14px;line-height:1.55;">${ADJUSTMENT_NOTE}</p>`
      : '';

  // How it adds up, under the items it is for. A box of its own with no
  // rules between its lines, like the sums at the foot of a receipt, so it
  // does not read as a second list of items.
  const rows = breakdownRows(
    breakdown,
    benefitType,
    benefitLabel,
    card,
    creditRestored
  );
  const breakdownHtml = rows.length
    ? `<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" bgcolor="#fafafa" style="margin:28px 0 0;border-collapse:separate;background-color:#fafafa;border:1px solid ${BORDER};border-radius:10px;"><tbody><tr><td style="padding:14px 18px 12px;">${labelHtml(
        'How it adds up'
      )}<div style="margin:8px 0 0;">${table(
        rows
          .map((row, n) => {
            // The total sits under a rule, with room above and below it.
            const top = row.total ? 10 : row.part ? 2 : 4;
            const bottom = rows[n + 1]?.total
              ? 10
              : row.total
              ? 6
              : row.part
              ? 2
              : 4;
            const rule = row.total ? `border-top:1px solid ${BORDER};` : '';
            const size = row.total ? 15 : row.part ? 13 : 14;
            const weight = row.total ? 'font-weight:700;' : '';
            const label = row.total
              ? '#171717'
              : row.part
              ? '#737373'
              : '#525252';
            const value = row.part ? '#737373' : '#171717';
            return `<tr><td valign="top" style="padding:${top}px 12px ${bottom}px ${
              row.part ? 12 : 0
            }px;${rule}color:${label};font-family:${FONT};font-size:${size}px;line-height:1.45;${weight}">${escapeHtml(
              row.label
            )}</td><td valign="top" align="right" style="padding:${top}px 0 ${bottom}px;${rule}color:${value};font-family:${FONT};font-size:${size}px;line-height:1.45;white-space:nowrap;${weight}">${escapeHtml(
              row.value
            )}</td></tr>`;
          })
          .join('')
      )}</div></td></tr></tbody></table>`
    : '';

  // The admin's own words, set apart from the rest so they read as a
  // person's and not as part of the form letter.
  const customerNote = (note ?? '').trim();
  const noteHtml = customerNote
    ? `<div style="margin:20px 0 0;padding:3px 0 3px 16px;border-left:3px solid #404040;">${labelHtml(
        'A note from Macaport'
      )}<div style="margin:5px 0 0;color:#171717;font-family:${FONT};font-size:15px;line-height:1.6;">${escapeHtml(
        customerNote
      ).replace(/\r?\n/g, '<br />')}</div></div>`
    : '';

  const body = `${heading(escapeHtml(title))}${lede(
    `${
      greetingName ? `Hi ${escapeHtml(greetingName)}, this is for` : 'For'
    } order <strong style="color:#171717;white-space:nowrap;">#${escapeHtml(
      orderId
    )}</strong>${escapeHtml(placedClause)} from the ${escapeHtml(store)}.`
  )}${noteHtml}${amountsHtml}${itemsHtml}${adjustmentHtml}${breakdownHtml}${noteBox(
    `Questions about this refund? Reply to this email, or write to <a href="mailto:${SUPPORT_EMAIL}" style="color:#737373;">${SUPPORT_EMAIL}</a>.`,
    24
  )}`;

  const footer = standardFooter(
    `You are receiving this because of your order <span style="white-space:nowrap;">#${escapeHtml(
      orderId
    )}</span> from the ${escapeHtml(store)} at macaport.com.`
  );

  const lines = [
    ...(greetingName ? [`Hi ${greetingName},`, ''] : []),
    `${title}`,
    '',
    `For order #${orderId}${placedClause} from the ${store}.`,
    '',
    ...(customerNote ? ['A note from Macaport:', customerNote, ''] : []),
  ];
  if (card > 0) {
    lines.push(`Refund to your card: ${money(card)}`, CARD_TIMING, '');
  }
  if (creditRestored > 0) {
    lines.push(
      `Restored to your ${benefitLabel}: ${restored}`,
      'Ready to use on your next order.',
      ''
    );
  }
  if (items.length > 0) {
    for (const group of groups) {
      lines.push(`${group.label}:`);
      for (const i of group.items) {
        lines.push(
          `- ${[i.name, i.detail, ...(i.personalization ?? [])]
            .filter(Boolean)
            .join(', ')}, ${
            showAmounts && typeof i.price === 'number'
              ? `${itemSum(i)} = ${money(i.price * i.quantity)}`
              : `qty ${i.quantity}`
          }`
        );
      }
      lines.push('');
    }
  } else {
    lines.push(ADJUSTMENT_NOTE, '');
  }
  if (rows.length > 0) {
    lines.push('How it adds up:');
    for (const row of rows) lines.push(`- ${row.label}: ${row.value}`);
    lines.push('');
  }
  lines.push(
    `Questions about this refund? Reply to this email, or write to ${SUPPORT_EMAIL}.`,
    '',
    'Macaport',
    MACAPORT_ADDRESS
  );

  // The amount leads, so two refunds on one order read as two emails. The
  // number covers two refunds of the same amount.
  const later = number > 1 ? ` (refund ${number})` : '';
  return {
    subject:
      (card > 0
        ? `Your ${money(card)} refund for ${store} order #${orderId}`
        : `${restored} restored to your ${benefitLabel} for order #${orderId}`) +
      later,
    text: lines.join('\n'),
    html: shellHtml({ title, preheader, body, footer }),
  };
}
