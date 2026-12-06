import React from 'react';
import styled from 'styled-components';
import {
  ArrowUturnLeftIcon,
  PrinterIcon,
  XCircleIcon,
  CreditCardIcon,
  CheckCircleIcon,
  ReceiptRefundIcon,
} from '@heroicons/react/24/outline';

import Menu from '../common/Menu';

import { Order, Store } from '../../interfaces';
import { useOrderMutation } from '../../hooks/useOrderMutations';
import { formatToMoney } from '../../utils';
import { refundLeft, refundedStillQueued } from '../../utils/refund';

type Props = {
  stripeId: string;
  order: Order;
  setPrintOption: React.Dispatch<
    React.SetStateAction<
      'unfulfilled' | 'personalization' | 'filtered' | 'single' | undefined
    >
  >;
  // Canceling an order is a refund of everything that has not shipped, so
  // it opens the refund modal set up for that.
  openCancelOrder: () => void;
  store: Store;
  openTriggerStoreShipmentModal: () => void;
  openRefundModal: () => void;
};

export default function OrderSidebarMenu({
  stripeId,
  order,
  setPrintOption,
  openCancelOrder,
  openTriggerStoreShipmentModal,
  openRefundModal,
  store,
}: Props) {
  const { unmarkReceiptPrinted } = useOrderMutation({ store });
  const canUnmarkPrinted =
    order.orderStatus === 'Unfulfilled' && order.meta.receiptPrinted;
  const [isOpen, setIsOpen] = React.useState(false);

  // What a refund could still give back. With nothing left the item stays
  // in the menu, switched off, so it is clear why rather than just missing.
  const left = refundLeft(order);
  const nothingLeft = left.card === 0 && left.benefit === 0;
  const refundSubtitle = nothingLeft
    ? 'Nothing left to refund on this order'
    : left.card === 0
    ? order.benefit?.type === 'credit'
      ? `Card fully refunded. ${formatToMoney(
          left.benefit,
          true
        )} of credit can still be restored`
      : "Card fully refunded. The member's benefit can still be restored"
    : 'Recorded here. You make the card refund in Stripe';
  // Cancel is about the items, not the money: an order can be paid back in
  // full and still be queued to be made and shipped.
  const canCancelItems = order.items.some(
    item =>
      item.status?.current !== 'Shipped' && item.status?.current !== 'Canceled'
  );
  const alreadyRefunded =
    canCancelItems &&
    order.items.every(
      item =>
        item.status?.current === 'Shipped' ||
        item.status?.current === 'Canceled' ||
        refundedStillQueued(order).some(q => q.id === item.id)
    );
  const cancelSubtitle = !canCancelItems
    ? 'Everything has shipped or is already canceled'
    : alreadyRefunded
    ? 'Already refunded. Takes what has not shipped off the order'
    : 'Refund and cancel everything not yet shipped';

  const toggleSidebar = () => setIsOpen(!isOpen);
  const closeSidebar = () => setIsOpen(false);
  const handlePrintClick = (
    e: React.MouseEvent<HTMLButtonElement, MouseEvent>
  ) => {
    e.stopPropagation();
    setPrintOption('single');
    setIsOpen(false);
  };
  const handleCancelClick = (
    e: React.MouseEvent<HTMLButtonElement, MouseEvent>
  ) => {
    e.stopPropagation();
    openCancelOrder();
    setIsOpen(false);
  };

  return (
    <Menu {...{ isOpen, closeSidebar, toggleSidebar }}>
      <OrderSidebarMenuStyles>
        <div className="menu-items">
          <button
            type="button"
            className="menu-button"
            onClick={e => {
              e.stopPropagation();
              openTriggerStoreShipmentModal();
              setIsOpen(false);
            }}
          >
            <CheckCircleIcon className="icon" strokeWidth={2} />
            <span>
              Trigger a shipment
              <span className="subtitle">
                Set all fulfilled order items to shipped
              </span>
            </span>
          </button>
          <button
            type="button"
            onClick={handlePrintClick}
            className="menu-button"
          >
            <PrinterIcon className="icon" strokeWidth={2} /> Print order
          </button>
          {canUnmarkPrinted && (
            <button
              type="button"
              className="menu-button"
              onClick={e => {
                e.stopPropagation();
                unmarkReceiptPrinted.mutate({ orderId: order.orderId });
                setIsOpen(false);
              }}
            >
              <ArrowUturnLeftIcon className="icon" strokeWidth={2} />
              <span>
                Unmark as printed
                <span className="subtitle">Move back to unfulfilled</span>
              </span>
            </button>
          )}
          <a
            href={`https://dashboard.stripe.com/payments/${stripeId}`}
            target="_blank"
            rel="noreferrer"
            className="menu-link"
          >
            <CreditCardIcon className="icon" strokeWidth={2} />
            View in Stripe dashboard
          </a>
          {/* A canceled order can still have money on the card: kept
              shipping, or a line canceled from its own menu. */}
          {(order.orderStatus !== 'Canceled' || !nothingLeft) && (
            <button
              type="button"
              className="menu-button"
              disabled={nothingLeft}
              onClick={e => {
                e.stopPropagation();
                openRefundModal();
                setIsOpen(false);
              }}
            >
              <ReceiptRefundIcon className="icon" strokeWidth={2} />
              <span>
                Record a refund
                <span className="subtitle">{refundSubtitle}</span>
              </span>
            </button>
          )}
          {order.orderStatus !== 'Canceled' && (
            <button
              type="button"
              onClick={handleCancelClick}
              className="menu-button"
              disabled={!canCancelItems}
            >
              <XCircleIcon className="icon" strokeWidth={2} />
              <span>
                Cancel order
                <span className="subtitle">{cancelSubtitle}</span>
              </span>
            </button>
          )}
        </div>
      </OrderSidebarMenuStyles>
    </Menu>
  );
}

const OrderSidebarMenuStyles = styled.div`
  display: flex;
  flex-direction: column;
  justify-content: center;
  .menu-button,
  .menu-link {
    padding: 0.875rem 0;
    width: 100%;
    display: flex;
    align-items: center;
    background-color: transparent;
    border-width: 0 0 1px 0;
    border-style: solid;
    border-color: #e4e4e7;
    cursor: pointer;
    color: #1f2937;
    font-size: 0.875rem;
    font-weight: 400;
    line-height: 100%;
    text-align: left;
    transition: color 100ms ease-in-out;
    .subtitle {
      margin: 0.1875rem 0 0;
      display: block;
      font-size: 0.6875rem;
      color: #6b7280;
    }
    &:last-child {
      border-bottom: none;
    }
    &:hover:not(:disabled) {
      color: #000;
      .icon {
        color: #71717a;
      }
    }
    &:disabled {
      cursor: default;
      color: #9ca3af;
      .subtitle {
        color: #9ca3af;
      }
    }
    .icon {
      margin-right: 0.5rem;
      height: 0.9375rem;
      width: 0.9375rem;
      color: #9ca3af;
      transition: color 100ms ease-in-out;
    }
  }
`;
