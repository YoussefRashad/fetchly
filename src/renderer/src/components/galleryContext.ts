import { createContext } from 'react';

/** App publishes a fresh copy after each session thumbnail change, or null in Pulse. */
export const GalleryContext = createContext<Map<string, string> | null>(null);
