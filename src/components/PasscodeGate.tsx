import { useState, type FormEvent } from 'react';
import { BookOpen, KeyRound, Link2, Loader2 } from 'lucide-react';
import { ENV_APPS_SCRIPT_URL, isValidAppsScriptUrl } from '../api';

interface PasscodeGateProps {
  initialApiUrl: string;
  initialPasscode: string;
  loading: boolean;
  error: string | null;
  onUnlockLive: (apiUrl: string, passcode: string) => void;
}

export function PasscodeGate({
  initialApiUrl,
  initialPasscode,
  loading,
  error,
  onUnlockLive,
}: PasscodeGateProps) {
  const [passcode, setPasscode] = useState(initialPasscode);
  const [apiUrl, setApiUrl] = useState(initialApiUrl);
  const [showApiInput, setShowApiInput] = useState(!initialApiUrl || !isValidAppsScriptUrl(initialApiUrl));

  const effectiveUrl = apiUrl.trim();
  const urlValid = isValidAppsScriptUrl(effectiveUrl);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!passcode.trim() || !urlValid) return;
    onUnlockLive(effectiveUrl, passcode.trim());
  };

  return (
    <main className="gate-page">
      <section className="gate-card" aria-label="Unlock One Rule Book Club">
        <div className="gate-header">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true">
              <BookOpen size={15} strokeWidth={2} />
            </span>
            <h1 className="gate-title">One Rule Book Club</h1>
          </div>
          <p className="gate-subtitle">
            Enter the shared club passcode to log meetings and browse ratings. You only need to
            enter it once on this device.
          </p>
        </div>

        <form className="gate-form" onSubmit={handleSubmit}>
          <div className="field">
            <label className="field-label" htmlFor="club-passcode">
              Club Passcode
            </label>
            <input
              id="club-passcode"
              type="password"
              className="input"
              placeholder="Enter shared club passcode"
              autoComplete="current-password"
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              disabled={loading}
              autoFocus
            />
          </div>

          {showApiInput ? (
            <div className="field">
              <label className="field-label" htmlFor="apps-script-url">
                <span>Google Apps Script URL</span>
                <span className="field-hint">Ends in /exec</span>
              </label>
              <input
                id="apps-script-url"
                type="url"
                className="input mono"
                placeholder="https://script.google.com/macros/s/.../exec"
                value={apiUrl}
                onChange={(e) => setApiUrl(e.target.value)}
                disabled={loading}
              />
              {effectiveUrl && !urlValid && (
                <span className="field-error">
                  Must be a valid https://script.google.com/macros/s/.../exec URL.
                </span>
              )}
            </div>
          ) : (
            !ENV_APPS_SCRIPT_URL && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ alignSelf: 'flex-start', paddingLeft: 0 }}
                onClick={() => setShowApiInput(true)}
              >
                <Link2 size={13} />
                Change Google Sheet API URL
              </button>
            )
          )}

          {error && (
            <div className="error-box" role="alert">
              {error}
            </div>
          )}

          <button
            id="unlock-live-btn"
            type="submit"
            className="btn btn-primary"
            disabled={loading || !passcode.trim() || !urlValid}
          >
            {loading ? (
              <>
                <Loader2 size={15} className="spin" />
                Connecting to Google Sheet…
              </>
            ) : (
              <>
                <KeyRound size={15} />
                Unlock Club Log
              </>
            )}
          </button>
        </form>
      </section>
    </main>
  );
}
