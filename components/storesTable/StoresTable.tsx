import React from 'react';
import Link from 'next/link';
import styled from 'styled-components';
import { format } from 'date-fns';
import classNames from 'classnames';

import Notification from '../Notification';
import StoreStatus from './StoreStatus';
import Table from '../common/Table';

import { getStoreStatus } from '../../utils';

import { StoresTableStore } from '../../interfaces';

function TdLink({
  children,
  storeId,
}: {
  children: React.ReactNode;
  storeId: string;
}) {
  return (
    <Link href={`/stores/${storeId}`}>
      <a className="td-store-link">{children}</a>
    </Link>
  );
}

type Props = {
  stores: StoresTableStore[];
  tableLabel?: string;
  // Something to go beside the label, such as a way to undo a filter.
  labelAction?: React.ReactNode;
};

export default function StoresTable({
  stores,
  tableLabel,
  labelAction,
}: Props) {
  return (
    <StoresTableStyles>
      {tableLabel ? (
        <div className="table-heading">
          <h2 className="table-label">{tableLabel}</h2>
          {labelAction}
        </div>
      ) : null}
      <Table customClass="custom-table-class">
        <table>
          <thead>
            <tr>
              {stores.length < 1 ? (
                <th>Store Results</th>
              ) : (
                <>
                  <th>Store details</th>
                  {/* <th className="text-center">Products</th> */}
                  {/* <th className="text-center">Orders</th> */}
                  <th className="text-center">
                    <span title="Unfulfilled">UNFL</span>
                  </th>
                  <th className="text-center">
                    <span title="Printed">PRNT</span>
                  </th>
                  <th className="text-center">
                    <span title="Fulfilled">FULL</span>
                  </th>
                  <th className="text-center">
                    <span title="Partially shipped">P. SHIP</span>
                  </th>
                  <th className="text-center">
                    <span title="Shipped">SHIP</span>
                  </th>
                  <th className="text-center">
                    <span title="Canceled">CANC</span>
                  </th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {stores.length < 1 && (
              <tr>
                <td>0 stores match your filter settings</td>
              </tr>
            )}
            {stores.map(s => {
              const hasUnfulfilled =
                s.ordersStatusTotals.unfulfilled > 0 ? 'hasUnfulfilled' : '';
              const hasPrinted =
                s.ordersStatusTotals.printed > 0 ? 'hasPrinted' : '';
              const hasFulfilled =
                s.ordersStatusTotals.fulfilled > 0 ? 'hasFulfilled' : '';
              const hasPartiallyShipped =
                s.ordersStatusTotals.partiallyShipped > 0
                  ? 'hasPartiallyShipped'
                  : '';
              const allShipped =
                s.ordersStatusTotals.shipped + s.ordersStatusTotals.canceled ===
                s.ordersStatusTotals.total
                  ? 'allShipped'
                  : '';

              const storeStatus = getStoreStatus(s.openDate, s.closeDate);
              const isPermanentlyOpen = storeStatus === 'open' && !s.closeDate;

              return (
                <tr key={s._id}>
                  <td>
                    <TdLink storeId={s._id}>
                      <div className="store-details">
                        <div className="store-status">
                          <StoreStatus
                            openDate={s.openDate}
                            closeDate={s.closeDate}
                            customClass="custom-store-status"
                          />
                        </div>
                        <div>
                          <div className="store-name">{s.name}</div>
                          <div className="store-dates">
                            <div>
                              {isPermanentlyOpen ? (
                                'Permanently open'
                              ) : (
                                <>
                                  {format(
                                    new Date(s.openDate),
                                    'M/d/yy h:mmaa'
                                  )}{' '}
                                  -{' '}
                                  {s.closeDate
                                    ? format(
                                        new Date(s.closeDate),
                                        'M/d/yy h:mmaa'
                                      )
                                    : 'Perm. open'}
                                </>
                              )}
                            </div>
                          </div>
                          <div className="total-products-and-orders">
                            <div className="total-products">
                              Products: {s.products}
                            </div>
                            <div className="divider">|</div>
                            <div className="total-orders">
                              Orders: {s.ordersCount}
                            </div>
                          </div>
                          {s.refundsToFinish > 0 && (
                            <div
                              className="refunds-to-finish"
                              title="A card still to refund in Stripe, a refund email that did not go out, or a refunded item still queued to be made"
                            >
                              {s.refundsToFinish === 1
                                ? '1 refund to finish'
                                : `${s.refundsToFinish} refunds to finish`}
                            </div>
                          )}
                        </div>
                      </div>
                    </TdLink>
                  </td>
                  {/* <td className="text-center">{s.products}</td> */}
                  {/* <td className="text-center">{s.ordersCount}</td> */}
                  <td className={classNames('notify-td', hasUnfulfilled)}>
                    <TdLink storeId={s._id}>
                      <span>{s.ordersStatusTotals.unfulfilled}</span>
                    </TdLink>
                  </td>
                  <td className={classNames('notify-td', hasPrinted)}>
                    <TdLink storeId={s._id}>
                      <span>{s.ordersStatusTotals.printed}</span>
                    </TdLink>
                  </td>
                  <td className={classNames('notify-td', hasFulfilled)}>
                    <TdLink storeId={s._id}>
                      <span>{s.ordersStatusTotals.fulfilled}</span>
                    </TdLink>
                  </td>
                  <td className={classNames('notify-td', hasPartiallyShipped)}>
                    <TdLink storeId={s._id}>
                      <span>{s.ordersStatusTotals.partiallyShipped}</span>
                    </TdLink>
                  </td>
                  <td className={classNames('notify-td', allShipped)}>
                    <TdLink storeId={s._id}>
                      <span>{s.ordersStatusTotals.shipped}</span>
                    </TdLink>
                  </td>
                  <td className={classNames('notify-td')}>
                    <TdLink storeId={s._id}>
                      <span>{s.ordersStatusTotals.canceled}</span>
                    </TdLink>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Table>
      <Notification
        query="deleteStore"
        heading="Store deleted successfully"
        callbackUrl="/"
      />
    </StoresTableStyles>
  );
}

const StoresTableStyles = styled.div`
  .custom-table-class {
    /* width: fit-content; */

    /* table {
      max-width: 800px;
      width: 100%;
    } */

    th {
      cursor: default;

      &:first-of-type {
        padding-left: 3.25rem;
      }

      &:last-of-type {
        padding-right: 1.5rem;
      }
    }

    td {
      padding: 0;

      &:first-of-type {
        .td-store-link {
          padding-left: 1.5rem;
          padding-right: 1.5rem;
        }
      }

      &:last-of-type {
        .td-store-link {
          padding-left: 1rem;
          padding-right: 1.5rem;
        }
      }
    }
  }

  /* The whole row goes to the store, so the whole row answers the
     pointer. The cells already colored for their orders keep their color. */
  tbody
    tr:hover
    td:not(.hasUnfulfilled):not(.hasPrinted):not(.hasFulfilled):not(
      .hasPartiallyShipped
    ):not(.allShipped):not(.warning) {
    background-color: #f6f7f9;
  }

  .table-heading {
    margin: 0 0 1.75rem;
    display: flex;
    align-items: center;
    gap: 0.5rem 1rem;
    flex-wrap: wrap;
  }

  .table-label {
    margin: 0;
    font-size: 1.25rem;
    font-weight: 600;
    color: #111827;
  }

  .td-store-link {
    display: block;
    padding-top: 0.875rem;
    padding-bottom: 0.875rem;
    &:hover {
      text-decoration: none;
    }
  }

  .store-details {
    display: flex;
    align-items: center;
  }

  .store-status {
    margin: 0 1rem 0 0;
    .custom-store-status {
      height: 0.9375rem;
      width: 0.9375rem;
      .dot {
        height: 0.5rem;
        width: 0.5rem;
      }
    }
  }

  .store-name {
    margin: 0 0 0.3125rem;
    display: block;
    font-size: 0.875rem;
    font-weight: 600;
    color: #000;
  }

  .store-dates,
  .total-products,
  .total-orders {
    display: flex;
    flex-direction: column;
    gap: 0.25rem 0;
    font-size: 0.8125rem;
    color: #525252;
  }

  .store-dates,
  .total-products-and-orders {
    margin: 0.25rem 0 0;
  }

  .total-products-and-orders {
    display: flex;
    align-items: center;
    gap: 0 0.75rem;

    .divider {
      font-size: 0.5rem;
      color: #a3a3a3;
    }
  }

  .refunds-to-finish {
    margin: 0.375rem 0 0;
    padding: 0.0625rem 0.375rem;
    display: inline-block;
    color: #92400e;
    font-size: 0.6875rem;
    font-weight: 600;
    line-height: 1.5;
    background-color: #fffbeb;
    border: 1px solid #fde68a;
    border-radius: 0.25rem;
  }

  .notify-td {
    span {
      width: 100%;
      display: block;
      text-align: center;
    }
  }

  .hasUnfulfilled,
  .hasPrinted,
  .hasFulfilled,
  .hasPartiallyShipped,
  .allShipped,
  .warning {
    border: 1px solid rgba(0, 0, 0, 0.1);
  }

  .hasUnfulfilled,
  .warning {
    background-color: #fee2e2;
    color: #5f1616;
  }

  .hasPrinted {
    background-color: #ffedd5;
    color: #5a210d;
  }

  .hasFulfilled {
    background-color: #fef9c3;
    color: #4f2c0d;
  }

  .hasPartiallyShipped {
    background-color: #fae8ff;
    color: #86198f;
  }

  .allShipped {
    background-color: #d1fae5;
    color: #032a1f;
  }
`;
