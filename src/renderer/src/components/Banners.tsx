import type { Banner, BannerAction, BannerOpens } from '../banners';
import { bannerIcon } from '../frame';
import { S } from '../strings';
import { Icon } from './Icon';

interface Props {
  banners: Banner[];
  pending: BannerAction | null;
  settingsDisabled: boolean;
  message: string | null;
  onAction(action: BannerAction): void;
  /** The banner's "Open settings" button; App maps `opens` to the Settings section. */
  onOpenSettings(opens: BannerOpens): void;
  onCloseMessage(): void;
}

/**
 * The persistent banners, in the order given, then the transient message. Each banner's text is the first span of its
 * paragraph (the icon is an svg), and a banner has at most one button. Nothing is drawn when there is neither.
 */
export function Banners({ banners, pending, settingsDisabled, message, onAction, onOpenSettings, onCloseMessage }: Props) {
  if (banners.length === 0 && !message) return null;
  const actionLabels: Record<BannerAction, string> = {
    retryEngines: S.retry, confirmStraysGone: S.theyAreGone, reviewRecovery: S.reviewRecovery,
  };
  return (
    <div className="banners">
      {banners.map(({ id, text, action, tone, opens }) => (
        <p key={id} className={`banner persistent banner-${id} tone-${tone}`} role="alert">
          <Icon name={bannerIcon(tone)} size={18} className="banner-icon" />
          <span dir="auto">{text}</span>
          {action !== null && (
            <button type="button" disabled={pending !== null} onClick={() => onAction(action)}>
              {actionLabels[action]}
            </button>
          )}
          {opens !== null && (
            <button type="button" disabled={settingsDisabled} onClick={() => onOpenSettings(opens)}>
              {S.openSettings}
            </button>
          )}
        </p>
      ))}

      {message && (
        <p className="banner" role="status">
          <span dir="auto">{message}</span>
          <button type="button" className="icon-btn" onClick={onCloseMessage} aria-label={S.close}>
            <Icon name="close" />
          </button>
        </p>
      )}
    </div>
  );
}
