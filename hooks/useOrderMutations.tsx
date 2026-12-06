import { useMutation, useQueryClient } from 'react-query';

import { Store } from '../interfaces';

type Props = {
  store?: Store;
};

export function useOrderMutation({ store }: Props) {
  const queryClient = useQueryClient();

  const markReceiptsPrinted = useMutation(
    async ({ orderIds }: { orderIds: string[] }) => {
      const response = await fetch(
        `/api/orders/update/mark-receipts-printed?storeId=${store?._id}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ orderIds }),
        }
      );

      if (!response.ok) {
        throw new Error('Failed to mark orders as printed');
      }

      const data: { store: Store } = await response.json();
      return data.store;
    },
    {
      onMutate: async ({ orderIds }: { orderIds: string[] }) => {
        if (store) {
          await queryClient.cancelQueries(['stores', 'store', store._id]);
          const targetIds = new Set(orderIds);
          const updatedOrders = store.orders.map(currOrder => {
            if (
              targetIds.has(currOrder.orderId) &&
              currOrder.orderStatus === 'Unfulfilled'
            ) {
              return {
                ...currOrder,
                meta: {
                  ...currOrder.meta,
                  receiptPrinted: true,
                },
              };
            }
            return currOrder;
          });

          const updatedStore: Store = { ...store, orders: updatedOrders };
          queryClient.setQueryData(
            ['stores', 'store', store._id],
            updatedStore
          );
        }
      },
      onSettled: () => {
        queryClient.invalidateQueries('stores');
      },
    }
  );

  const unmarkReceiptPrinted = useMutation(
    async ({ orderId }: { orderId: string }) => {
      const response = await fetch(
        `/api/orders/update/unmark-receipt-printed?storeId=${store?._id}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ orderId }),
        }
      );

      if (!response.ok) {
        throw new Error('Failed to unmark order as printed');
      }

      const data: { store: Store } = await response.json();
      return data.store;
    },
    {
      onMutate: async ({ orderId }: { orderId: string }) => {
        if (store) {
          await queryClient.cancelQueries(['stores', 'store', store._id]);
          const updatedOrders = store.orders.map(currOrder => {
            if (currOrder.orderId === orderId) {
              return {
                ...currOrder,
                meta: {
                  ...currOrder.meta,
                  receiptPrinted: false,
                },
              };
            }
            return currOrder;
          });

          const updatedStore: Store = { ...store, orders: updatedOrders };
          queryClient.setQueryData(
            ['stores', 'store', store._id],
            updatedStore
          );
        }
      },
      onSettled: () => {
        queryClient.invalidateQueries('stores');
      },
    }
  );

  return {
    markReceiptsPrinted,
    unmarkReceiptPrinted,
  };
}
