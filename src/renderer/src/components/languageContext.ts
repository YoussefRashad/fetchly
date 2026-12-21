import { createContext } from 'react';
import type { Lang } from '../../../shared/i18n';

// A memoized job still needs to translate when its job data has not changed.
export const LanguageContext = createContext<Lang>('en');
