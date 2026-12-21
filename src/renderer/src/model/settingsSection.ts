export const SETTINGS_SECTIONS = ['appearance', 'downloads', 'browser', 'tools'] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number] | 'folders' | 'speed' | 'schedule' | 'media';
