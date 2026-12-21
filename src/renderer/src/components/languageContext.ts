import { createContext } from 'react';
import type { Lang } from '../../../shared/i18n';

// A memoized job still needs to translate when its job data has not changed.
// A clock boundary can change the waiting label without a new job snapshot.
export const WaitingUntilContext = createContext<string | null>(null);
export const LanguageContext = createContext<Lang>('en');
