import React from 'react';
import styled from 'styled-components';

type Props = {
  // What is shown.
  children: string;
  // What goes on the clipboard, when it differs from what is shown.
  value?: string;
};

// A figure that copies itself when clicked, for pasting into an invoice or
// an email.
export default function CopyValue({ children, value }: Props) {
  const [copied, setCopied] = React.useState(false);
  const timer = React.useRef<ReturnType<typeof setTimeout>>();
  React.useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value ?? children);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1200);
    } catch {
      // No clipboard access: the figure is still there to select by hand.
    }
  };

  return (
    <CopyValueStyles
      type="button"
      onClick={copy}
      title="Copy"
      className={copied ? 'copied' : ''}
    >
      {children}
      <span className="flag" role="status">
        {copied ? 'Copied' : ''}
      </span>
    </CopyValueStyles>
  );
}

const CopyValueStyles = styled.button`
  position: relative;
  margin: -0.125rem -0.25rem;
  padding: 0.125rem 0.25rem;
  font: inherit;
  color: inherit;
  font-variant-numeric: inherit;
  background: none;
  border: none;
  border-radius: 0.25rem;
  cursor: copy;

  &:hover {
    background-color: #e5e7eb;
  }

  &:focus-visible {
    outline: 2px solid #1c44b9;
    outline-offset: 1px;
  }

  .flag {
    position: absolute;
    right: 100%;
    top: 50%;
    transform: translateY(-50%);
    margin-right: 0.375rem;
    padding: 0.125rem 0.375rem;
    font-size: 0.6875rem;
    font-weight: 600;
    color: #fff;
    white-space: nowrap;
    background-color: #111827;
    border-radius: 0.25rem;
    pointer-events: none;

    &:empty {
      display: none;
    }
  }
`;
