import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Heart, X, ExternalLink } from 'lucide-react';
import { STORAGE_KEYS } from '@/lib/storage-keys';

const BETA_DISMISSED_KEY = STORAGE_KEYS.BETA_WARNING_DISMISSED;
const SPONSOR_URL = 'https://github.com/sponsors/kimlimjustin';

/**
 * The warning no longer opens on first launch, to keep it free of popups. It
 * opens once after the user asks for it again in Settings.
 */
export const isBetaWarningDismissed = (): boolean => {
  return localStorage.getItem(BETA_DISMISSED_KEY) !== 'false';
};

export const resetBetaWarning = () => {
  localStorage.setItem(BETA_DISMISSED_KEY, 'false');
};

const BetaWarningDialog = () => {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    if (!isBetaWarningDismissed()) {
      const timer = setTimeout(() => setIsOpen(true), 400);
      return () => clearTimeout(timer);
    }
  }, []);

  if (!isOpen) return null;

  const handleDismiss = () => {
    localStorage.setItem(BETA_DISMISSED_KEY, 'true');
    setIsOpen(false);
  };

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm duration-200 animate-in fade-in">
      <div className="relative mx-4 w-full max-w-md overflow-hidden rounded-xl border border-xp-border bg-xp-popover shadow-2xl">
        {/* Close button */}
        <button
          onClick={handleDismiss}
          className="absolute right-3 top-3 rounded-md p-1 text-xp-muted transition-colors hover:bg-xp-surface-light hover:text-xp-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus"
          aria-label={t('common.close')}
        >
          <X size={16} />
        </button>

        {/* Warning header */}
        <div className="px-6 pb-4 pt-6">
          <div className="mb-4 flex items-center gap-3">
            <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-xp-orange/15">
              <AlertTriangle className="h-5 w-5 text-xp-orange" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-xp-text">{t('dialogs.beta.title')}</h2>
              <p className="text-xs text-xp-muted">{t('dialogs.beta.subtitle')}</p>
            </div>
          </div>

          <div className="space-y-3 text-sm leading-relaxed text-xp-text-secondary">
            <p>{t('dialogs.beta.intro')}</p>
            <ul className="ml-1 space-y-1.5">
              <li className="flex items-start gap-2">
                <span className="mt-0.5 text-xp-orange">•</span>
                {t('dialogs.beta.bullet1')}
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-0.5 text-xp-orange">•</span>
                {t('dialogs.beta.bullet2')}
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-0.5 text-xp-orange">•</span>
                <span>{t('dialogs.beta.bullet3')}</span>
              </li>
            </ul>
            <p className="text-xs">
              {t('dialogs.beta.bugReport')}{' '}
              <a
                href="https://github.com/kimlimjustin/xplorer/issues"
                target="_blank"
                rel="noopener noreferrer"
                className="rounded text-xp-text underline hover:text-xp-text-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus"
              >
                {t('dialogs.beta.githubIssues')}
              </a>
              .
            </p>
          </div>
        </div>

        {/* Sponsor section */}
        <div className="mx-6 mb-4 rounded-lg border border-xp-border bg-xp-surface p-3">
          <div className="mb-1.5 flex items-center gap-2">
            <Heart className="h-4 w-4 text-xp-text-secondary" />
            <span className="text-sm font-medium text-xp-text">
              {t('dialogs.beta.supportTitle')}
            </span>
          </div>
          <p className="mb-2.5 text-xs text-xp-muted">{t('dialogs.beta.supportDesc')}</p>
          <a
            href={SPONSOR_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-md bg-xp-fill px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-xp-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus"
          >
            <Heart size={12} />
            {t('dialogs.beta.becomeSponsor')}
            <ExternalLink size={10} />
          </a>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-xp-border bg-xp-surface px-6 py-3">
          <span className="text-xs text-xp-muted">{t('dialogs.beta.showAgainHint')}</span>
          <button
            onClick={handleDismiss}
            className="rounded-md bg-xp-fill px-4 py-1.5 text-sm font-medium text-white transition-colors hover:bg-xp-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus"
          >
            {t('dialogs.beta.iUnderstand')}
          </button>
        </div>
      </div>
    </div>
  );
};

export default BetaWarningDialog;
