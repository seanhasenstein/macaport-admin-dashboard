import { useMutation, useQueryClient } from 'react-query';
import { Order, Store } from '../interfaces';
import { RefundChoices, RefundInput, RefundSplit } from '../utils/refund';

type Props = {
  order: Order | undefined;
  store: Store | undefined;
};

export function useMarkStripeRefunded({ order, store }: Props) {
  const queryClient = useQueryClient();
  return useMutation(
    async () => {
      if (!order || !store) throw new Error('No order selected.');
      const response = await fetch(
        `/api/orders/mark-stripe-refunded?sid=${store._id}&oid=${order.orderId}`,
        { method: 'POST' }
      );
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || 'Could not record the Stripe refund.');
      }
      return data;
    },
    { onSettled: () => queryClient.invalidateQueries('stores') }
  );
}

// Clears a "Mark refunded in Stripe" made by mistake.
export function useUndoStripeRefunded({ order, store }: Props) {
  const queryClient = useQueryClient();
  return useMutation(
    async () => {
      if (!order || !store) throw new Error('No order selected.');
      const response = await fetch(
        `/api/orders/unmark-stripe-refunded?sid=${store._id}&oid=${order.orderId}`,
        { method: 'POST' }
      );
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || 'Could not undo the Stripe refund mark.');
      }
      return data;
    },
    { onSettled: () => queryClient.invalidateQueries('stores') }
  );
}

// Deals with a refund email that did not go out: send it again, or record
// that the customer was told another way.
export function useRefundEmailAction({ order, store }: Props) {
  const queryClient = useQueryClient();
  return useMutation(
    async (input: { id: string; action: 'resend' | 'told' }) => {
      if (!order || !store) throw new Error('No order selected.');
      const response = await fetch(
        `/api/orders/refund-email?sid=${store._id}&oid=${order.orderId}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        }
      );
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || 'Could not update the refund email.');
      }
      return data as { status: 'sent' | 'told'; redirectedTo?: string | null };
    },
    { onSettled: () => queryClient.invalidateQueries('stores') }
  );
}

export function useRefundMutation({ order, store }: Props) {
  const queryClient = useQueryClient();

  return useMutation(
    async (
      input:
        | (RefundInput &
            RefundChoices & {
              emailCustomer: boolean;
              // Why, for the order's record: a common reason, the admin's
              // own words, or both. Never sent to the customer.
              reason: string;
              note: string;
              // A few words for the customer, shown in their email.
              customerNote: string;
              cancelItems: boolean;
              // Also cancel lines an earlier refund paid back and left
              // queued. Only "Cancel order" asks for that.
              cancelEarlier: boolean;
            })
        // Takes off the order the items an earlier refund paid back in full
        // and left queued. No money moves.
        | { mode: 'cancel'; reason: string; note: string }
    ) => {
      if (!order || !store) throw new Error('No order selected.');
      const response = await fetch(
        `/api/orders/refund?sid=${store._id}&oid=${order.orderId}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        }
      );
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        // A failure with no message of its own came from the server
        // breaking or timing out, which can happen after the refund was
        // saved. Sending it again would then refund twice.
        throw new Error(
          data.error ||
            (response.status >= 500
              ? 'Something went wrong, and the refund may already be recorded. Close this and check the order before trying again.'
              : 'Failed to record the refund.')
        );
      }
      return data as {
        // Null when items were only canceled and no money moved.
        split: RefundSplit | null;
        emailed: boolean;
        // The admin chose not to email the customer.
        emailSkipped: boolean;
        redirectedTo: string | null;
        // Credit whose restore to the member failed part way, so it may or
        // may not have gone back. Zero when all is well.
        creditNotConfirmed: number;
        restocked: number;
        // Asked to go back into inventory, but the product no longer exists.
        notRestocked: number;
        // Order lines set to Canceled along with the refund.
        canceled: number;
        // The whole order became Canceled as a result.
        orderCanceled: boolean;
      };
    },
    {
      onSettled: () => {
        queryClient.invalidateQueries('stores');
        queryClient.invalidateQueries('benefit');
        queryClient.invalidateQueries('inventory-products');
      },
    }
  );
}
