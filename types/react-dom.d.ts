// The project does not install @types/react-dom. This declares the one
// thing the dashboard uses from it; installing @types/react-dom@17 would
// replace this file.
declare module 'react-dom' {
  import type { ReactNode, ReactPortal } from 'react';

  export function createPortal(
    children: ReactNode,
    container: Element,
    key?: string | null
  ): ReactPortal;
}
