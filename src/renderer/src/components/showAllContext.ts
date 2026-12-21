import { createContext } from 'react';

/** Sets the filter to "all". null outside App: the button is then not rendered. */
export const ShowAllContext = createContext<(() => void) | null>(null);
