import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  ClipboardCheck,
  History,
  Moon,
  RefreshCw,
  Settings,
  Sun,
} from 'lucide-react';
import {
  addMemberLive,
  clearSavedApiUrl,
  ConflictError,
  consumeMagicHash,
  deleteMeetingLive,
  ENV_APPS_SCRIPT_URL,
  fetchClubDataLive,
  getSavedApiUrl,
  getSavedPasscode,
  getSavedTextSize,
  getSavedTheme,
  saveMeetingLive,
  setSavedApiUrl,
  setSavedPasscode,
  setSavedTextSize,
  setSavedTheme,
} from './api';
import { HistoryView } from './components/HistoryView';
import { LogMeetingView } from './components/LogMeetingView';
import { PasscodeGate } from './components/PasscodeGate';
import { SettingsModal } from './components/SettingsModal';
import { StatsView } from './components/StatsView';
import type {
  ActiveTab,
  ClubData,
  DraftResponse,
  Meeting,
  MeetingDraft,
  Member,
  TextSize,
} from './types';
import { pickDefaultMeeting } from './utils/stats';

function resolveEffectiveTheme(pref: 'light' | 'dark' | 'system'): 'light' | 'dark' {
  if (pref !== 'system') return pref;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

type LogSelection =
  | { kind: 'default' }
  | { kind: 'new' }
  | { kind: 'meeting'; meetingId: string };

const TEXT_SIZE_LABELS: Record<TextSize, string> = {
  normal: 'Normal',
  large: 'Large',
  xl: 'Extra Large',
};

export function App() {
  const [themePref, setThemePref] = useState<'light' | 'dark' | 'system'>(() => getSavedTheme());
  const [effectiveTheme, setEffectiveTheme] = useState<'light' | 'dark'>(() =>
    resolveEffectiveTheme(getSavedTheme())
  );
  const [textSize, setTextSize] = useState<TextSize>(() => getSavedTextSize());

  const [apiUrl, setApiUrl] = useState<string>(() => getSavedApiUrl());
  const [passcode, setPasscode] = useState<string>(() => getSavedPasscode());
  const [data, setData] = useState<ClubData | null>(null);

  const [booting, setBooting] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [saving, setSaving] = useState(false);

  const [activeTab, setActiveTab] = useState<ActiveTab>('log');
  const [logSelection, setLogSelection] = useState<LogSelection>({ kind: 'default' });
  const [returnTab, setReturnTab] = useState<ActiveTab | null>(null);
  const [formRevision, setFormRevision] = useState(0);
  const [logDirty, setLogDirty] = useState(false);
  const [conflictMessage, setConflictMessage] = useState<string | null>(null);

  const [showSettings, setShowSettings] = useState(false);
  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(null);

  const syncingRef = useRef(false);
  const logDirtyRef = useRef(false);
  const savingRef = useRef(false);

  useEffect(() => {
    logDirtyRef.current = logDirty;
    savingRef.current = saving;
  }, [logDirty, saving]);

  const showToast = useCallback((text: string, isError = false) => {
    setToast({ text, isError });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Apply light/dark theme attribute to <html>
  useEffect(() => {
    const apply = () => {
      const eff = resolveEffectiveTheme(themePref);
      setEffectiveTheme(eff);
      document.documentElement.setAttribute('data-theme', eff);
    };
    apply();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [themePref]);

  // Apply per-device text size attribute to <html>
  useEffect(() => {
    document.documentElement.setAttribute('data-text-size', textSize);
  }, [textSize]);

  const handleSetTheme = (next: 'light' | 'dark' | 'system') => {
    setThemePref(next);
    setSavedTheme(next);
  };

  const handleQuickToggleTheme = () => {
    const next = effectiveTheme === 'dark' ? 'light' : 'dark';
    handleSetTheme(next);
  };

  const handleSetTextSize = (next: TextSize) => {
    setTextSize(next);
    setSavedTextSize(next);
  };

  const handleCycleTextSize = () => {
    const next: TextSize =
      textSize === 'normal' ? 'large' : textSize === 'large' ? 'xl' : 'normal';
    handleSetTextSize(next);
    showToast(`Text size: ${TEXT_SIZE_LABELS[next]}`);
  };

  const unlockLive = useCallback(async (url: string, code: string) => {
    syncingRef.current = true;
    setSyncing(true);
    setAuthError(null);
    try {
      const fresh = await fetchClubDataLive(url, code);
      setApiUrl(url);
      setPasscode(code);
      setSavedApiUrl(url);
      setSavedPasscode(code);
      setData(fresh);
      setLogSelection({ kind: 'default' });
      setConflictMessage(null);
      setFormRevision((r) => r + 1);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to unlock.';
      setAuthError(msg);
      throw err;
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, []);

  // Initial bootstrap: check magic #code= link or saved session
  useEffect(() => {
    const run = async () => {
      const magic = consumeMagicHash();
      const savedUrl = getSavedApiUrl();
      const savedCode = magic.code || getSavedPasscode();

      if (savedUrl) setApiUrl(savedUrl);
      if (savedCode) setPasscode(savedCode);

      if (savedUrl && savedCode) {
        try {
          await unlockLive(savedUrl, savedCode);
        } catch {
          // Stay on PasscodeGate with error displayed
        }
      }
      setBooting(false);
    };
    void run();
  }, [unlockLive]);

  const silentRefresh = useCallback(async () => {
    if (!apiUrl || !passcode || syncingRef.current || savingRef.current) return;
    syncingRef.current = true;
    setSyncing(true);
    try {
      const fresh = await fetchClubDataLive(apiUrl, passcode);
      setData(fresh);
      // Only refresh the mounted Log Night form if the user has no unsaved edits
      if (!logDirtyRef.current) {
        setConflictMessage(null);
        setFormRevision((r) => r + 1);
      }
    } catch {
      // Quiet failure on background visibility refresh
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, [apiUrl, passcode]);

  // Quietly re-sync when returning to the browser tab so club members immediately see fresh logs
  useEffect(() => {
    if (!data) return;
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void silentRefresh();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [data, silentRefresh]);

  const switchTab = useCallback((tab: ActiveTab) => {
    setActiveTab(tab);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  const handleRefresh = async () => {
    if (!apiUrl || !passcode || syncingRef.current) return;
    syncingRef.current = true;
    setSyncing(true);
    try {
      const fresh = await fetchClubDataLive(apiUrl, passcode);
      setData(fresh);
      if (!logDirtyRef.current) {
        setConflictMessage(null);
        setFormRevision((r) => r + 1);
        showToast('Synced with Google Sheets');
      } else {
        showToast('Synced (kept your unsaved draft)');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Sync failed', true);
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  };

  // Resolve the active meeting & context for Log Night
  const defaultPick = useMemo(
    () => (data ? pickDefaultMeeting(data.meetings) : null),
    [data]
  );

  const { activeMeeting, activeContext } = useMemo(() => {
    if (!data) return { activeMeeting: null, activeContext: 'new' as const };
    if (logSelection.kind === 'new') {
      return { activeMeeting: null, activeContext: 'new' as const };
    }
    if (logSelection.kind === 'meeting') {
      const found = data.meetings.find((m) => m.meeting_id === logSelection.meetingId) ?? null;
      if (found) {
        if (defaultPick && defaultPick.meeting.meeting_id === found.meeting_id) {
          const ctx =
            defaultPick.reason === 'today'
              ? ('default-today' as const)
              : defaultPick.reason === 'upcoming'
                ? ('default-upcoming' as const)
                : ('default-recent' as const);
          return { activeMeeting: found, activeContext: ctx };
        }
        return { activeMeeting: found, activeContext: 'editing-past' as const };
      }
    }
    if (defaultPick) {
      const ctx =
        defaultPick.reason === 'today'
          ? ('default-today' as const)
          : defaultPick.reason === 'upcoming'
            ? ('default-upcoming' as const)
            : ('default-recent' as const);
      return { activeMeeting: defaultPick.meeting, activeContext: ctx };
    }
    return { activeMeeting: null, activeContext: 'new' as const };
  }, [data, logSelection, defaultPick]);

  const handleSaveMeeting = async (draft: MeetingDraft, draftResponses: DraftResponse[]) => {
    if (!data) return;
    setSaving(true);
    setConflictMessage(null);
    try {
      const result = await saveMeetingLive(apiUrl, passcode, draft, draftResponses);
      setData((prev) => {
        if (!prev) return prev;
        const exists = prev.meetings.some((m) => m.meeting_id === result.meeting.meeting_id);
        const meetings = exists
          ? prev.meetings.map((m) =>
              m.meeting_id === result.meeting.meeting_id ? result.meeting : m
            )
          : [...prev.meetings, result.meeting];
        const responses = [
          ...prev.responses.filter((r) => r.meeting_id !== result.meeting.meeting_id),
          ...result.responses,
        ];
        return { ...prev, meetings, responses, syncedAt: result.syncedAt };
      });
      const backTo = returnTab;
      setReturnTab(null);
      setLogDirty(false);
      if (backTo) {
        setLogSelection({ kind: 'default' });
        setFormRevision((r) => r + 1);
        switchTab(backTo);
      } else {
        setLogSelection({ kind: 'meeting', meetingId: result.meeting.meeting_id });
        setFormRevision((r) => r + 1);
      }
      showToast(
        draft.meeting_id
          ? `Saved “${result.meeting.book_title}” to Google Sheets`
          : `Logged “${result.meeting.book_title}” to Google Sheets`
      );
    } catch (err) {
      if (err instanceof ConflictError) {
        if (err.latestData) {
          setData(err.latestData);
        }
        setConflictMessage(
          'Someone else updated this night while you had it open. Reload latest to avoid overwriting their votes.'
        );
        showToast('Conflict detected — reload latest first', true);
      } else {
        showToast(err instanceof Error ? err.message : 'Failed to save meeting', true);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteMeeting = async (meetingId: string) => {
    if (!data) return;
    setSaving(true);
    setConflictMessage(null);
    try {
      await deleteMeetingLive(apiUrl, passcode, meetingId);
      setData((prev) =>
        prev
          ? {
              ...prev,
              meetings: prev.meetings.filter((m) => m.meeting_id !== meetingId),
              responses: prev.responses.filter((r) => r.meeting_id !== meetingId),
            }
          : prev
      );
      const backTo = returnTab;
      setReturnTab(null);
      setLogSelection({ kind: 'default' });
      setLogDirty(false);
      setFormRevision((r) => r + 1);
      if (backTo) switchTab(backTo);
      showToast('Meeting archived & removed');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to delete meeting', true);
    } finally {
      setSaving(false);
    }
  };

  const handleAddMember = async (
    displayName: string,
    shortName?: string
  ): Promise<Member | null> => {
    if (!data) return null;
    try {
      const { member, existed } = await addMemberLive(apiUrl, passcode, displayName, shortName);
      setData((prev) => {
        if (!prev) return prev;
        if (prev.members.some((m) => m.member_id === member.member_id)) return prev;
        return { ...prev, members: [...prev.members, member] };
      });
      showToast(
        existed
          ? `${member.display_name} is already in the roster`
          : `Added ${member.display_name} to Google Sheets`
      );
      return member;
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to add person', true);
      return null;
    }
  };

  const handleEditMeeting = (meeting: Meeting) => {
    setReturnTab(activeTab);
    setLogSelection({ kind: 'meeting', meetingId: meeting.meeting_id });
    setConflictMessage(null);
    setLogDirty(false);
    setFormRevision((r) => r + 1);
    switchTab('log');
  };

  const handleStartNewMeeting = () => {
    setReturnTab(null);
    setLogSelection({ kind: 'new' });
    setConflictMessage(null);
    setLogDirty(false);
    setFormRevision((r) => r + 1);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleCancelEdit = () => {
    const backTo = returnTab;
    setReturnTab(null);
    setLogSelection({ kind: 'default' });
    setConflictMessage(null);
    setLogDirty(false);
    setFormRevision((r) => r + 1);
    if (backTo && backTo !== 'log') {
      switchTab(backTo);
    }
  };

  const handleReloadAfterConflict = () => {
    setConflictMessage(null);
    setLogDirty(false);
    setFormRevision((r) => r + 1);
    showToast('Loaded latest version from Google Sheets');
  };

  const handleLockOut = () => {
    setSavedPasscode('');
    clearSavedApiUrl();
    setPasscode('');
    setApiUrl(ENV_APPS_SCRIPT_URL);
    setData(null);
    setReturnTab(null);
    setLogSelection({ kind: 'default' });
    setConflictMessage(null);
    setAuthError(null);
  };

  if (booting) {
    return (
      <main className="gate-page">
        <div style={{ color: 'var(--text-muted)', fontSize: 13.5 }}>Loading…</div>
      </main>
    );
  }

  if (!data) {
    return (
      <PasscodeGate
        initialApiUrl={apiUrl}
        initialPasscode={passcode}
        loading={syncing}
        error={authError}
        onUnlockLive={(u, c) => {
          void unlockLive(u, c).catch(() => {});
        }}
      />
    );
  }

  const formKey = `${activeMeeting?.meeting_id ?? 'new'}:${formRevision}`;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true">
              <BookOpen size={15} strokeWidth={2} />
            </span>
            <h1 className="brand-title">One Rule Book Club</h1>
          </div>

          <div className="topbar-actions">
            <button
              id="text-size-btn"
              type="button"
              className={`icon-btn text-size-btn ${textSize !== 'normal' ? 'active' : ''}`}
              onClick={handleCycleTextSize}
              title={`Text size: ${TEXT_SIZE_LABELS[textSize]} (tap to change)`}
              aria-label={`Text size: ${TEXT_SIZE_LABELS[textSize]}. Tap to cycle text size.`}
            >
              Aa
            </button>
            <button
              id="refresh-btn"
              type="button"
              className="icon-btn"
              disabled={syncing}
              onClick={() => void handleRefresh()}
              title="Sync with Google Sheet"
              aria-label="Sync with Google Sheet"
            >
              <RefreshCw size={16} className={syncing ? 'spin' : ''} />
            </button>
            <button
              id="theme-toggle-btn"
              type="button"
              className="icon-btn"
              onClick={handleQuickToggleTheme}
              title={`Switch to ${effectiveTheme === 'dark' ? 'light' : 'dark'} mode`}
              aria-label="Toggle theme"
            >
              {effectiveTheme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            <button
              id="settings-btn"
              type="button"
              className="icon-btn"
              onClick={() => setShowSettings(true)}
              title="Settings & Connection"
              aria-label="Settings and Connection"
            >
              <Settings size={16} />
            </button>
          </div>
        </div>

        <nav className="nav-wrap" aria-label="Primary navigation">
          <div className="nav-tabs" role="tablist">
            <button
              id="tab-log"
              type="button"
              role="tab"
              aria-selected={activeTab === 'log'}
              className={`nav-tab ${activeTab === 'log' ? 'active' : ''}`}
              onClick={() => switchTab('log')}
            >
              <ClipboardCheck size={14} />
              Log Night
            </button>
            <button
              id="tab-history"
              type="button"
              role="tab"
              aria-selected={activeTab === 'history'}
              className={`nav-tab ${activeTab === 'history' ? 'active' : ''}`}
              onClick={() => switchTab('history')}
            >
              <History size={14} />
              Past Books
            </button>
            <button
              id="tab-stats"
              type="button"
              role="tab"
              aria-selected={activeTab === 'stats'}
              className={`nav-tab ${activeTab === 'stats' ? 'active' : ''}`}
              onClick={() => switchTab('stats')}
            >
              <BarChart3 size={14} />
              Stats
            </button>
          </div>
        </nav>
      </header>

      <main className="main-content">
        {/* Kept mounted via hidden so switching to Past Books or Stats never wipes unsaved edits */}
        <div hidden={activeTab !== 'log'}>
          <LogMeetingView
            key={formKey}
            meetings={data.meetings}
            members={data.members}
            responses={data.responses}
            activeMeeting={activeMeeting}
            activeContext={activeContext}
            defaultPick={defaultPick}
            hasReturnScreen={returnTab !== null}
            saving={saving}
            conflictMessage={conflictMessage}
            onSaveMeeting={handleSaveMeeting}
            onDeleteMeeting={handleDeleteMeeting}
            onAddMember={handleAddMember}
            onStartNewMeeting={handleStartNewMeeting}
            onCancelEdit={handleCancelEdit}
            onReloadAfterConflict={handleReloadAfterConflict}
            onDirtyChange={setLogDirty}
          />
        </div>

        {activeTab === 'history' && (
          <HistoryView
            meetings={data.meetings}
            members={data.members}
            responses={data.responses}
            onEditMeeting={handleEditMeeting}
          />
        )}

        {activeTab === 'stats' && (
          <StatsView
            meetings={data.meetings}
            members={data.members}
            responses={data.responses}
          />
        )}
      </main>

      {showSettings && (
        <SettingsModal
          apiUrl={apiUrl}
          passcode={passcode}
          sheetUrl={data.sheetUrl}
          theme={themePref}
          textSize={textSize}
          onSetTheme={handleSetTheme}
          onSetTextSize={handleSetTextSize}
          onConnectLive={async (u, c) => {
            await unlockLive(u, c);
            showToast('Connected to live Google Sheet');
          }}
          onLockOut={handleLockOut}
          onClose={() => setShowSettings(false)}
        />
      )}

      {toast && (
        <div
          className={`toast ${toast.isError ? 'error' : ''} ${activeTab === 'log' ? 'above-footer' : ''}`}
          role="status"
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}

export default App;
