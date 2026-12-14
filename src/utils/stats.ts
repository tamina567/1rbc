import type { Meeting, Member, MemberResponse } from '../types';

export interface RankedMember {
  member: Member;
  recentAttended: number;
  recentWindow: number;
  allTimeAttended: number;
}

export interface MeetingSummary {
  meeting: Meeting;
  attended: number;
  rated: number;
  thumbsUp: number;
  middleThumb: number;
  thumbsDown: number;
  noRatingAttended: number;
  absentRead: number;
  absentDnf: number;
  absentDidNotRead: number;
  unknownCount: number;
  pctUp: number | null;
  pctMiddle: number | null;
  pctDown: number | null;
}

export interface MemberYearStat {
  member: Member;
  attended: number;
  rated: number;
  thumbsUp: number;
  middleThumb: number;
  thumbsDown: number;
  pctUp: number | null;
  pctDown: number | null;
  pctMiddle: number | null;
  absentRead: number;
  absentDnf: number;
  booksPicked: number;
}

export type DefaultMeetingReason = 'today' | 'upcoming' | 'recent';

export interface DefaultMeetingPick {
  meeting: Meeting;
  reason: DefaultMeetingReason;
}

export function todayIsoLocal(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function offsetIsoDays(isoDate: string, deltaDays: number): string {
  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return isoDate;
  const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  d.setDate(d.getDate() + deltaDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * A scheduled future meeting with 0 attendees is considered "upcoming"
 * and excluded from Stats, Avg Attendance, and the Last-12-Meetings roster window.
 */
export function isUpcomingUnattended(
  meeting: Meeting,
  meetingResponses: MemberResponse[],
  todayIso = todayIsoLocal()
): boolean {
  if (!meeting.meeting_date || meeting.meeting_date <= todayIso) return false;
  return !meetingResponses.some((r) => r.attendance === 'ATTENDED');
}

/**
 * Smart auto-pick for Log Night:
 * 1. Today's meeting (wins even if future meetings are also scheduled)
 * 2. Soonest upcoming (future) meeting
 * 3. Most recent meeting from the last 3 days (for next-morning stragglers)
 * 4. null -> blank New Night form
 */
export function pickDefaultMeeting(
  meetings: Meeting[],
  todayIso = todayIsoLocal()
): DefaultMeetingPick | null {
  const todayMatches = meetings.filter((m) => m.meeting_date === todayIso);
  if (todayMatches.length > 0) {
    todayMatches.sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''));
    return { meeting: todayMatches[0], reason: 'today' };
  }

  const upcoming = meetings
    .filter((m) => m.meeting_date && m.meeting_date > todayIso)
    .sort((a, b) => a.meeting_date.localeCompare(b.meeting_date));
  if (upcoming.length > 0) {
    return { meeting: upcoming[0], reason: 'upcoming' };
  }

  const cutoff = offsetIsoDays(todayIso, -3);
  const recent = meetings
    .filter((m) => m.meeting_date && m.meeting_date >= cutoff && m.meeting_date < todayIso)
    .sort((a, b) => b.meeting_date.localeCompare(a.meeting_date));
  if (recent.length > 0) {
    return { meeting: recent[0], reason: 'recent' };
  }

  return null;
}

/**
 * Sort meetings newest first, gracefully handling blank/missing dates.
 */
export function sortMeetingsNewestFirst(meetings: Meeting[]): Meeting[] {
  return [...meetings].sort((a, b) => {
    const da = a.meeting_date || `${a.wrapped_year}-06-15`;
    const db = b.meeting_date || `${b.wrapped_year}-06-15`;
    if (da !== db) return db.localeCompare(da);
    if (a.wrapped_year !== b.wrapped_year) return b.wrapped_year - a.wrapped_year;
    return b.meeting_id.localeCompare(a.meeting_id);
  });
}

/**
 * Rank members by attendance in the last 12 completed meetings (excluding
 * future 0-attendee scheduled meetings), tie-breaking by all-time attendance, then alphabetically.
 */
export function rankMembersByRecentAttendance(
  members: Member[],
  meetings: Meeting[],
  responses: MemberResponse[],
  windowSize = 12,
  todayIso = todayIsoLocal()
): RankedMember[] {
  const byMeeting = new Map<string, MemberResponse[]>();
  for (const r of responses) {
    const list = byMeeting.get(r.meeting_id) ?? [];
    list.push(r);
    byMeeting.set(r.meeting_id, list);
  }

  const completedMeetings = meetings.filter(
    (m) => !isUpcomingUnattended(m, byMeeting.get(m.meeting_id) ?? [], todayIso)
  );
  const newestFirst = sortMeetingsNewestFirst(completedMeetings);
  const recentMeetings = newestFirst.slice(0, windowSize);
  const recentIds = new Set(recentMeetings.map((m) => m.meeting_id));

  const recentCounts = new Map<string, number>();
  const allCounts = new Map<string, number>();

  for (const r of responses) {
    if (r.attendance !== 'ATTENDED') continue;
    allCounts.set(r.member_id, (allCounts.get(r.member_id) ?? 0) + 1);
    if (recentIds.has(r.meeting_id)) {
      recentCounts.set(r.member_id, (recentCounts.get(r.member_id) ?? 0) + 1);
    }
  }

  return members
    .map((member) => ({
      member,
      recentAttended: recentCounts.get(member.member_id) ?? 0,
      recentWindow: recentMeetings.length,
      allTimeAttended: allCounts.get(member.member_id) ?? 0,
    }))
    .sort((a, b) => {
      if (b.recentAttended !== a.recentAttended) return b.recentAttended - a.recentAttended;
      if (b.allTimeAttended !== a.allTimeAttended) return b.allTimeAttended - a.allTimeAttended;
      return a.member.display_name.localeCompare(b.member.display_name);
    });
}

/**
 * Compute per-meeting attendance and rating breakdown.
 * Percentages divide by rated attendees (up + mid + down).
 */
export function summarizeMeeting(
  meeting: Meeting,
  meetingResponses: MemberResponse[]
): MeetingSummary {
  let attended = 0;
  let thumbsUp = 0;
  let middleThumb = 0;
  let thumbsDown = 0;
  let noRatingAttended = 0;
  let absentRead = 0;
  let absentDnf = 0;
  let absentDidNotRead = 0;
  let unknownCount = 0;

  for (const r of meetingResponses) {
    if (r.attendance === 'ATTENDED') {
      attended++;
      if (r.rating === 'THUMB_UP') thumbsUp++;
      else if (r.rating === 'MIDDLE_THUMB') middleThumb++;
      else if (r.rating === 'THUMB_DOWN') thumbsDown++;
      else noRatingAttended++;
    } else if (r.attendance === 'ABSENT') {
      if (r.read_status === 'READ') absentRead++;
      else if (r.read_status === 'DNF') absentDnf++;
      else if (r.read_status === 'DID_NOT_READ') absentDidNotRead++;
    } else if (r.attendance === 'UNKNOWN') {
      unknownCount++;
    }
  }

  const rated = thumbsUp + middleThumb + thumbsDown;
  return {
    meeting,
    attended,
    rated,
    thumbsUp,
    middleThumb,
    thumbsDown,
    noRatingAttended,
    absentRead,
    absentDnf,
    absentDidNotRead,
    unknownCount,
    pctUp: rated > 0 ? thumbsUp / rated : null,
    pctMiddle: rated > 0 ? middleThumb / rated : null,
    pctDown: rated > 0 ? thumbsDown / rated : null,
  };
}

export function computeMemberStats(
  members: Member[],
  scopedMeetings: Meeting[],
  responses: MemberResponse[]
): MemberYearStat[] {
  const scopedIds = new Set(scopedMeetings.map((m) => m.meeting_id));
  const pickedCounts = new Map<string, number>();

  for (const m of scopedMeetings) {
    if (m.chosen_by_member_id) {
      pickedCounts.set(m.chosen_by_member_id, (pickedCounts.get(m.chosen_by_member_id) ?? 0) + 1);
    }
  }

  const acc = new Map<
    string,
    { attended: number; up: number; mid: number; down: number; absentRead: number; absentDnf: number }
  >();

  for (const r of responses) {
    if (!scopedIds.has(r.meeting_id)) continue;
    let cur = acc.get(r.member_id);
    if (!cur) {
      cur = { attended: 0, up: 0, mid: 0, down: 0, absentRead: 0, absentDnf: 0 };
      acc.set(r.member_id, cur);
    }
    if (r.attendance === 'ATTENDED') {
      cur.attended++;
      if (r.rating === 'THUMB_UP') cur.up++;
      else if (r.rating === 'MIDDLE_THUMB') cur.mid++;
      else if (r.rating === 'THUMB_DOWN') cur.down++;
    } else if (r.attendance === 'ABSENT') {
      if (r.read_status === 'READ') cur.absentRead++;
      else if (r.read_status === 'DNF') cur.absentDnf++;
    }
  }

  return members
    .map((member) => {
      const c = acc.get(member.member_id) ?? {
        attended: 0,
        up: 0,
        mid: 0,
        down: 0,
        absentRead: 0,
        absentDnf: 0,
      };
      const rated = c.up + c.mid + c.down;
      return {
        member,
        attended: c.attended,
        rated,
        thumbsUp: c.up,
        middleThumb: c.mid,
        thumbsDown: c.down,
        pctUp: rated > 0 ? c.up / rated : null,
        pctDown: rated > 0 ? c.down / rated : null,
        pctMiddle: rated > 0 ? c.mid / rated : null,
        absentRead: c.absentRead,
        absentDnf: c.absentDnf,
        booksPicked: pickedCounts.get(member.member_id) ?? 0,
      };
    })
    .filter((s) => s.attended > 0 || s.absentRead > 0 || s.absentDnf > 0 || s.booksPicked > 0)
    .sort((a, b) => {
      if (b.attended !== a.attended) return b.attended - a.attended;
      return (b.pctUp ?? -1) - (a.pctUp ?? -1);
    });
}

export function formatPct(val: number | null): string {
  if (val === null || Number.isNaN(val)) return '—';
  return `${Math.round(val * 100)}%`;
}

export function formatDisplayDate(isoDate: string): string {
  if (!isoDate) return 'Date not recorded';
  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return isoDate;
  const [, y, m, d] = match;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthIdx = Number(m) - 1;
  if (monthIdx < 0 || monthIdx > 11) return isoDate;
  return `${Number(d)} ${months[monthIdx]} ${y}`;
}

export function formatRelativeTime(isoTimestamp?: string): string {
  if (!isoTimestamp) return '';
  const ts = Date.parse(isoTimestamp);
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return 'saved just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `saved ${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `saved ${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 14) return `saved ${days}d ago`;
  return `saved ${formatDisplayDate(isoTimestamp.slice(0, 10))}`;
}

export function inferWrappedYear(isoDate: string): number {
  if (!isoDate) {
    const now = new Date();
    return now.getMonth() === 11 ? now.getFullYear() + 1 : now.getFullYear();
  }
  const match = isoDate.match(/^(\d{4})-(\d{2})/);
  if (!match) return new Date().getFullYear();
  const y = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isFinite(y) || y <= 2000) return new Date().getFullYear();
  // Wrapped runs Dec–Nov: December meetings count toward the following year's Wrapped.
  return m === 12 ? y + 1 : y;
}
