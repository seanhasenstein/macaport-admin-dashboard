import styled from 'styled-components';
import LoadingSpinner from '../LoadingSpinner';

// The overlay, card, form fields and buttons shared by the member benefit
// and refund modals. Matches the store's other confirm modals.
export const ModalStyles = styled.div`
  display: flex;
  justify-content: center;
  align-items: center;
  position: fixed;
  inset: 0;
  background-color: rgba(0, 0, 0, 0.6);
  z-index: 9999;

  .modal {
    position: relative;
    margin: -4rem 0 0;
    padding: 2rem 2.25rem 1.5rem;
    max-width: 36rem;
    /* With the upward nudge above, a modal at its full height sits 2rem
       below the top of the window instead of flush against it. */
    max-height: calc(100vh - 8rem);
    overflow-y: auto;
    width: 100%;
    text-align: left;
    background-color: #fff;
    border-radius: 0.5rem;
    box-shadow: 0 25px 50px -12px rgb(0 0 0 / 0.25);
  }

  .modal.narrow {
    max-width: 30rem;
  }

  .close-button {
    position: absolute;
    top: 1rem;
    right: 1rem;
    padding: 0.25rem;
    display: inline-flex;
    color: #6b7280;
    background-color: transparent;
    border: none;
    border-radius: 0.25rem;
    cursor: pointer;
    transition: color 100ms linear, background-color 100ms linear;
  }

  .close-button:hover:not(:disabled) {
    color: #111827;
    background-color: #f3f4f6;
  }

  .close-button:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .close-button svg {
    height: 1.25rem;
    width: 1.25rem;
  }

  .close-button:focus {
    outline: 2px solid transparent;
    outline-offset: 2px;
  }

  .close-button:focus-visible {
    box-shadow: 0 0 0 2px #1c44b9;
  }

  .modal.wide {
    max-width: 44rem;
  }

  h3 {
    margin: 0 0 0.625rem;
    font-size: 1.125rem;
    font-weight: 600;
    color: #111827;
  }

  h4 {
    margin: 1.25rem 0 0.5rem;
    font-size: 0.8125rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: #6b7280;
  }

  p {
    margin: 0 0 1rem;
    font-size: 0.9375rem;
    color: #4b5563;
    line-height: 1.5;
  }

  strong {
    font-weight: 600;
    color: #111827;
  }

  .field {
    margin: 0 0 1rem;
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
  }

  .field label,
  .field .group-label {
    font-size: 0.8125rem;
    font-weight: 500;
    color: #374151;
  }

  .field .hint {
    margin: 0;
    font-size: 0.75rem;
    color: #6b7280;
  }

  .field .hint.error-hint,
  .error-hint {
    color: #b91c1c;
  }

  .field .hint.warn-hint {
    color: #92400e;
  }

  .form-section {
    margin: 0;
    padding: 1.25rem 0;
    border-top: 1px solid #e5e7eb;
  }

  .form-section:first-of-type {
    padding-top: 0.5rem;
    border-top: none;
  }

  .section-head {
    margin: 0 0 1rem;
  }

  .section-head h4 {
    margin: 0;
    font-size: 0.875rem;
    font-weight: 600;
    text-transform: none;
    letter-spacing: 0;
    color: #111827;
  }

  .section-head p {
    margin: 0.25rem 0 0;
    font-size: 0.8125rem;
    color: #6b7280;
  }

  /* Fields that appear because of the choice just above them. No box: a
     box reads as a separate thing, and these belong to that choice. */
  .field-row.follow-up {
    margin: 0.875rem 0 0;
  }

  .field-row.follow-up .field {
    margin: 0;
  }

  .form-footer {
    margin: 0.5rem -2.25rem -1.5rem;
    padding: 1rem 2.25rem;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 1rem;
    background-color: #f9fafb;
    border-top: 1px solid #e5e7eb;
    border-radius: 0 0 0.5rem 0.5rem;
  }

  .form-footer .buttons {
    margin: 0;
    flex-shrink: 0;
  }

  /* Stays at the bottom of the modal while a long form scrolls behind it,
     so what confirming will do and the button to do it are always in
     view. */
  .form-footer.sticky {
    position: sticky;
    bottom: -1.5rem;
    z-index: 2;
    padding-top: 0.75rem;
    padding-bottom: 0.875rem;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.5rem 1rem;
    box-shadow: 0 -4px 12px -6px rgb(0 0 0 / 0.12);
  }

  /* What confirming does gets the full width, above the buttons. */
  .footer-summary {
    grid-column: 1 / -1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.0625rem;
  }

  @media (max-width: 640px) {
    .form-footer.sticky {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  .footer-label {
    font-size: 0.6875rem;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: #6b7280;
  }

  /* Each thing confirming does, as a labelled value in a row: what it
     touches above, what happens to it below. */
  .footer-facts {
    margin: 0.5rem 0 0;
    display: flex;
    flex-wrap: wrap;
    gap: 0.375rem 0;
  }

  .footer-facts .fact {
    padding: 0 1rem;
    border-left: 1px solid #e5e7eb;
  }

  .footer-facts .fact:first-child {
    padding-left: 0;
    border-left: none;
  }

  .footer-facts dt {
    font-size: 0.6875rem;
    line-height: 1.4;
    color: #6b7280;
    white-space: nowrap;
  }

  .footer-facts dd {
    margin: 0;
    font-size: 0.875rem;
    font-weight: 600;
    line-height: 1.35;
    color: #111827;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }

  /* The card refund is the one thing left to do by hand, so it is the one
     value with a fill: the same amber as "Stripe refund due". */
  .footer-facts .fact.due dd {
    margin: 0.0625rem 0 0;
    padding: 0 0.375rem;
    display: inline-block;
    color: #78350f;
    background-color: #fde9a8;
    border-radius: 0.25rem;
  }

  .footer-facts .fact.none dd {
    color: #6b7280;
    font-weight: 500;
  }

  .footer-facts .fact.done dd {
    color: #166534;
  }

  /* A label with an amount in it stays on one line; the note beside the
     buttons is what wraps. */
  .form-footer .buttons button {
    white-space: nowrap;
  }

  .footer-note {
    margin: 0;
    font-size: 0.75rem;
    color: #6b7280;
  }

  .form-fields {
    margin: 0;
    padding: 0;
    min-width: 0;
    border: none;
  }

  .form-fields:disabled {
    opacity: 0.7;
  }

  .label-row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 1rem;
  }

  .counter {
    font-size: 0.75rem;
    color: #6b7280;
  }

  .counter.over {
    color: #b91c1c;
  }

  .adorned {
    position: relative;
    display: flex;
    align-items: center;
  }

  .adorned .adornment {
    position: absolute;
    font-size: 0.875rem;
    color: #6b7280;
    pointer-events: none;
  }

  .adorned.prefix .adornment {
    left: 0.75rem;
  }

  .adorned.prefix input {
    padding-left: 1.5rem;
  }

  .adorned.suffix .adornment {
    right: 0.75rem;
  }

  .adorned.suffix input {
    padding-right: 5rem;
  }

  .warn-hint {
    color: #92400e;
  }

  .list-toolbar {
    margin: 0 0 0.5rem;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 1rem;
  }

  .list-actions {
    display: inline-flex;
    gap: 0.75rem;
  }

  .field-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 1rem;
  }

  input[type='text'],
  input[type='number'],
  input[type='search'],
  input[type='url'],
  select,
  textarea {
    width: 100%;
    padding: 0.5rem 0.75rem;
    font-size: 0.875rem;
    color: #111827;
    background-color: #fff;
    border: 1px solid #d1d5db;
    border-radius: 0.375rem;
    box-shadow: none;
    font-family: inherit;
  }

  textarea {
    resize: vertical;
    line-height: 1.4;
  }

  input:focus,
  select:focus,
  textarea:focus {
    outline: 2px solid transparent;
    outline-offset: 2px;
    border-color: #1c44b9;
    box-shadow: rgb(255, 255, 255) 0px 0px 0px 0px, #1c44b9 0px 0px 0px 1px,
      rgba(0, 0, 0, 0.05) 0px 1px 2px 0px;
  }

  .radio-row,
  .checkbox-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem 1.25rem;
    font-size: 0.875rem;
    color: #111827;
  }

  .radio-row label,
  .checkbox-row label,
  .check-list label {
    display: inline-flex;
    align-items: center;
    gap: 0.4375rem;
    font-size: 0.875rem;
    font-weight: 400;
    color: #111827;
    cursor: pointer;
  }

  /* Option cards form one segmented control: the options share borders,
     only the outer corners are rounded, and the selected option's border
     is drawn over its neighbours'. */
  .option-cards {
    display: flex;
    flex-direction: row;
    align-items: stretch;
  }

  .option-cards.cols-1 {
    flex-direction: column;
  }

  .option-card {
    position: relative;
    flex: 1 1 0;
    min-width: 0;
    /* The global label rule adds a bottom margin; none here, so stacked
       options touch. */
    margin: 0;
    display: flex;
    align-items: flex-start;
    gap: 0.625rem;
    padding: 0.75rem 0.875rem;
    background-color: #fff;
    border: 1px solid #d1d5db;
    border-radius: 0;
    cursor: pointer;
    transition: border-color 120ms linear, background-color 120ms linear,
      box-shadow 120ms linear;
  }

  .option-card:hover {
    border-color: #9ca3af;
    background-color: #f9fafb;
    z-index: 1;
  }

  .option-card.selected {
    border-color: #1c44b9;
    background-color: #eef2ff;
    box-shadow: 0 0 0 1px #1c44b9;
    z-index: 2;
  }

  .option-card.disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .option-card input[type='radio'] {
    margin: 0.1875rem 0 0;
    flex-shrink: 0;
    accent-color: #1c44b9;
  }

  /* One ring, only for keyboard focus; the native radio's own ring is
     hidden since the card is the control. */
  .option-card input[type='radio']:focus,
  .option-card input[type='radio']:focus-visible {
    outline: none;
    box-shadow: none;
  }

  .option-card:has(input[type='radio']:focus-visible) {
    outline: 2px solid #1c44b9;
    outline-offset: 2px;
    z-index: 3;
  }

  /* Stacked groups: shared horizontal borders, rounded top and bottom. */
  .option-cards.cols-1 .option-card + .option-card {
    margin-top: -1px;
  }

  .option-cards.cols-1 .option-card:first-child {
    border-radius: 0.375rem 0.375rem 0 0;
  }

  .option-cards.cols-1 .option-card:last-child {
    border-radius: 0 0 0.375rem 0.375rem;
  }

  .option-cards.cols-1 .option-body {
    flex-direction: row;
    align-items: baseline;
    gap: 0.625rem;
  }

  .option-cards.cols-1 .option-label {
    min-width: 7.5rem;
    flex-shrink: 0;
  }

  /* Side-by-side groups: shared vertical borders, rounded left and right. */
  @media (min-width: 641px) {
    .option-cards.cols-2 .option-card + .option-card,
    .option-cards.cols-3 .option-card + .option-card {
      margin-left: -1px;
    }

    .option-cards.cols-2 .option-card:first-child,
    .option-cards.cols-3 .option-card:first-child {
      border-radius: 0.375rem 0 0 0.375rem;
    }

    .option-cards.cols-2 .option-card:last-child,
    .option-cards.cols-3 .option-card:last-child {
      border-radius: 0 0.375rem 0.375rem 0;
    }
  }

  .option-body {
    display: flex;
    flex-direction: column;
    gap: 0.125rem;
    min-width: 0;
  }

  .option-label {
    font-size: 0.875rem;
    font-weight: 600;
    color: #111827;
  }

  .option-card.selected .option-label {
    color: #1c44b9;
  }

  .option-description {
    font-size: 0.75rem;
    line-height: 1.4;
    color: #6b7280;
  }

  .logo-field {
    display: flex;
    align-items: center;
    gap: 1rem;
  }

  .logo-preview {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 6rem;
    height: 4rem;
    padding: 0.375rem;
    background-color: #f9fafb;
    border: 1px solid #e5e7eb;
    border-radius: 0.375rem;
    overflow: hidden;
    flex-shrink: 0;
  }

  .logo-preview img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
  }

  .logo-preview.empty {
    font-size: 0.75rem;
    color: #9ca3af;
  }

  .logo-path {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.6875rem;
    color: #4b5563;
    word-break: break-all;
    overflow: hidden;
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
  }

  .logo-actions {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }

  .link-button {
    padding: 0;
    font-size: 0.8125rem;
    font-weight: 500;
    color: #4b5563;
    background-color: transparent;
    border: none;
    cursor: pointer;
  }

  .link-button:hover {
    color: #111827;
    text-decoration: underline;
  }

  .link-button.danger:hover {
    color: #991b1b;
  }

  .small-button {
    padding: 0.375rem 0.75rem;
    font-size: 0.8125rem;
    font-weight: 500;
    color: #1f2937;
    background-color: #fff;
    border: 1px solid #d1d5db;
    border-radius: 0.25rem;
    cursor: pointer;
  }

  .small-button:hover:not(:disabled) {
    background-color: #e5e7eb;
    border-color: #9ca3af;
  }

  .small-button:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .error-hint {
    color: #b91c1c;
  }

  @media (max-width: 640px) {
    .option-cards {
      flex-direction: column;
    }

    .option-cards .option-card + .option-card {
      margin-top: -1px;
    }

    .option-cards .option-card:first-child {
      border-radius: 0.375rem 0.375rem 0 0;
    }

    .option-cards .option-card:last-child {
      border-radius: 0 0 0.375rem 0.375rem;
    }
  }

  .check-list {
    display: flex;
    flex-direction: column;
    max-height: 14rem;
    overflow-y: auto;
    border-radius: 0.375rem;
  }

  .check-list .hint {
    padding: 0.625rem 0.875rem;
  }

  .check-row {
    position: relative;
    margin: 0;
    display: flex;
    align-items: center;
    gap: 0.625rem;
    padding: 0.625rem 0.875rem;
    font-size: 0.875rem;
    font-weight: 400;
    color: #111827;
    background-color: #fff;
    border: 1px solid #d1d5db;
    cursor: pointer;
    transition: border-color 120ms linear, background-color 120ms linear;
  }

  .check-row + .check-row {
    margin-top: -1px;
  }

  .check-row:first-child {
    border-radius: 0.375rem 0.375rem 0 0;
  }

  .check-row:last-child {
    border-radius: 0 0 0.375rem 0.375rem;
  }

  .check-row:hover {
    border-color: #9ca3af;
    background-color: #f9fafb;
    z-index: 1;
  }

  /* Rings are inset: the list scrolls, and a scrolling box clips anything
     drawn outside its rows. */
  .check-row.selected {
    border-color: #1c44b9;
    background-color: #eef2ff;
    box-shadow: inset 0 0 0 1px #1c44b9;
    z-index: 2;
  }

  /* Two selected rows in a row: the lower one drops its inner top line, so
     the shared edge is the same two pixels as every other edge instead of
     three. */
  .check-row.selected + .check-row.selected {
    box-shadow: inset 1px 0 0 #1c44b9, inset -1px 0 0 #1c44b9,
      inset 0 -1px 0 #1c44b9;
  }

  .check-row input[type='checkbox'] {
    margin: 0;
    flex-shrink: 0;
    accent-color: #1c44b9;
  }

  .check-row input[type='checkbox']:focus,
  .check-row input[type='checkbox']:focus-visible {
    outline: none;
    box-shadow: none;
  }

  .check-row:has(input[type='checkbox']:focus-visible) {
    border-color: #1c44b9;
    box-shadow: inset 0 0 0 2px #1c44b9;
    z-index: 3;
  }

  .check-thumb {
    width: 2.5rem;
    height: 2.5rem;
    padding: 0.25rem;
    flex-shrink: 0;
    object-fit: contain;
    border-radius: 0.25rem;
    background-color: #fff;
    border: 1px solid #e5e7eb;
  }

  .check-thumb.empty {
    display: inline-block;
  }

  .check-price {
    margin-left: auto;
    flex-shrink: 0;
    font-size: 0.8125rem;
    color: #374151;
    white-space: nowrap;
  }

  .check-text {
    display: flex;
    flex-direction: column;
    gap: 0.0625rem;
    min-width: 0;
  }

  .check-sub {
    font-size: 0.6875rem;
    color: #6b7280;
  }

  .summary-box {
    margin: 0.75rem 0 0;
    padding: 0.875rem 1rem;
    background-color: #f9fafb;
    border: 1px solid #e5e7eb;
    border-radius: 0.375rem;
    font-size: 0.8125rem;
    color: #111827;
  }

  .summary-box .row {
    display: flex;
    justify-content: space-between;
    gap: 1rem;
    padding: 0.25rem 0;
  }

  .summary-box .muted {
    color: #6b7280;
  }

  .sentence {
    margin: 1rem 0 0;
    padding: 0.875rem 1rem;
    font-size: 0.9375rem;
    line-height: 1.5;
    color: #065f46;
    background-color: #ecfdf5;
    border: 1px solid #a7f3d0;
    border-radius: 0.375rem;
  }

  /* The customer email, shown like a message: who it goes to, its subject,
     and the email itself behind a toggle. */
  .email-card {
    background-color: #fff;
    border: 1px solid #d1d5db;
    border-radius: 0.375rem;
    overflow: hidden;
  }

  .email-head {
    margin: 0;
    padding: 0.75rem 1rem;
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 0.375rem 1rem;
    font-size: 0.8125rem;
    line-height: 1.4;
  }

  .email-head dt {
    color: #6b7280;
  }

  .email-head dd {
    margin: 0;
    color: #111827;
    overflow-wrap: anywhere;
  }

  .email-head dd.subject {
    font-weight: 500;
  }

  /* The customer's email, always on show: its top by default, cut off with
     a fade so it is plainly the start of something longer, and all of it
     once opened. */
  .email-peek {
    position: relative;
    overflow: hidden;
    border-top: 1px solid #e5e7eb;
    cursor: pointer;
  }

  .email-peek.open {
    cursor: default;
  }

  .email-peek:not(.open)::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 5rem;
    background: linear-gradient(
      to bottom,
      rgb(240 240 240 / 0),
      rgb(240 240 240 / 0.95)
    );
    pointer-events: none;
  }

  .email-peek-label {
    margin: 0;
    padding: 0.5rem 1rem;
    font-size: 0.6875rem;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: #6b7280;
    background-color: #f9fafb;
    border-bottom: 1px solid #e5e7eb;
  }

  .email-toggle {
    width: 100%;
    padding: 0.625rem 1rem;
    display: flex;
    justify-content: center;
    align-items: center;
    gap: 0.375rem;
    font-size: 0.8125rem;
    font-weight: 600;
    line-height: 1.2;
    color: #1c44b9;
    background-color: #fff;
    border: none;
    border-top: 1px solid #e5e7eb;
    cursor: pointer;
    transition: background-color 100ms linear;
  }

  .email-toggle:hover {
    background-color: #f5f8ff;
  }

  .email-toggle:focus {
    outline: 2px solid transparent;
    outline-offset: 2px;
  }

  .email-toggle:focus-visible {
    box-shadow: inset 0 0 0 2px #1c44b9;
  }

  .email-toggle svg {
    width: 1rem;
    height: 1rem;
    flex-shrink: 0;
    color: currentColor;
    transition: transform 150ms ease;
  }

  .email-toggle[aria-expanded='true'] svg {
    transform: rotate(180deg);
  }

  /* The email as the customer gets it. Sized to its content and inert, so
     the modal is the only thing that scrolls and its links go nowhere. */
  .email-card iframe {
    display: block;
    /* The height set on it is the email's own height, so the border must sit
       outside that or the frame grows a scrollbar of its own. */
    box-sizing: content-box;
    width: 100%;
    border: none;
    pointer-events: none;
  }

  .summary-box .row .value {
    min-width: 0;
    text-align: right;
    overflow-wrap: anywhere;
  }

  .sentence.muted {
    color: #92400e;
    background-color: #fffbeb;
    border-color: #fde68a;
  }

  .issues-list {
    margin: 0.75rem 0 0;
    display: flex;
    flex-direction: column;
    border: 1px solid #e5e7eb;
    border-radius: 0.375rem;
    max-height: 14rem;
    overflow-y: auto;
    background-color: #fff;
  }

  .issue-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 0.75rem;
    padding: 0.5rem 0.75rem;
    font-size: 0.8125rem;
    border-bottom: 1px solid #f3f4f6;
  }

  .issue-row:last-child {
    border-bottom: none;
  }

  .issue-text {
    color: #111827;
    word-break: break-all;
    min-width: 0;
  }

  .issue-badge {
    flex-shrink: 0;
    padding: 0.125rem 0.5rem;
    font-size: 0.6875rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    border-radius: 9999px;
    line-height: 1.4;
    color: #92400e;
    background-color: #fffbeb;
  }

  .issue-badge.invalid {
    color: #991b1b;
    background-color: #fef2f2;
  }

  .parse-summary {
    margin: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 0.875rem;
    font-size: 0.8125rem;
    color: #4b5563;
  }

  .parse-summary .good {
    color: #065f46;
    font-weight: 500;
  }

  .parse-summary .bad {
    color: #991b1b;
  }

  .error-message {
    margin: 1rem 0 0;
    padding: 0.625rem 0.875rem;
    font-size: 0.8125rem;
    color: #b91c1c;
    background-color: #fef2f2;
    border: 1px solid #fecaca;
    border-radius: 0.375rem;
  }

  .buttons {
    margin: 1.5rem 0 0;
    display: flex;
    justify-content: flex-end;
    align-items: center;
    gap: 1rem;
  }

  .primary-button,
  .secondary-button,
  .danger-button {
    font-size: 0.875rem;
    font-weight: 500;
    cursor: pointer;
  }

  .primary-button {
    padding: 0.625rem 1.25rem;
    min-width: 10rem;
    color: #fff;
    background-color: #111827;
    border: none;
    border-radius: 0.25rem;
    transition: background-color 150ms linear;
  }

  .primary-button:hover:not(:disabled) {
    background-color: #000;
  }

  .danger-button {
    padding: 0.625rem 1.25rem;
    min-width: 10rem;
    color: #b91c1c;
    background-color: #fee2e2;
    border: 1px solid #fdcfcf;
    border-radius: 0.25rem;
  }

  .danger-button:hover:not(:disabled) {
    color: #a81919;
    border-color: #fcbcbc;
  }

  .secondary-button {
    color: #4b5563;
    background-color: transparent;
    border: none;
  }

  .secondary-button:hover:not(:disabled) {
    color: #1f2937;
    text-decoration: underline;
  }

  .primary-button:disabled,
  .secondary-button:disabled,
  .danger-button:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .primary-button:focus,
  .secondary-button:focus,
  .danger-button:focus {
    outline: 2px solid transparent;
    outline-offset: 2px;
  }

  .primary-button:focus-visible,
  .secondary-button:focus-visible,
  .danger-button:focus-visible {
    text-decoration: underline;
  }

  .modal-sub {
    margin: -0.375rem 0 0.5rem;
    font-size: 0.8125rem;
    color: #6b7280;
  }

  .modal-sub .status-pill {
    margin-left: 0.5rem;
    vertical-align: 0.0625rem;
  }

  /* Small capitals in the colours the order sidebar uses for each status. */
  .status-pill,
  .item-status {
    padding: 0.0625rem 0.4375rem;
    display: inline-block;
    font-size: 0.625rem;
    font-weight: 600;
    line-height: 1.5;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    white-space: nowrap;
    color: #3f3f46;
    background-color: #f4f4f5;
    border: 1px solid #d4d4d8;
    border-radius: 0.25rem;
  }

  .status-pill.unfulfilled,
  .item-status.unfulfilled {
    color: #630303;
    background-color: #fff1f1;
    border-color: #fecbcb;
  }

  .status-pill.fulfilled,
  .status-pill.printed,
  .item-status.fulfilled,
  .item-status.backordered {
    color: #5e4c02;
    background-color: #fffbeb;
    border-color: #fce277;
  }

  .status-pill.shipped,
  .status-pill.partiallyshipped,
  .status-pill.completed,
  .item-status.shipped {
    color: #0c3727;
    background-color: #e5f9f2;
    border-color: #95e8ca;
  }

  .item-status {
    margin-left: 0.5rem;
  }

  /* The order at a glance: who and when on the left, the money on the
     right, so the refund below can be read against what was charged. */
  .order-summary {
    margin: 0.25rem 0 1rem;
    display: grid;
    /* The money takes the room its longest label needs, up to under half,
       so a label like "Already refunded to card" stays on one line. The
       list of who and when gets the rest. */
    grid-template-columns: minmax(0, 1fr) fit-content(46%);
    font-size: 0.8125rem;
    line-height: 1.4;
    background-color: #f9fafb;
    border: 1px solid #e5e7eb;
    border-radius: 0.375rem;
  }

  .order-summary dl {
    margin: 0;
    padding: 0.75rem 1rem;
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
  }

  .order-summary dl > div {
    display: flex;
    justify-content: space-between;
    gap: 1rem;
  }

  .order-summary dt {
    flex-shrink: 0;
    color: #6b7280;
  }

  .order-summary dd {
    margin: 0;
    min-width: 0;
    text-align: right;
    color: #111827;
    overflow-wrap: anywhere;
  }

  .order-summary dd .sub {
    display: block;
    font-size: 0.75rem;
    color: #6b7280;
  }

  /* Who and when reads as a list: labels in one column, values starting at
     the same edge beside them. Only the money is right-aligned. */
  .order-summary .facts > div {
    justify-content: flex-start;
    gap: 0.75rem;
  }

  .order-summary .facts dt {
    width: 4.5rem;
  }

  .order-summary .facts dd {
    text-align: left;
  }

  .order-summary .totals {
    border-left: 1px solid #e5e7eb;
    font-variant-numeric: tabular-nums;
  }

  /* A long benefit name wraps instead of pushing its amount out. */
  .order-summary .totals dt {
    flex-shrink: 1;
    min-width: 0;
  }

  .order-summary .totals dd {
    flex-shrink: 0;
    white-space: nowrap;
  }

  .order-summary .totals .total {
    margin-top: 0.125rem;
    padding-top: 0.4375rem;
    border-top: 1px solid #e5e7eb;
  }

  .order-summary .totals .total dt,
  .order-summary .totals .total dd {
    font-weight: 600;
    color: #111827;
  }

  .order-summary .totals .refunded dt,
  .order-summary .totals .refunded dd {
    color: #92400e;
  }

  @media (max-width: 640px) {
    .order-summary {
      grid-template-columns: minmax(0, 1fr);
    }

    .order-summary .totals {
      border-left: none;
      border-top: 1px solid #e5e7eb;
    }
  }

  /* The reason takes what its longest option needs; the details get the
     rest of the row. */
  .field-row.reason-row {
    grid-template-columns: minmax(0, 15rem) minmax(0, 1fr);
  }

  @media (max-width: 640px) {
    .field-row.reason-row {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  .field label .optional,
  .email-note-head label .optional,
  .section-head h4 .optional {
    font-weight: 400;
    color: #6b7280;
  }

  /* Who reads a field: said next to its title, in words and in colour, so
     a note meant for the office is never typed where the customer reads
     it. */
  .audience {
    margin-left: 0.5rem;
    padding: 0.0625rem 0.4375rem 0.0625rem 0.3125rem;
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    font-size: 0.6875rem;
    font-weight: 600;
    line-height: 1.5;
    white-space: nowrap;
    vertical-align: 0.0625rem;
    border-radius: 0.25rem;
  }

  .audience svg {
    width: 0.75rem;
    height: 0.75rem;
    flex-shrink: 0;
  }

  /* The internal fields, boxed like the email card but in plain grey: the
     same weight as a section, without the colour that says a customer
     reads it. */
  .reason-card {
    margin: 0;
    padding: 0.875rem 1rem 1rem;
    background-color: #f9fafb;
    border: 1px solid #d1d5db;
    border-radius: 0.375rem;
  }

  .reason-card .field {
    margin: 0;
  }

  .audience.internal {
    color: #4b5563;
    background-color: #f3f4f6;
    border: 1px solid #e5e7eb;
  }

  .audience.customer {
    color: #1e3a8a;
    background-color: #eff6ff;
    border: 1px solid #bfdbfe;
  }

  /* One line until there is more to say. */
  textarea.grows {
    /* The same height as the select beside it while it is one line. */
    min-height: 0;
    padding-top: 0.40625rem;
    padding-bottom: 0.40625rem;
    resize: none;
    overflow: hidden;
  }

  /* The admin's own words to the customer, as a part of the email: under
     its subject, above the preview they show up in. */
  .email-note {
    padding: 0.875rem 1rem 1rem;
    background-color: #f8faff;
    border-top: 1px solid #e5e7eb;
  }

  .email-note-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.375rem 0.75rem;
  }

  .email-note-head label {
    margin: 0;
    font-size: 0.875rem;
    font-weight: 600;
    color: #111827;
  }

  .email-note-head .audience {
    margin-left: 0;
  }

  .email-note-about {
    margin: 0.25rem 0 0.625rem;
    font-size: 0.8125rem;
    line-height: 1.5;
    color: #4b5563;
  }

  .email-note-count {
    margin: 0.375rem 0 0;
    font-size: 0.75rem;
    color: #6b7280;
    font-variant-numeric: tabular-nums;
  }

  /* What the cancel box applies to, an item a row: which one, how many,
     and what its status turns into. */
  .cancel-list {
    margin: 0.625rem 0 0;
    padding: 0;
    list-style: none;
    border: 1px solid #e5e7eb;
    border-radius: 0.375rem;
    overflow: hidden;
  }

  .cancel-list li {
    padding: 0.5rem 0.75rem;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    align-items: center;
    gap: 0.25rem 1rem;
    font-size: 0.8125rem;
    line-height: 1.4;
    background-color: #fff;
  }

  .cancel-list li + li {
    border-top: 1px solid #e5e7eb;
  }

  .cancel-list .item-name {
    display: block;
    font-weight: 500;
    color: #111827;
  }

  .cancel-list .sub {
    display: block;
    font-size: 0.75rem;
    color: #6b7280;
  }

  .cancel-list .cancel-qty {
    color: #374151;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }

  .cancel-list .cancel-change {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
  }

  .cancel-list .cancel-change svg {
    width: 0.875rem;
    height: 0.875rem;
    color: #9ca3af;
  }

  .cancel-list .item-status {
    margin-left: 0;
  }

  /* An item that is coming back but will still be made: said in the amber
     of a caution, where "Canceled" would have been. */
  .cancel-list .cancel-stays {
    font-size: 0.75rem;
    font-weight: 500;
    color: #92400e;
    white-space: nowrap;
  }

  /* A caution that belongs to the choice above it, inside the same row of
     the panel. */
  .inline-caution {
    margin: 0.625rem 0 0;
    padding: 0.5rem 0.75rem;
    display: flex;
    align-items: flex-start;
    gap: 0.5rem;
    font-size: 0.8125rem;
    line-height: 1.5;
    color: #92400e;
    background-color: #fffbeb;
    border: 1px solid #fde68a;
    border-radius: 0.375rem;
  }

  .inline-caution strong {
    color: #78350f;
  }

  .inline-caution svg {
    margin-top: 0.125rem;
    width: 1rem;
    height: 1rem;
    flex-shrink: 0;
    color: #d97706;
  }

  @media (max-width: 640px) {
    .cancel-list li {
      grid-template-columns: minmax(0, 1fr) auto;
    }

    .cancel-list .cancel-change {
      grid-column: 1 / -1;
    }
  }

  /* What a column of the table above does, for the one that changes
     something outside the order. */
  .table-hint {
    margin: 0.5rem 0 0;
    font-size: 0.75rem;
    line-height: 1.5;
    color: #6b7280;
  }

  .table-hint strong {
    font-weight: 600;
    color: #374151;
  }

  .table-toolbar {
    margin: 0 0 0.5rem;
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 1rem;
    font-size: 0.8125rem;
    color: #6b7280;
  }

  .table-toolbar .list-actions .link-button:disabled {
    color: #9ca3af;
    text-decoration: none;
    cursor: not-allowed;
  }

  .table-frame {
    border: 1px solid #d1d5db;
    border-radius: 0.375rem;
    overflow-x: auto;
  }

  .item-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.8125rem;
    line-height: 1.4;
  }

  .item-table th {
    padding: 0.5rem 0.75rem;
    text-align: left;
    vertical-align: middle;
    font-size: 0.6875rem;
    font-weight: 600;
    line-height: 1.3;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: #6b7280;
    background-color: #f9fafb;
    border-bottom: 1px solid #d1d5db;
  }

  .item-table td {
    padding: 0.625rem 0.75rem;
    color: #111827;
    border-bottom: 1px solid #e5e7eb;
    vertical-align: middle;
  }

  .item-table tbody tr:last-child td {
    border-bottom: none;
  }

  /* The number columns take only the room they need, so the item's name
     gets the rest. */
  .item-table td.num,
  .item-table th.num {
    width: 1%;
    text-align: center;
  }

  .item-table .item-name {
    font-weight: 500;
  }

  .item-table .sub {
    display: block;
    margin-top: 0.125rem;
    font-size: 0.75rem;
    color: #6b7280;
  }

  .item-table td.money,
  .item-table th.money {
    text-align: right;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }

  /* A note about one item runs the width of the table under that item's
     row, as part of it: no line between the two. */
  .item-table tr.has-note td {
    padding-bottom: 0.5rem;
    border-bottom: none;
  }

  .item-table tr.item-note td {
    padding-top: 0;
  }

  .item-caution {
    padding: 0.4375rem 0.625rem;
    display: flex;
    align-items: flex-start;
    gap: 0.5rem;
    font-size: 0.75rem;
    line-height: 1.45;
    color: #92400e;
    background-color: #fffbeb;
    border: 1px solid #fde68a;
    border-radius: 0.3125rem;
  }

  .item-caution svg {
    margin-top: 0.0625rem;
    width: 0.9375rem;
    height: 0.9375rem;
    flex-shrink: 0;
    color: #d97706;
  }

  .item-table .quiet {
    color: #9ca3af;
  }

  /* Minus, the quantity, plus. The number can still be typed, for a large
     quantity. */
  .stepper {
    display: inline-flex;
    align-items: stretch;
    background-color: #fff;
    border: 1px solid #d1d5db;
    border-radius: 0.375rem;
    overflow: hidden;
  }

  .stepper:focus-within {
    border-color: #1c44b9;
    box-shadow: 0 0 0 1px #1c44b9;
  }

  .stepper button {
    padding: 0;
    width: 1.875rem;
    height: 1.875rem;
    display: inline-flex;
    justify-content: center;
    align-items: center;
    color: #374151;
    background-color: #f9fafb;
    border: none;
    cursor: pointer;
  }

  .stepper button:hover:not(:disabled) {
    color: #111827;
    background-color: #e5e7eb;
  }

  .stepper button:disabled {
    color: #d1d5db;
    cursor: not-allowed;
  }

  .stepper button:focus {
    outline: 2px solid transparent;
    outline-offset: 2px;
  }

  .stepper button:focus-visible {
    box-shadow: inset 0 0 0 2px #1c44b9;
  }

  .stepper button svg {
    width: 0.875rem;
    height: 0.875rem;
  }

  .stepper input[type='text'] {
    padding: 0;
    width: 2.5rem;
    text-align: center;
    font-size: 0.8125rem;
    font-variant-numeric: tabular-nums;
    border: none;
    border-left: 1px solid #e5e7eb;
    border-right: 1px solid #e5e7eb;
    border-radius: 0;
    box-shadow: none;
  }

  .stepper input[type='text']:focus {
    border-color: #e5e7eb;
    box-shadow: none;
  }

  /* The answer of the refund section, as one panel: the amounts on top,
     then the choice, the working and any notice as rows of the same box.
     The amounts show as dashes before there is anything to work out, so
     the section does not jump once there is. */
  .refund-panel {
    background-color: #fff;
    border: 1px solid #d1d5db;
    border-radius: 0.375rem;
    overflow: hidden;
  }

  .refund-panel > * + * {
    border-top: 1px solid #e5e7eb;
  }

  .refund-panel .amounts {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
  }

  .refund-panel .amount {
    padding: 0.875rem 1rem;
    display: flex;
    flex-direction: column;
    gap: 0.125rem;
  }

  .refund-panel .amount + .amount {
    border-left: 1px solid #e5e7eb;
  }

  .amount-label {
    font-size: 0.75rem;
    font-weight: 500;
    color: #6b7280;
  }

  .amount-value {
    font-size: 1.375rem;
    font-weight: 600;
    line-height: 1.3;
    font-variant-numeric: tabular-nums;
    color: #111827;
  }

  .amount.empty .amount-value {
    color: #9ca3af;
  }

  /* Money that is going back reads as the answer: tinted. Green, the
     dashboard's colour for something done, is for what happens the moment
     the refund is recorded. */
  .refund-panel .amount.has-value {
    background-color: #f0fdf4;
  }

  .amount.has-value .amount-label,
  .amount.has-value .amount-sub {
    color: #15803d;
  }

  .amount.has-value .amount-value {
    color: #166534;
  }

  /* Card money is not back with the customer when the refund is recorded:
     someone still has to refund it in Stripe. So it wears the amber the
     order shows for "Stripe refund due", and turns green there once that
     is done. */
  .refund-panel .amount.has-value.due {
    background-color: #fffbeb;
  }

  .amount.has-value.due .amount-label,
  .amount.has-value.due .amount-sub {
    color: #92400e;
  }

  .amount.has-value.due .amount-value {
    color: #78350f;
  }

  .amount-sub {
    font-size: 0.75rem;
    color: #6b7280;
  }

  .panel-row {
    padding: 0.75rem 1rem 1rem;
  }

  .panel-row .field {
    margin: 0;
  }

  .panel-rows {
    padding: 0.625rem 1rem;
    font-size: 0.8125rem;
    color: #111827;
    background-color: #f9fafb;
  }

  .panel-rows .row {
    display: flex;
    justify-content: space-between;
    gap: 1rem;
    padding: 0.1875rem 0;
  }

  .panel-rows .muted {
    color: #6b7280;
  }

  .panel-rows .row span:last-child {
    flex-shrink: 0;
    font-variant-numeric: tabular-nums;
  }

  /* The lines above add up to this one. */
  .panel-rows .row.sum {
    margin-top: 0.5rem;
    padding-top: 0.5625rem;
    font-weight: 600;
    border-top: 1px solid #d1d5db;
  }

  /* The card's own tally, set a little apart from the sum above it. */
  .panel-rows .row.gap {
    margin-top: 0.625rem;
  }

  .panel-note {
    margin: 0;
    padding: 0.6875rem 1rem;
    display: flex;
    align-items: flex-start;
    gap: 0.625rem;
    font-size: 0.8125rem;
    line-height: 1.5;
    color: #6b7280;
    background-color: #f9fafb;
  }

  .panel-note.error {
    color: #b91c1c;
    background-color: #fef2f2;
  }

  .panel-note.warn {
    color: #92400e;
    background-color: #fffbeb;
  }

  .panel-note svg {
    margin-top: 0.0625rem;
    width: 1.125rem;
    height: 1.125rem;
    flex-shrink: 0;
    color: #d97706;
  }

  .panel-note strong {
    color: #78350f;
  }

  @media (max-width: 640px) {
    .refund-panel .amount + .amount {
      border-left: none;
      border-top: 1px solid #e5e7eb;
    }
  }

  .callout {
    margin: 1rem 0 0;
    padding: 0.75rem 0.875rem;
    display: flex;
    align-items: flex-start;
    gap: 0.625rem;
    font-size: 0.8125rem;
    line-height: 1.5;
    color: #92400e;
    background-color: #fffbeb;
    border: 1px solid #fde68a;
    border-radius: 0.375rem;
  }

  .callout svg {
    margin-top: 0.0625rem;
    width: 1.125rem;
    height: 1.125rem;
    flex-shrink: 0;
    color: #d97706;
  }

  .callout strong {
    color: #78350f;
  }

  .callout a {
    font-weight: 600;
    text-decoration: underline;
    white-space: nowrap;
  }

  /* What a recorded refund or cancel did: one row for each thing the form
     said confirming would do, in the same order and under the same names,
     with how it went. Amber is left for the admin to do by hand, red was
     meant to happen and did not, green happened, grey did not apply. */
  h3:focus {
    outline: none;
  }

  /* Each sentence heads the rows under it, so it sits close to them and
     well clear of what is above. */
  .result-summary {
    margin: 1.375rem 0 0.625rem;
    font-size: 0.9375rem;
    font-weight: 500;
    color: #111827;
  }

  .result-list {
    margin: 0 0 1.5rem;
    border: 1px solid #e5e7eb;
    border-radius: 0.5rem;
    overflow: hidden;
  }

  .result-row {
    padding: 0.75rem 1rem;
    display: grid;
    grid-template-columns: 8.5rem minmax(0, 1fr);
    gap: 0.25rem 1rem;
    border-top: 1px solid #e5e7eb;
  }

  .result-row:first-child {
    border-top: none;
  }

  .result-row dt {
    display: flex;
    align-items: flex-start;
    gap: 0.5rem;
    font-size: 0.8125rem;
    line-height: 1.25rem;
    color: #4b5563;
  }

  .result-row dt svg {
    margin-top: 0.0625rem;
    width: 1.125rem;
    height: 1.125rem;
    flex-shrink: 0;
    color: #9ca3af;
  }

  .result-row dd {
    margin: 0;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.125rem;
  }

  .result-value {
    font-size: 0.875rem;
    font-weight: 600;
    line-height: 1.25rem;
    color: #111827;
    font-variant-numeric: tabular-nums;
  }

  .result-detail {
    font-size: 0.8125rem;
    line-height: 1.45;
    color: #4b5563;
  }

  .result-note {
    font-size: 0.75rem;
    line-height: 1.45;
    color: #92400e;
  }

  .result-row.done dt svg {
    color: #059669;
  }

  .result-row.none .result-value {
    font-weight: 500;
    color: #6b7280;
  }

  .result-row.due {
    background-color: #fffbeb;
  }

  .result-row.due dt {
    color: #92400e;
  }

  .result-row.due dt svg {
    color: #d97706;
  }

  /* The same amber fill as the amount under "When you confirm" and as
     "Stripe refund due" on the order. */
  .result-row.due .result-value {
    margin: 0 0 0.125rem;
    padding: 0 0.375rem;
    color: #78350f;
    background-color: #fde9a8;
    border-radius: 0.25rem;
  }

  .result-row.due .result-detail {
    color: #92400e;
  }

  .result-row.failed {
    background-color: #fef2f2;
  }

  .result-row.failed dt,
  .result-row.failed .result-detail {
    color: #991b1b;
  }

  .result-row.failed dt svg {
    color: #dc2626;
  }

  .result-row.failed .result-value {
    color: #b91c1c;
  }

  @media (max-width: 640px) {
    .result-row {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  /* With nothing to say beside them, the buttons still sit on the right. */
  .form-footer .buttons:only-child {
    margin-left: auto;
  }

  /* What is done about a row sits in the row: for the card, the link to
     Stripe and the button that records the refund as made there. */
  .result-actions {
    margin-top: 0.5rem;
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .result-open,
  .result-mark {
    padding: 0.4375rem 0.625rem;
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    font-size: 0.8125rem;
    font-weight: 600;
    line-height: 1.2;
    white-space: nowrap;
    border: 1px solid transparent;
    border-radius: 0.375rem;
    cursor: pointer;
  }

  .result-open {
    color: #78350f;
    text-decoration: none;
    background-color: #fff;
    border-color: #f3d38a;
  }

  .result-open:hover {
    border-color: #d9a441;
  }

  .result-open svg {
    width: 0.875rem;
    height: 0.875rem;
  }

  .result-mark {
    color: #fff;
    background-color: #92400e;
  }

  .result-mark:hover:not(:disabled) {
    background-color: #78350f;
  }

  .result-mark:disabled,
  .result-undo:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .result-open:focus-visible,
  .result-mark:focus-visible,
  .result-undo:focus-visible {
    outline: 2px solid #92400e;
    outline-offset: 2px;
  }

  /* Takes back "Mark refunded in Stripe". */
  .result-undo {
    padding: 0;
    font-size: 0.8125rem;
    font-weight: 600;
    color: #374151;
    text-decoration: underline;
    text-underline-offset: 2px;
    background: none;
    border: none;
    cursor: pointer;
  }

  .result-undo:hover:not(:disabled) {
    color: #111827;
  }

  .result-error {
    margin-top: 0.25rem;
    font-size: 0.8125rem;
    line-height: 1.45;
    color: #b91c1c;
  }

  /* The order the result is about, in the form's own summary box: who and
     which order on the left, where its money stands now on the right. */
  .order-summary.result-order {
    margin: 0.5rem 0 0;
  }

  .result-order .totals dt .sub {
    display: block;
    font-size: 0.75rem;
  }
`;

export const ModalSpinner = styled(LoadingSpinner)`
  position: absolute;
  top: 1.25rem;
  right: 1.25rem;
`;
