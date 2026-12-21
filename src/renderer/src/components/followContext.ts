import { createContext } from 'react';

export type FollowAction = (id: string, opener: HTMLButtonElement, action: 'follow' | 'play') => void;
export const FollowContext = createContext<FollowAction | null>(null);
