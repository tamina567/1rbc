import type {
  ClubData,
  DraftResponse,
  Meeting,
  MeetingDraft,
  Member,
  MemberResponse,
  TextSize,
} from './types';

const STORAGE_KEYS = {
  API_URL: 'orbc_apps_script_url',
  PASSCODE: 'orbc_club_passcode',
  THEME: 'orbc_theme',
  TEXT_SIZE: 'orbc_text_size',
};

const APPS_SCRIPT_URL_RE = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;
const GOOGLE_SHEET_URL_RE = /^https:\/\/docs\.google\.com\/spreadsheets\/d\/[A-Za-z0-9_-]+/;
const FETCH_TIMEOUT_MS = 20000;

export const ENV_APPS_SCRIPT_URL = (import.meta.env.VITE_APPS_SCRIPT_URL || '').trim();

export function isValidAppsScriptUrl(url: string): boolean {
  return APPS_SCRIPT_URL_RE.test(url.trim());
}

export function isValidGoogleSheetUrl(url: string): boolean {
  return GOOGLE_SHEET_URL_RE.test(url.trim());
}

export function getSavedApiUrl(): string {
  const saved = (localStorage.getItem(STORAGE_KEYS.API_URL) || '').trim();
  if (saved && isValidAppsScriptUrl(saved)) return saved;
  if (saved && !isValidAppsScriptUrl(saved)) {
    localStorage.removeItem(STORAGE_KEYS.API_URL);
  }
  return ENV_APPS_SCRIPT_URL;
}

export function setSavedApiUrl(url: string): void {
  const clean = url.trim();
  if (clean && isValidAppsScriptUrl(clean)) {
    localStorage.setItem(STORAGE_KEYS.API_URL, clean);
  } else {
    localStorage.removeItem(STORAGE_KEYS.API_URL);
  }
}

export function clearSavedApiUrl(): void {
  localStorage.removeItem(STORAGE_KEYS.API_URL);
}

export function getSavedPasscode(): string {
  return (localStorage.getItem(STORAGE_KEYS.PASSCODE) || '').trim();
}

export function setSavedPasscode(code: string): void {
  const clean = code.trim();
  if (clean) localStorage.setItem(STORAGE_KEYS.PASSCODE, clean);
  else localStorage.removeItem(STORAGE_KEYS.PASSCODE);
}

export function getSavedTheme(): 'light' | 'dark' | 'system' {
  const v = localStorage.getItem(STORAGE_KEYS.THEME);
  return v === 'light' || v === 'dark' ? v : 'system';
}

export function setSavedTheme(theme: 'light' | 'dark' | 'system'): void {
  localStorage.setItem(STORAGE_KEYS.THEME, theme);
}

export function getSavedTextSize(): TextSize {
  const v = localStorage.getItem(STORAGE_KEYS.TEXT_SIZE);
  return v === 'large' || v === 'xl' ? v : 'normal';
}

export function setSavedTextSize(size: TextSize): void {
  localStorage.setItem(STORAGE_KEYS.TEXT_SIZE, size);
}

/**
 * Extracts ONLY #code=... from URL hash so a shared club magic link unlocks the
 * app on first tap. Deliberately ignores any #api= parameter and does NOT write
 * to localStorage until authentication actually succeeds.
 */
export function consumeMagicHash(): { code?: string } {
  const rawHash = window.location.hash || '';
  if (!rawHash || rawHash.length <= 1) return {};
  const params = new URLSearchParams(rawHash.slice(1));
  const code = params.get('code')?.trim() || undefined;
  if (code || params.has('api')) {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }
  return { code };
}

export function buildMagicLink(passcode: string): string {
  const base = window.location.origin + window.location.pathname;
  const params = new URLSearchParams();
  if (passcode) params.set('code', passcode);
  return `${base}#${params.toString()}`;
}

/* ==================== Live Google Apps Script API Client ==================== */

interface ApiErrorPayload {
  ok: false;
  error?: string;
  code?: string;
  meetings?: Meeting[];
  members?: Member[];
  responses?: MemberResponse[];
  sheetUrl?: string;
  syncedAt?: string;
}

export class ConflictError extends Error {
  readonly code = 'CONFLICT';
  readonly latestData?: ClubData;

  constructor(message: string, latestData?: ClubData) {
    super(message);
    this.name = 'ConflictError';
    this.latestData = latestData;
  }
}

async function fetchWithTimeout(input: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Request timed out — check your internet connection and try again.');
    }
    throw new Error('Could not reach Google Sheets — check your internet connection and try again.');
  } finally {
    window.clearTimeout(timer);
  }
}

async function parseJsonSafe<T>(res: Response): Promise<T> {
  if (!res.ok) {
    throw new Error(`Google Sheets returned HTTP ${res.status}. Please try again in a moment.`);
  }
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(
      'Received an unexpected response from Google Apps Script. Make sure the Web App is deployed with "Who has access: Anyone" and the URL ends in /exec.'
    );
  }
}

