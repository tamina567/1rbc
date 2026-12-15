import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  LogOut,
  Monitor,
  Moon,
  Sun,
  X,
} from 'lucide-react';
import {
  buildMagicLink,
  isValidAppsScriptUrl,
  isValidGoogleSheetUrl,
} from '../api';
import type { TextSize } from '../types';

interface SettingsModalProps {
  apiUrl: string;
  passcode: string;
  sheetUrl?: string;
  theme: 'light' | 'dark' | 'system';
  textSize: TextSize;
  onSetTheme: (theme: 'light' | 'dark' | 'system') => void;
  onSetTextSize: (size: TextSize) => void;
  onConnectLive: (apiUrl: string, passcode: string) => Promise<void>;
  onLockOut: () => void;
  onClose: () => void;
}

export function SettingsModal({
  apiUrl,
  passcode,
  sheetUrl,
  theme,
  textSize,
  onSetTheme,
  onSetTextSize,
  onConnectLive,
  onLockOut,
  onClose,
}: SettingsModalProps) {
  const [nextUrl, setNextUrl] = useState(apiUrl);
  const [nextCode, setNextCode] = useState(passcode);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');

  const magicLink = buildMagicLink(passcode);
  const safeSheetUrl = sheetUrl && isValidGoogleSheetUrl(sheetUrl) ? sheetUrl : '';
  const urlValid = isValidAppsScriptUrl(nextUrl);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleCopyMagic = async () => {
    try {
      await navigator.clipboard.writeText(magicLink);
      setCopyStatus('copied');
      window.setTimeout(() => setCopyStatus('idle'), 2200);
    } catch {
      setCopyStatus('failed');
    }
  };

  const handleConnect = async () => {
    if (!urlValid || !nextCode.trim()) return;
    setSaving(true);
    setError(null);
    try {
      await onConnectLive(nextUrl.trim(), nextCode.trim());
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connection failed.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 id="settings-modal-title" className="modal-title">
            Settings &amp; Connection
          </h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close settings">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          {/* Theme selector */}
          <div className="field">
            <span className="field-label">Appearance</span>
            <div className="nav-tabs" role="radiogroup" aria-label="Theme">
              {(
                [
                  { id: 'light', label: 'Light', icon: Sun },
                  { id: 'dark', label: 'Dark', icon: Moon },
                  { id: 'system', label: 'System', icon: Monitor },
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={theme === id}
                  className={`nav-tab ${theme === id ? 'active' : ''}`}
                  onClick={() => onSetTheme(id)}
                >
                  <Icon size={13} />
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Text size selector */}
          <div className="field">
            <span className="field-label">
              <span>Text Size</span>
              <span className="field-hint">Saved on this device</span>
            </span>
            <div className="nav-tabs" role="radiogroup" aria-label="Text size">
              {(
                [
                  { id: 'normal', label: 'Normal' },
                  { id: 'large', label: 'Large' },
                  { id: 'xl', label: 'XL' },
                ] as const
              ).map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={textSize === id}
                  className={`nav-tab ${textSize === id ? 'active' : ''}`}
                  onClick={() => onSetTextSize(id)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Share magic link */}
          {passcode && (
            <div className="field">
              <span className="field-label">
                <span>Share with Book Club</span>
                <span className="field-hint">Auto-unlocks on phone</span>
              </span>
              <button type="button" className="btn" onClick={() => void handleCopyMagic()}>
                {copyStatus === 'copied' ? <Check size={14} /> : <Copy size={14} />}
                {copyStatus === 'copied' ? 'Magic link copied!' : 'Copy magic group-chat link'}
              </button>
              {copyStatus === 'failed' && (
                <input
                  type="text"
                  readOnly
                  className="input mono"
                  value={magicLink}
                  onFocus={(e) => e.currentTarget.select()}
                  aria-label="Magic link to copy manually"
                />
              )}
            </div>
          )}

          {/* Google Sheet link (validated against docs.google.com/spreadsheets) */}
          {safeSheetUrl && (
            <div className="field">
              <span className="field-label">Google Sheet Database</span>
              <a
                className="btn"
                href={safeSheetUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={{ textDecoration: 'none' }}
              >
                <ExternalLink size={14} />
                Open Book Club Google Sheet
              </a>
            </div>
          )}

          {/* Live Connection settings */}
          <div
            style={{
              borderTop: '1px solid var(--border)',
              paddingTop: 14,
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <span className="section-title">Google Sheets Connection</span>
            <div className="field">
              <label className="field-label" htmlFor="settings-api-url">
                Apps Script Web App URL
              </label>
              <input
                id="settings-api-url"
                type="url"
                className="input mono"
                placeholder="https://script.google.com/macros/s/.../exec"
                value={nextUrl}
                onChange={(e) => setNextUrl(e.target.value)}
              />
              {nextUrl.trim() && !urlValid && (
                <span className="field-error">
                  Must be a valid https://script.google.com/macros/s/.../exec URL.
                </span>
              )}
            </div>
            <div className="field">
              <label className="field-label" htmlFor="settings-passcode">
                Club Passcode
              </label>
              <input
                id="settings-passcode"
                type="password"
                className="input"
                placeholder="Shared club passcode"
                value={nextCode}
                onChange={(e) => setNextCode(e.target.value)}
              />
            </div>
            {error && <div className="error-box">{error}</div>}
            <button
              type="button"
              className="btn btn-primary"
              disabled={saving || !urlValid || !nextCode.trim()}
              onClick={() => void handleConnect()}
            >
              {saving ? 'Testing connection…' : 'Save & Reconnect'}
            </button>
          </div>

          <div
            style={{
              borderTop: '1px solid var(--border)',
              paddingTop: 14,
              display: 'flex',
              justifyContent: 'flex-end',
            }}
          >
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => {
                onLockOut();
                onClose();
              }}
            >
              <LogOut size={13} />
              Lock / Forget Passcode
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
