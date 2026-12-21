import { createContext } from 'react';
import type { Result } from '../../../shared/types';

/** Sends a group cancel. App's value marks the playlist first (C6 4.4); outside App the call goes out unmarked. */
export const GroupCancelContext = createContext<(groupId: string) => Promise<Result<null>>>((groupId) => window.fetchly.group(groupId, 'cancel'));