function assertValidApiUrl(apiUrl: string): void {
  if (!isValidAppsScriptUrl(apiUrl)) {
    throw new Error(
      'API URL must be a valid Google Apps Script Web App URL (https://script.google.com/macros/s/.../exec).'
    );
  }
}

function sanitizeSheetUrl(url?: string): string {
  return url && isValidGoogleSheetUrl(url) ? url : '';
}

export async function fetchClubDataLive(apiUrl: string, passcode: string): Promise<ClubData> {
  assertValidApiUrl(apiUrl);

  // Prefer POST { action: "getData", code } so the passcode never appears in URL query strings.
  const postRes = await fetchWithTimeout(apiUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action: 'getData', code: passcode }),
  });
  const postData = await parseJsonSafe<(ClubData & { ok: true }) | ApiErrorPayload>(postRes);

  if (postData.ok) {
    return {
      meetings: postData.meetings || [],
      members: postData.members || [],
      responses: postData.responses || [],
      sheetUrl: sanitizeSheetUrl(postData.sheetUrl),
      syncedAt: postData.syncedAt || new Date().toISOString(),
    };
  }

  // Temporary backwards-compatibility fallback if an older Code.gs deployment is still active
  if (postData.error && /unknown action/i.test(postData.error)) {
    const sep = apiUrl.includes('?') ? '&' : '?';
    const getRes = await fetchWithTimeout(`${apiUrl}${sep}code=${encodeURIComponent(passcode)}`, {
      method: 'GET',
    });
    const getData = await parseJsonSafe<(ClubData & { ok: true }) | ApiErrorPayload>(getRes);
    if (!getData.ok) {
      const err = new Error(getData.error || 'Failed to load data from Google Sheets.');
      (err as Error & { code?: string }).code = getData.code;
      throw err;
    }
    return {
      meetings: getData.meetings || [],
      members: getData.members || [],
      responses: getData.responses || [],
      sheetUrl: sanitizeSheetUrl(getData.sheetUrl),
      syncedAt: getData.syncedAt || new Date().toISOString(),
    };
  }

  const err = new Error(postData.error || 'Failed to load data from Google Sheets.');
  (err as Error & { code?: string }).code = postData.code;
  throw err;
}

export async function saveMeetingLive(
  apiUrl: string,
  passcode: string,
  meeting: MeetingDraft,
  responses: DraftResponse[]
): Promise<{ meeting: Meeting; responses: MemberResponse[]; syncedAt: string }> {
  assertValidApiUrl(apiUrl);
  const { expected_updated_at, ...meetingBody } = meeting;

  const res = await fetchWithTimeout(apiUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      action: 'saveMeeting',
      code: passcode,
      meeting: meetingBody,
      responses,
      expected_updated_at: expected_updated_at || '',
    }),
  });
  const data = await parseJsonSafe<
    | { ok: true; meeting: Meeting; responses: MemberResponse[]; syncedAt: string }
    | ApiErrorPayload
  >(res);

  if (!data.ok) {
    if (data.code === 'CONFLICT') {
      const latestData: ClubData | undefined =
        Array.isArray(data.meetings) && Array.isArray(data.members)
          ? {
              meetings: data.meetings,
              members: data.members,
              responses: data.responses || [],
              sheetUrl: sanitizeSheetUrl(data.sheetUrl),
              syncedAt: data.syncedAt || new Date().toISOString(),
            }
          : undefined;
      throw new ConflictError(
        data.error || 'Someone else updated this meeting. Reload the latest version first.',
        latestData
      );
    }
    throw new Error(data.error || 'Could not save meeting to Google Sheets.');
  }

  return {
    meeting: data.meeting,
    responses: data.responses || [],
    syncedAt: data.syncedAt || new Date().toISOString(),
  };
}

export async function deleteMeetingLive(
  apiUrl: string,
  passcode: string,
  meetingId: string
): Promise<void> {
  assertValidApiUrl(apiUrl);
  const res = await fetchWithTimeout(apiUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      action: 'deleteMeeting',
      code: passcode,
      meeting_id: meetingId,
    }),
  });
  const data = await parseJsonSafe<{ ok: true } | ApiErrorPayload>(res);
  if (!data.ok) {
    throw new Error(data.error || 'Could not delete meeting.');
  }
}

export async function addMemberLive(
  apiUrl: string,
  passcode: string,
  displayName: string,
  shortName?: string
): Promise<{ member: Member; existed: boolean }> {
  assertValidApiUrl(apiUrl);
  const res = await fetchWithTimeout(apiUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      action: 'addMember',
      code: passcode,
      display_name: displayName,
      short_name: shortName || '',
    }),
  });
  const data = await parseJsonSafe<
    { ok: true; member: Member; existed?: boolean } | ApiErrorPayload
  >(res);
  if (!data.ok) {
    throw new Error(data.error || 'Could not add member.');
  }
  return { member: data.member, existed: Boolean(data.existed) };
}
