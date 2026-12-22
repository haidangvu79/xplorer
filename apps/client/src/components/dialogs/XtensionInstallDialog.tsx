import React, { useState } from 'react';
import { Package, Shield, X, Download, Loader2 } from 'lucide-react';

interface XtensionInstallDialogProps {
  isOpen: boolean;
  onClose: () => void;
  manifest: {
    id: string;
    name: string;
    display_name?: string;
    description?: string;
    version: string;
    author: string;
    permissions?: string[];
  } | null;
  onInstall: () => Promise<void>;
}

const PERMISSION_LABELS: Record<string, string> = {
  'file:read': 'Read files on your system',
  'file:write': 'Write and modify files',
  'ui:panels': 'Add panels to the interface',
  'ui:notifications': 'Show notifications',
  'native:invoke': 'Execute native code',
  'network:fetch': 'Make network requests',
};

const XtensionInstallDialog = ({
  isOpen,
  onClose,
  manifest,
  onInstall,
}: XtensionInstallDialogProps) => {
  const [installing, setInstalling] = useState(false);

  if (!isOpen || !manifest) return null;

  const displayName = manifest.display_name || manifest.name;
  const permissions = manifest.permissions || [];

  const handleInstall = async () => {
    setInstalling(true);
    try {
      await onInstall();
    } finally {
      setInstalling(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />

      {/* Dialog */}
      <div className="relative w-[420px] max-w-[90vw] overflow-hidden rounded-lg border border-xp-border bg-xp-popover shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-xp-border px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-xp-border bg-xp-surface-light">
              <Package className="h-5 w-5 text-xp-text-secondary" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-xp-text">Install Extension</h2>
              <p className="text-xs text-xp-text-muted">.xtension package</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded p-1.5 text-xp-text-muted transition-colors hover:bg-xp-surface-light hover:text-xp-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Content */}
        <div className="space-y-4 px-5 py-4">
          {/* Extension info */}
          <div className="space-y-1">
            <h3 className="text-base font-medium text-xp-text">{displayName}</h3>
            <p className="text-xs text-xp-text-muted">
              v{manifest.version} by {manifest.author}
            </p>
            {manifest.description && (
              <p className="mt-2 text-sm text-xp-text-secondary">{manifest.description}</p>
            )}
          </div>

          {/* Permissions */}
          {permissions.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-xp-text-muted">
                <Shield className="h-3.5 w-3.5" />
                Requested Permissions
              </div>
              <div className="space-y-1.5 rounded-md border border-xp-border bg-xp-surface p-3">
                {permissions.map((perm) => (
                  <div key={perm} className="flex items-center gap-2 text-xs">
                    <div className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-xp-yellow" />
                    <span className="text-xp-text">{PERMISSION_LABELS[perm] || perm}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-xp-border bg-xp-surface px-5 py-3">
          <button
            onClick={onClose}
            disabled={installing}
            className="rounded-md border border-xp-border bg-xp-bg px-4 py-2 text-sm text-xp-text transition-colors hover:bg-xp-surface-light focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            onClick={handleInstall}
            disabled={installing}
            className="flex items-center gap-2 rounded-md bg-xp-fill px-4 py-2 text-sm text-white transition-colors hover:bg-xp-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus disabled:opacity-50"
          >
            {installing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Installing...
              </>
            ) : (
              <>
                <Download className="h-4 w-4" />
                Install Extension
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

export default XtensionInstallDialog;
