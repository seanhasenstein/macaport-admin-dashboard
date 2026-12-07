import React from 'react';
import styled from 'styled-components';
import { format } from 'date-fns';
import {
  ArrowTopRightOnSquareIcon,
  ChatBubbleLeftEllipsisIcon,
  CheckCircleIcon,
  EnvelopeIcon,
  ExclamationTriangleIcon,
} from '@heroicons/react/20/solid';

import { formatToMoney } from '../../utils';
import {
  formatBenefitAmount,
  stripeRefundDue,
} from '../../utils/memberBenefit';
import {
  useMarkStripeRefunded,
  useRefundEmailAction,
  useUndoStripeRefunded,
} from '../../hooks/useRefundMutation';
import { adminName } from '../../utils/admins';
import { refundedStillQueued, restoredPhrase } from '../../utils/refund';

import {
  Order,
  OrderRefund,
  RefundBreakdown,
  RefundEmailRecord,
  RefundNote,
  Store,
} from '../../interfaces';

type Props = {
  order: Order;
  store: Store;
  // Opens the cancel flow for items a refund paid back but left queued.
  onCancelQueued?: () => void;
};

const WHEN = "MMM d, yyyy 'at' h:mm a";

// "$12.00 to card, $5.00 restored": what one refund's email told the customer.
function emailAmounts(email: RefundEmailRecord) {
  return [
    email.card > 0 && `${formatToMoney(email.card, true)} to card`,
    email.creditRestored > 0 &&
      `${restoredPhrase(email.benefitType, email.creditRestored)} restored`,
  ]
    .filter(Boolean)
    .join(', ');
}

// "Items $65.00 · Sales tax $3.58 · Shipping not refunded": how one refund
// added up, as its email told the customer.
function breakdownLine(breakdown: RefundBreakdown) {
  const signed = (cents: number) =>
    `${cents < 0 ? '-' : ''}${formatToMoney(Math.abs(cents), true)}`;
  return [
    `Items ${formatToMoney(breakdown.items, true)}`,
    breakdown.benefit !== 0 && `Benefit ${signed(breakdown.benefit)}`,
    breakdown.salesTax !== 0 && `Sales tax ${signed(breakdown.salesTax)}`,
    breakdown.shipping !== 0
      ? `Shipping ${signed(breakdown.shipping)}`
      : breakdown.shippingKept > 0 && 'Shipping not refunded',
  ]
    .filter(Boolean)
    .join(' · ');
}

type RefundEntry = {
  email: RefundEmailRecord;
  when: string;
  by: string;
  notes: RefundNote[];
  // Whether this refund's card money has been marked refunded in Stripe.
  // Null when nothing went to the card.
  stripe: 'done' | 'due' | null;
};

// A reason recorded before reasons carried their refund's id belongs to the
// refund recorded at the same moment.
const SAME_REFUND_MS = 2 * 60 * 1000;

// The order's refunds, one entry each, oldest first. Every refund that
// moves money leaves one email record, sent or not, so those are the
// refunds. Stripe is marked as one running figure, so it covers the oldest
// refunds first. `loose` is the reasons that belong to none of them, such
// as a cancel that moved no money.
function refundEntries(refund: OrderRefund) {
  const emails = refund.emails ?? [];
  const taken = new Set<RefundNote>();
  const marked = refund.stripeRefunded ?? 0;
  // Card money refunded before refunds were recorded one by one.
  let running = Math.max(
    0,
    (refund.card ?? 0) - emails.reduce((sum, e) => sum + e.card, 0)
  );
  const entries: RefundEntry[] = emails.map(email => {
    const when = email.recordedAt ?? email.at;
    const notes = (refund.notes ?? []).filter(note => {
      if (taken.has(note) || note.noMoney) return false;
      const mine = note.refundId
        ? note.refundId === email.id
        : Math.abs(new Date(note.at).getTime() - new Date(when).getTime()) <
          SAME_REFUND_MS;
      if (mine) taken.add(note);
      return mine;
    });
    running += email.card;
    return {
      email,
      when,
      by: email.recordedBy ?? email.by,
      notes,
      stripe: email.card === 0 ? null : running <= marked ? 'done' : 'due',
    };
  });
  return {
    entries,
    loose: (refund.notes ?? []).filter(note => !taken.has(note)),
  };
}

