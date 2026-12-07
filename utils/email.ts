import nodemailer from 'nodemailer';
import { Db, ObjectId } from 'mongodb';

import { RefundEmailRecord } from '../interfaces';
import { SUPPORT_EMAIL } from './emailLayout';
import { refundEmail } from './refundEmail';

// Only production may email a real customer. Anywhere else, a recipient on
// EMAIL_ALLOWLIST (exact addresses or @domains, comma separated) is
// delivered to, so Macaport staff can test with their own inboxes, and
// everyone else is redirected to EMAIL_REDIRECT_TO with the intended
// recipient in the subject. With neither set, sending refuses rather than
// guessing. The dev database is a copy of production, so the data alone is
// never a safe signal.
export function isProduction() {
  return process.env.VERCEL_ENV === 'production';
}

export function isAllowlisted(
  to: string,
  allowlist = process.env.EMAIL_ALLOWLIST
) {
  const email = to.trim().toLowerCase();
  const domain = email.slice(email.lastIndexOf('@'));
  return (allowlist ?? '')
    .split(',')
    .map(entry => entry.trim().toLowerCase())
    .filter(Boolean)
    .some(entry =>
      entry.startsWith('@') ? entry === domain : entry === email
    );
}

export function resolveRecipient(to: string) {
  if (isProduction()) return { to, redirected: false };
  if (isAllowlisted(to)) return { to, redirected: false };
  const redirect = process.env.EMAIL_REDIRECT_TO;
  if (!redirect) {
    throw new Error(
      'Refusing to send email outside production: set EMAIL_REDIRECT_TO to a test inbox, or add the recipient to EMAIL_ALLOWLIST.'
    );
  }
  return { to: redirect, redirected: true };
}

// One outbound email, through the same SMTP transport the sign-in link
// uses. Server-only. Customer emails pass fromName "Macaport" and a
// replyTo, so they read as Macaport rather than the dashboard and a reply
// reaches someone; the address stays the configured one, which is what the
// mail domain is set up to send as.
export async function sendEmail({
  to,
  subject,
  text,
  html,
  fromName,
  replyTo,
}: {
  to: string;
  subject: string;
  text: string;
  html?: string;
  fromName?: string;
  replyTo?: string;
}) {
  const server = process.env.NEXTAUTH_EMAIL_SERVER;
  const configuredFrom = process.env.NEXTAUTH_EMAIL_FROM;
  if (!server || !configuredFrom) {
    throw new Error('Email is not configured (NEXTAUTH_EMAIL_SERVER/FROM).');
  }
  const from = fromName
    ? `${fromName} <${fromAddress(configuredFrom)}>`
    : configuredFrom;
  const recipient = resolveRecipient(to);
  const transport = nodemailer.createTransport(server);
  await transport.sendMail({
    to: recipient.to,
    from,
    replyTo,
    subject: recipient.redirected ? `[TEST → ${to}] ${subject}` : subject,
    text,
    html,
  });
  // Callers surface a redirect in the UI so a tester sees where the message
  // went instead of wondering why the customer never got it.
  return { deliveredTo: recipient.to, redirected: recipient.redirected };
}

// "Macaport Admin Dashboard <noreply@macaport.com>" -> "noreply@macaport.com"
export function fromAddress(from: string) {
  const match = from.match(/<([^>]+)>/);
  return (match ? match[1] : from).trim();
}

// Sends one refund note and writes the outcome onto its record on the
// order, so the dashboard can say later whether the customer was told.
// Never throws: a failed send is an outcome, and it is recorded as one.
// "sent" means the mail server accepted the message, not that it arrived.
export async function sendRefundEmail(
  db: Db,
  {
    storeId,
    orderId,
    storeName,
    firstName,
    placedAt,
    record,
    number,
    by,
  }: {
    storeId: string;
    orderId: string;
    storeName: string;
    // The customer's, for the greeting.
    firstName?: string;
    // When the order was placed.
    placedAt?: string;
    record: RefundEmailRecord;
    // Which refund this is on the order, from 1. Goes in the subject.
    number: number;
    // The admin whose click sent it.
    by: string;
  }
) {
  let status: 'sent' | 'failed' = 'failed';
  let deliveredTo: string | null = null;
  let redirected = false;
  try {
    const result = await sendEmail({
      to: record.to,
      ...refundEmail({
        orderId,
        storeName,
        firstName,
        placedAt,
        card: record.card,
        creditRestored: record.creditRestored,
        benefitType: record.benefitType,
        benefitLabel: record.benefitLabel,
        items: record.items,
        breakdown: record.breakdown,
        note: record.note,
        number,
      }),
      fromName: 'Macaport',
      replyTo: SUPPORT_EMAIL,
    });
    status = 'sent';
    deliveredTo = result.deliveredTo;
    redirected = result.redirected;
  } catch (error) {
    console.error(`Refund email for order ${orderId} failed`, error);
  }

  try {
    const prefix = 'orders.$[order].refund.emails.$[email]';
    await db.collection('stores').updateOne(
      { _id: new ObjectId(storeId) },
      {
        $set: {
          [`${prefix}.status`]: status,
          [`${prefix}.at`]: new Date().toISOString(),
          [`${prefix}.by`]: by,
          ...(deliveredTo && { [`${prefix}.deliveredTo`]: deliveredTo }),
        },
      },
      {
        // Only while it is still waiting on this send. If an admin marked
        // the customer as told in the meantime, that stands.
        arrayFilters: [
          { 'order.orderId': orderId },
          { 'email.id': record.id, 'email.status': 'pending' },
        ],
      }
    );
  } catch (error) {
    // The record stays "pending", which the dashboard shows as unconfirmed.
    console.error(
      `Refund email for order ${orderId} was ${status} but that could not be recorded`,
      error
    );
  }

  return {
    emailed: status === 'sent',
    redirectedTo: redirected ? deliveredTo : null,
  };
}