// What has been refunded on the order, whether the card part has been done
// in Stripe yet, and whether the customer was emailed about it. The
// dashboard never calls Stripe, so a card refund stays "due" until someone
// does it there and marks it here.
export default function OrderRefundPanel({
  order,
  store,
  onCancelQueued,
}: Props) {
  const markStripeRefunded = useMarkStripeRefunded({ order, store });
  const undoStripeRefunded = useUndoStripeRefunded({ order, store });
  const emailAction = useRefundEmailAction({ order, store });
  const resetMarkStripe = markStripeRefunded.reset;
  const resetUndo = undoStripeRefunded.reset;
  const resetEmailAction = emailAction.reset;
  React.useEffect(() => {
    resetMarkStripe();
    resetUndo();
    resetEmailAction();
  }, [order.orderId, resetMarkStripe, resetUndo, resetEmailAction]);

  const refund = order.refund;
  const card = refund?.card ?? 0;
  const restored = refund?.creditRestored ?? 0;
  const itemsReturned = (refund?.returnedItems ?? []).reduce(
    (sum, r) => sum + r.quantity,
    0
  );
  // A return can be recorded with no money in it (an order a credit paid
  // for after the member left, or one that cost nothing). It still has
  // items, a reason and maybe a line left queued, so it still shows.
  const moneyMoved = card > 0 || restored > 0;
  if (
    !refund ||
    (!moneyMoved && itemsReturned === 0 && (refund.notes ?? []).length === 0)
  ) {
    return null;
  }

  const due = stripeRefundDue(order);
  const status: 'due' | 'done' | 'none' =
    card === 0 ? 'none' : due > 0 ? 'due' : 'done';
  const { entries, loose } = refundEntries(refund);
  const several = entries.length > 1;
  // Each refund says where it stands in Stripe only when they differ:
  // otherwise the panel's own status says it for all of them.
  const stripeStates = new Set(entries.map(e => e.stripe).filter(Boolean));
  const mixedStripe = stripeStates.size > 1;
  // Paid back in full but still on the order to be made and shipped.
  const queued = refundedStillQueued(order).length;

  return (
    <OrderRefundPanelStyles id="order-refund-panel" className={status}>
      <div className="panel-head">
        <p className="panel-title">
          {!moneyMoved
            ? 'Return recorded'
            : refund.status === 'Full'
            ? 'Full refund'
            : 'Partial refund'}
          {several && (
            <span className="panel-count">in {entries.length} refunds</span>
          )}
        </p>
        {status === 'due' && (
          <span className="pill due">Stripe refund due</span>
        )}
        {status === 'done' && (
          <span className="pill done">Refunded in Stripe</span>
        )}
      </div>

      {queued > 0 && (
        <div className="queued" role="note">
          <p className="queued-text">
            <ExclamationTriangleIcon className="queued-icon" aria-hidden />
            <span>
              <strong>
                {queued === 1
                  ? '1 refunded item is'
                  : `${queued} refunded items are`}{' '}
                still queued to be made and shipped.
              </strong>{' '}
              Cancel {queued === 1 ? 'it' : 'them'} unless{' '}
              {queued === 1 ? 'it is' : 'they are'} still meant to go out.
            </span>
          </p>
          {onCancelQueued && (
            <button
              type="button"
              className="queued-button"
              onClick={onCancelQueued}
            >
              Cancel {queued === 1 ? 'it' : 'them'}
            </button>
          )}
        </div>
      )}

      <dl className="rows">
        {card > 0 && (
          <div className="row">
            <dt>To card</dt>
            <dd>{formatToMoney(card, true)}</dd>
          </div>
        )}
        {restored > 0 && order.benefit && (
          <div className="row">
            <dt>Credit restored</dt>
            <dd>{formatBenefitAmount(order.benefit.type, restored)}</dd>
          </div>
        )}
        {itemsReturned > 0 && (
          <div className="row">
            <dt>{moneyMoved ? 'Items refunded' : 'Items returned'}</dt>
            <dd>{itemsReturned}</dd>
          </div>
        )}
        {!moneyMoved && (
          <div className="row">
            <dt>Money</dt>
            <dd>None given back</dd>
          </div>
        )}
      </dl>

      {entries.length > 0 && (
        <ol className="refunds">
          {entries.map(({ email, when, by, notes, stripe }, index) => {
            const acting =
              emailAction.isLoading && emailAction.variables?.id === email.id;
            const failedHere =
              emailAction.isError && emailAction.variables?.id === email.id;
            const unsent =
              email.status === 'failed' || email.status === 'pending';
            const redirected =
              email.status === 'sent' &&
              Boolean(email.deliveredTo) &&
              email.deliveredTo !== email.to;
            // The email's own time only says something when it is not the
            // refund's: sent again later, or the customer told afterwards.
            // Every send stamps the record a moment after the refund, so
            // only a real gap counts as later.
            const emailLater =
              !unsent &&
              email.recordedAt &&
              new Date(email.at).getTime() -
                new Date(email.recordedAt).getTime() >
                SAME_REFUND_MS
                ? `${format(new Date(email.at), WHEN)}${
                    email.by ? ` · ${adminName(email.by)}` : ''
                  }`
                : '';

            return (
              <li key={email.id} className="refund">
                <div className="refund-head">
                  <p className="refund-title">
                    {several
                      ? `Refund ${index + 1} of ${entries.length}`
                      : 'Recorded'}
                  </p>
                  <p className="refund-when">
                    {format(new Date(when), WHEN)}
                    {by ? ` · ${adminName(by)}` : ''}
                  </p>
                </div>

                {several && (
                  <p className="refund-amounts">
                    {emailAmounts(email)}
                    {mixedStripe && stripe && (
                      <span className={`refund-stripe ${stripe}`}>
                        {stripe === 'done'
                          ? 'Refunded in Stripe'
                          : 'Stripe refund due'}
                      </span>
                    )}
                  </p>
                )}

                {email.items.length > 0 ? (
                  <ul className="refund-items">
                    {email.items.map((item, n) => (
                      <li key={n}>
                        <span className="refund-item-name">
                          {item.quantity} × {item.name}
                        </span>
                        <span className="refund-item-detail">
                          {[
                            item.detail,
                            ...(item.personalization ?? []),
                            item.kind === 'canceled'
                              ? 'Canceled'
                              : item.kind === 'refunded'
                              ? 'Refunded, still on the order'
                              : 'Returned',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="refund-sums">By amount, with no items.</p>
                )}
                {email.breakdown && (
                  <p className="refund-sums">
                    {breakdownLine(email.breakdown)}
                  </p>
                )}

                {unsent ? (
                  <div className="email unsent" role="alert">
                    <ExclamationTriangleIcon
                      className="email-icon"
                      aria-hidden
                    />
                    <div className="email-body">
                      <p className="email-title">
                        {email.status === 'failed'
                          ? `The refund email to ${email.to} failed to send`
                          : `The refund email to ${email.to} was not confirmed as sent`}
                      </p>
                      <div className="email-actions">
                        <button
                          type="button"
                          className="button primary"
                          onClick={() =>
                            emailAction.mutate({
                              id: email.id,
                              action: 'resend',
                            })
                          }
                          disabled={emailAction.isLoading}
                        >
                          {acting && emailAction.variables?.action === 'resend'
                            ? 'Sending...'
                            : 'Send again'}
                        </button>
                        <button
                          type="button"
                          className="button secondary"
                          onClick={() =>
                            emailAction.mutate({ id: email.id, action: 'told' })
                          }
                          disabled={emailAction.isLoading}
                        >
                          {acting && emailAction.variables?.action === 'told'
                            ? 'Saving...'
                            : 'I told them another way'}
                        </button>
                      </div>
                      {failedHere && (
                        <p className="email-error">
                          {(emailAction.error as Error)?.message}
                        </p>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="email">
                    {email.status === 'sent' ? (
                      <EnvelopeIcon className="email-icon" aria-hidden />
                    ) : (
                      <CheckCircleIcon className="email-icon" aria-hidden />
                    )}
                    <div className="email-body">
                      <p className="email-title">
                        {email.status === 'told'
                          ? 'Customer told another way'
                          : redirected
                          ? `Test environment: email for ${email.to} went to ${email.deliveredTo}`
                          : `Customer emailed at ${email.to}`}
                      </p>
                      {emailLater && <p className="email-meta">{emailLater}</p>}
                      {email.status === 'sent' && email.note && (
                        <p className="email-meta">
                          Note to the customer: &ldquo;{email.note}&rdquo;
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {notes.map(note => (
                  <ReasonLine key={`${note.at}-${note.text}`} note={note} />
                ))}
              </li>
            );
          })}
        </ol>
      )}

      {loose.length > 0 && (
        <div className="loose">
          {loose.map(note => (
            <ReasonLine key={`${note.at}-${note.text}`} note={note} dated />
          ))}
        </div>
      )}

      {status === 'due' && (
        <div className="panel-foot">
          <p className="foot-text">
            <ExclamationTriangleIcon className="foot-icon" aria-hidden />
            <span>
              Refund {formatToMoney(due, true)} to the card in Stripe, then mark
              it done here.
            </span>
          </p>
          <div className="foot-actions">
            <a
              href={`https://dashboard.stripe.com/payments/${order.stripeId}`}
              target="_blank"
              rel="noreferrer"
              className="button secondary"
            >
              Open in Stripe
              <ArrowTopRightOnSquareIcon className="button-icon" aria-hidden />
            </a>
            <button
              type="button"
              className="button primary"
              onClick={() => markStripeRefunded.mutate()}
              disabled={markStripeRefunded.isLoading}
            >
              {markStripeRefunded.isLoading
                ? 'Saving...'
                : 'Mark refunded in Stripe'}
            </button>
          </div>
          {markStripeRefunded.isError && (
            <p className="foot-error" role="alert">
              {(markStripeRefunded.error as Error)?.message}
            </p>
          )}
        </div>
      )}

      {status === 'done' && (
        <div className="panel-foot">
          <p className="foot-text">
            <CheckCircleIcon className="foot-icon" aria-hidden />
            <span>
              Marked refunded in Stripe
              {refund.stripeRefundedAt
                ? ` on ${format(
                    new Date(refund.stripeRefundedAt),
                    "MMM d, yyyy 'at' h:mm a"
                  )}`
                : ''}
              {refund.stripeRefundedBy
                ? ` by ${adminName(refund.stripeRefundedBy)}`
                : ''}
              .
            </span>
          </p>
          <button
            type="button"
            className="undo"
            onClick={() => undoStripeRefunded.mutate()}
            disabled={undoStripeRefunded.isLoading}
          >
            {undoStripeRefunded.isLoading ? 'Undoing...' : 'Undo'}
          </button>
          {undoStripeRefunded.isError && (
            <p className="foot-error" role="alert">
              {(undoStripeRefunded.error as Error)?.message}
            </p>
          )}
        </div>
      )}
    </OrderRefundPanelStyles>
  );
}

// Why a refund was made, as the admin recorded it. Under its own refund the
// time and name are the refund's, so they are only shown when it stands
// alone.
function ReasonLine({ note, dated }: { note: RefundNote; dated?: boolean }) {
  return (
    <div className="email">
      <ChatBubbleLeftEllipsisIcon className="email-icon" aria-hidden />
      <div className="email-body">
        <p className="email-title">
          Reason: {[note.reason, note.text].filter(Boolean).join('. ')}
        </p>
        {dated && (
          <p className="email-meta">
            {format(new Date(note.at), WHEN)}
            {note.by ? ` · ${adminName(note.by)}` : ''}
          </p>
        )}
      </div>
    </div>
  );
}

// Coloured by status: amber while the card refund is still owed in Stripe,
// green once it has been marked done, and a quiet grey when nothing went
// to the card. Each status sets the same few variables.
const OrderRefundPanelStyles = styled.section`
  --panel-bg: #fafafa;
  --panel-border: #e4e4e7;
  --panel-rule: #ececef;
  --panel-title: #3f3f46;
  --foot-bg: #f4f4f5;
  --foot-text: #3f3f46;
  --accent: #52525b;
  --pill-bg: #e4e4e7;
  --pill-border: #d4d4d8;

  &.due {
    --panel-bg: #fffbeb;
    --panel-border: #f3c77f;
    --panel-rule: #fbe3b4;
    --panel-title: #92400e;
    --foot-bg: #fef0c7;
    --foot-text: #78350f;
    --accent: #b45309;
    --pill-bg: #fde9a8;
    --pill-border: #f1c869;
  }

  &.done {
    --panel-bg: #f0fdf4;
    --panel-border: #a7e3bd;
    --panel-rule: #cdeedb;
    --panel-title: #065f46;
    --foot-bg: #dcfce7;
    --foot-text: #065f46;
    --accent: #059669;
    --pill-bg: #c6f1d6;
    --pill-border: #93dbb1;
  }

  margin: 1rem 2.5rem 0;
  background-color: var(--panel-bg);
  border: 1px solid var(--panel-border);
  border-radius: 0.5rem;
  overflow: hidden;

  .panel-head {
    padding: 0.75rem 1rem;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 0.75rem;
    border-bottom: 1px solid var(--panel-rule);
  }

  .panel-title {
    color: var(--panel-title);
    font-size: 0.6875rem;
    font-weight: 700;
    line-height: 1;
    letter-spacing: 0.1rem;
    text-transform: uppercase;
  }

  .pill {
    padding: 0.25rem 0.625rem;
    color: var(--panel-title);
    font-size: 0.75rem;
    font-weight: 600;
    line-height: 1.2;
    background-color: var(--pill-bg);
    border: 1px solid var(--pill-border);
    border-radius: 9999px;
    white-space: nowrap;
  }

  .rows {
    margin: 0;
    padding: 0.25rem 1rem;
  }

  .row {
    padding: 0.5rem 0;
    display: flex;
    justify-content: space-between;
    gap: 1rem;
    font-size: 0.9375rem;
    font-weight: 500;
    line-height: 1.2;
  }

  .row + .row {
    border-top: 1px solid var(--panel-rule);
  }

  dt {
    color: #09090b;
  }

  dd {
    margin: 0;
    color: #3f3f46;
    text-align: right;
  }

  .panel-count {
    margin-left: 0.5rem;
    font-weight: 600;
    letter-spacing: 0.05rem;
    opacity: 0.75;
  }

  /* One block per refund, oldest first. */
  .refunds {
    margin: 0;
    padding: 0;
    list-style: none;
    border-top: 1px solid var(--panel-border);
  }

  .refund {
    margin: 0;
    padding: 0.75rem 0 0.375rem;
  }

  .refund + .refund {
    border-top: 1px solid var(--panel-border);
  }

  .refund-head {
    padding: 0 1rem;
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.125rem 0.75rem;
  }

  .refund-title {
    margin: 0;
    color: var(--panel-title);
    font-size: 0.6875rem;
    font-weight: 700;
    line-height: 1.3;
    letter-spacing: 0.075rem;
    text-transform: uppercase;
  }

  .refund-when {
    margin: 0;
    color: #71717a;
    font-size: 0.75rem;
    line-height: 1.3;
  }

  .refund-amounts {
    margin: 0.375rem 0 0;
    padding: 0 1rem;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.25rem 0.75rem;
    color: #09090b;
    font-size: 0.9375rem;
    font-weight: 600;
    line-height: 1.3;
  }

  .refund-stripe {
    font-size: 0.75rem;
    font-weight: 600;
  }

  .refund-stripe.due {
    color: #b45309;
  }

  .refund-stripe.done {
    color: #047857;
  }

  .refund-items {
    margin: 0.375rem 0 0;
    padding: 0 1rem;
    list-style: none;
  }

  .refund-items li + li {
    margin-top: 0.25rem;
  }

  .refund-item-name {
    display: block;
    color: #3f3f46;
    font-size: 0.875rem;
    font-weight: 500;
    line-height: 1.4;
  }

  .refund-item-detail,
  .refund-sums {
    display: block;
    color: #71717a;
    font-size: 0.75rem;
    line-height: 1.4;
  }

  .refund-sums {
    margin: 0.25rem 0 0;
    padding: 0 1rem;
  }

  .loose {
    border-top: 1px solid var(--panel-border);
  }

  .email {
    margin: 0;
    padding: 0.375rem 1rem;
    display: flex;
    align-items: flex-start;
    gap: 0.5rem;
  }

  .refund-sums + .email,
  .refund-items + .email {
    margin-top: 0.25rem;
  }

  .email.unsent {
    margin-top: 0.5rem;
    margin-bottom: 0.375rem;
    padding: 0.625rem 1rem;
  }

  .email-icon {
    flex-shrink: 0;
    margin-top: 0.125rem;
    width: 1rem;
    height: 1rem;
    color: var(--accent);
  }

  .email-body {
    min-width: 0;
    flex: 1;
  }

  .email-title {
    margin: 0;
    color: #3f3f46;
    font-size: 0.875rem;
    font-weight: 500;
    line-height: 1.4;
    overflow-wrap: anywhere;
  }

  .email-meta {
    margin: 0.125rem 0 0;
    color: #71717a;
    font-size: 0.75rem;
    line-height: 1.4;
  }

  /* An email that did not go out is red whatever the panel's own status,
     so it is not lost in a green "Refunded in Stripe" panel. */
  .email.unsent {
    --accent: #b91c1c;
    --panel-title: #991b1b;
    --panel-border: #fecaca;
    --panel-bg: #fef2f2;
    --foot-text: #991b1b;
    background-color: #fef2f2;
    box-shadow: inset 3px 0 0 #dc2626;
  }

  .email.unsent .email-icon {
    color: #dc2626;
  }

  .email.unsent .email-title {
    color: #991b1b;
    font-weight: 600;
  }

  .email.unsent .email-meta {
    color: #b91c1c;
  }

  .email-actions {
    margin: 0.5rem 0 0;
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .email-error {
    margin: 0.5rem 0 0;
    color: #991b1b;
    font-size: 0.8125rem;
    font-weight: 500;
  }

  /* Always amber, whatever the panel's own state: it is something to do. */
  .queued {
    padding: 0.625rem 1rem;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
    background-color: #fef0c7;
    border-bottom: 1px solid #f3c77f;
  }

  .queued-text {
    display: flex;
    align-items: flex-start;
    gap: 0.5rem;
    color: #78350f;
    font-size: 0.875rem;
    line-height: 1.4;
  }

  .queued-icon {
    flex-shrink: 0;
    margin-top: 0.0625rem;
    width: 1rem;
    height: 1rem;
    color: #b45309;
  }

  .queued-button {
    margin-left: auto;
    padding: 0.4375rem 0.75rem;
    color: #78350f;
    font-size: 0.8125rem;
    font-weight: 600;
    line-height: 1.2;
    background-color: #fff;
    border: 1px solid #f3c77f;
    border-radius: 0.375rem;
    cursor: pointer;
    white-space: nowrap;
  }

  .queued-button:hover {
    background-color: #fffbeb;
  }

  .panel-foot {
    padding: 0.75rem 1rem;
    background-color: var(--foot-bg);
    border-top: 1px solid var(--panel-border);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem 1rem;
  }

  .foot-text {
    display: flex;
    align-items: flex-start;
    gap: 0.5rem;
    color: var(--foot-text);
    font-size: 0.875rem;
    font-weight: 500;
    line-height: 1.4;
  }

  .foot-icon {
    flex-shrink: 0;
    margin-top: 0.0625rem;
    width: 1rem;
    height: 1rem;
    color: var(--accent);
  }

  .foot-actions {
    display: flex;
    gap: 0.5rem;
    margin-left: auto;
  }

  .button {
    padding: 0.4375rem 0.75rem;
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    font-size: 0.8125rem;
    font-weight: 600;
    line-height: 1.2;
    border-radius: 0.375rem;
    border: 1px solid transparent;
    cursor: pointer;
    white-space: nowrap;
    text-decoration: none;
  }

  .button:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  .button.secondary {
    color: var(--foot-text);
    background-color: #fff;
    border-color: var(--panel-border);
  }

  .button.secondary:hover {
    background-color: var(--panel-bg);
  }

  .button.primary {
    color: #fff;
    background-color: var(--accent);
  }

  .button.primary:hover:not(:disabled) {
    background-color: var(--panel-title);
  }

  .button:disabled {
    opacity: 0.6;
    cursor: default;
  }

  .button-icon {
    width: 0.875rem;
    height: 0.875rem;
  }

  .undo {
    margin-left: auto;
    padding: 0.25rem 0.5rem;
    color: var(--foot-text);
    font-size: 0.8125rem;
    font-weight: 600;
    background: none;
    border: none;
    border-radius: 0.25rem;
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }

  .undo:hover:not(:disabled) {
    background-color: rgba(255, 255, 255, 0.6);
  }

  .undo:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }

  .undo:disabled {
    opacity: 0.6;
    cursor: default;
  }

  .foot-error {
    flex-basis: 100%;
    color: #b91c1c;
    font-size: 0.8125rem;
  }
`;
