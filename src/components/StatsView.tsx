import { useMemo, useState } from 'react';
import {
  ArrowDown,
  Award,
  Flame,
  Heart,
  Minus,
  ThumbsDown,
  Users,
} from 'lucide-react';
import type { Meeting, Member, MemberResponse } from '../types';
import {
  computeMemberStats,
  formatPct,
  isUpcomingUnattended,
  summarizeMeeting,
  todayIsoLocal,
  type MeetingSummary,
  type MemberYearStat,
} from '../utils/stats';

interface StatsViewProps {
  meetings: Meeting[];
  members: Member[];
  responses: MemberResponse[];
}

type SortKey = 'attended' | 'pctUp' | 'pctDown' | 'pctMiddle' | 'booksPicked' | 'absentRead';

interface SortHeaderProps {
  label: string;
  sortKey: SortKey;
  activeSort: SortKey;
  onSort: (k: SortKey) => void;
  numeric?: boolean;
}

function SortHeader({ label, sortKey, activeSort, onSort, numeric = true }: SortHeaderProps) {
  const isActive = activeSort === sortKey;
  return (
    <th
      className={numeric ? 'num' : undefined}
      aria-sort={isActive ? 'descending' : 'none'}
    >
      <button type="button" onClick={() => onSort(sortKey)}>
        {label}
        {isActive && <ArrowDown size={11} aria-hidden="true" />}
      </button>
    </th>
  );
}

function pickTopTied<T>(items: T[], primary: (x: T) => number, secondary?: (x: T) => number): T[] {
  if (items.length === 0) return [];
  const sorted = [...items].sort((a, b) => {
    const d1 = primary(b) - primary(a);
    if (d1 !== 0) return d1;
    return secondary ? secondary(b) - secondary(a) : 0;
  });
  const best1 = primary(sorted[0]);
  const best2 = secondary ? secondary(sorted[0]) : 0;
  return sorted.filter(
    (x) => primary(x) === best1 && (!secondary || secondary(x) === best2)
  );
}

function joinTitles(list: MeetingSummary[]): string {
  if (list.length === 0) return '—';
  if (list.length <= 2) return list.map((s) => s.meeting.book_title).join(' & ');
  return `${list[0].meeting.book_title}, ${list[1].meeting.book_title} +${list.length - 2} more`;
}

function joinMembers(list: MemberYearStat[]): string {
  if (list.length === 0) return '—';
  if (list.length <= 2) return list.map((m) => m.member.display_name).join(' & ');
  return `${list[0].member.display_name}, ${list[1].member.display_name} +${list.length - 2} more`;
}

export function StatsView({ meetings, members, responses }: StatsViewProps) {
  const todayIso = todayIsoLocal();

  const responsesByMeeting = useMemo(() => {
    const map = new Map<string, MemberResponse[]>();
    for (const r of responses) {
      const list = map.get(r.meeting_id) ?? [];
      list.push(r);
      map.set(r.meeting_id, list);
    }
    return map;
  }, [responses]);

  // Exclude future 0-attendee scheduled meetings from Stats & Avg Attendance
  const completedMeetings = useMemo(
    () =>
      meetings.filter(
        (m) => !isUpcomingUnattended(m, responsesByMeeting.get(m.meeting_id) ?? [], todayIso)
      ),
    [meetings, responsesByMeeting, todayIso]
  );

  const years = useMemo(() => {
    const set = new Set<number>();
    for (const m of completedMeetings) set.add(m.wrapped_year);
    return Array.from(set).sort((a, b) => b - a);
  }, [completedMeetings]);

  const [selectedYear, setSelectedYear] = useState<number | 'ALL'>(years[0] ?? 'ALL');
  const [sortBy, setSortBy] = useState<SortKey>('attended');

  // Guard against a deleted year staying selected
  const effectiveYear: number | 'ALL' =
    selectedYear === 'ALL' || years.includes(selectedYear)
      ? selectedYear
      : (years[0] ?? 'ALL');

  const scopedMeetings = useMemo(
    () =>
      effectiveYear === 'ALL'
        ? completedMeetings
        : completedMeetings.filter((m) => m.wrapped_year === effectiveYear),
    [completedMeetings, effectiveYear]
  );

  const bookSummaries = useMemo(
    () =>
      scopedMeetings.map((m) =>
        summarizeMeeting(m, responsesByMeeting.get(m.meeting_id) ?? [])
      ),
    [scopedMeetings, responsesByMeeting]
  );

  const memberStats = useMemo(() => {
    const raw = computeMemberStats(members, scopedMeetings, responses);
    return [...raw].sort((a, b) => {
      if (sortBy === 'absentRead') {
        const diff = b.absentRead + b.absentDnf - (a.absentRead + a.absentDnf);
        if (diff !== 0) return diff;
        if (b.absentRead !== a.absentRead) return b.absentRead - a.absentRead;
        return b.attended - a.attended;
      }
      const val = (item: MemberYearStat, k: SortKey) => {
        if (k === 'pctUp') return item.pctUp ?? -1;
        if (k === 'pctDown') return item.pctDown ?? -1;
        if (k === 'pctMiddle') return item.pctMiddle ?? -1;
        return item[k];
      };
      const diff = val(b, sortBy) - val(a, sortBy);
      if (diff !== 0) return diff;
      return b.attended - a.attended;
    });
  }, [members, scopedMeetings, responses, sortBy]);

  const kpis = useMemo(() => {
    const totalBooks = bookSummaries.length;
    const totalAttendees = bookSummaries.reduce((acc, s) => acc + s.attended, 0);
    const totalUp = bookSummaries.reduce((acc, s) => acc + s.thumbsUp, 0);
    const totalMid = bookSummaries.reduce((acc, s) => acc + s.middleThumb, 0);
    const totalDown = bookSummaries.reduce((acc, s) => acc + s.thumbsDown, 0);
    const totalVotes = totalUp + totalMid + totalDown;
    const avgAttendance = totalBooks > 0 ? totalAttendees / totalBooks : 0;
    const overallPctUp = totalVotes > 0 ? totalUp / totalVotes : null;
    return { totalBooks, avgAttendance, overallPctUp, totalVotes };
  }, [bookSummaries]);

  const highlights = useMemo(() => {
    const withVotes = bookSummaries.filter((s) => s.rated > 0);
    const withAtt = bookSummaries.filter((s) => s.attended > 0);

    const topUp = pickTopTied(
      withVotes,
      (s) => s.pctUp ?? 0,
      (s) => s.thumbsUp
    );
    const topDown = pickTopTied(
      withVotes.filter((s) => s.thumbsDown > 0),
      (s) => s.pctDown ?? 0,
      (s) => s.thumbsDown
    );
    const topMid = pickTopTied(
      withVotes.filter((s) => s.middleThumb > 0),
      (s) => s.pctMiddle ?? 0,
      (s) => s.middleThumb
    );
    const mostAttended = pickTopTied(withAtt, (s) => s.attended);

    const targetMin = effectiveYear === 'ALL' ? 5 : 2;
    const eligible = memberStats.filter((m) => m.rated >= targetMin);
    const actualMin = eligible.length > 0 ? targetMin : 1;
    const pool = eligible.length > 0 ? eligible : memberStats.filter((m) => m.rated > 0);

    const topAttender = pickTopTied(
      memberStats.filter((m) => m.attended > 0),
      (m) => m.attended
    );
    const biggestLover = pickTopTied(
      pool.filter((m) => m.pctUp !== null),
      (m) => m.pctUp ?? 0,
      (m) => m.rated
    );
    const biggestHater = pickTopTied(
      pool.filter((m) => (m.pctDown ?? 0) > 0),
      (m) => m.pctDown ?? 0,
      (m) => m.thumbsDown
    );
    const biggestFence = pickTopTied(
      pool.filter((m) => (m.pctMiddle ?? 0) > 0),
      (m) => m.pctMiddle ?? 0,
      (m) => m.middleThumb
    );

    return {
      topUp,
      topDown,
      topMid,
      mostAttended,
      topAttender,
      biggestLover,
      biggestHater,
      biggestFence,
      actualMin,
    };
  }, [bookSummaries, memberStats, effectiveYear]);

  return (
    <div>
      {/* Year Selector */}
      <div className="filter-strip" role="group" aria-label="Stats timeframe">
        {years.map((y) => (
          <button
            key={y}
            type="button"
            aria-pressed={effectiveYear === y}
            className={`year-pill mono ${effectiveYear === y ? 'active' : ''}`}
            onClick={() => setSelectedYear(y)}
          >
            {y}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={effectiveYear === 'ALL'}
          className={`year-pill ${effectiveYear === 'ALL' ? 'active' : ''}`}
          onClick={() => setSelectedYear('ALL')}
        >
          All-Time
        </button>
      </div>

      {/* KPI Strip */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Books Read</div>
          <div className="kpi-value mono">{kpis.totalBooks}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Avg Attendance</div>
          <div className="kpi-value mono">
            {kpis.totalBooks > 0 ? kpis.avgAttendance.toFixed(1) : '—'}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Overall Thumbs Up</div>
          <div className="kpi-value mono" style={{ color: 'var(--up)' }}>
            {formatPct(kpis.overallPctUp)}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Votes Recorded</div>
          <div className="kpi-value mono">{kpis.totalVotes}</div>
        </div>
      </div>

      {/* Book Highlights */}
      <div className="section-header">
        <h2 className="section-title">
          {effectiveYear === 'ALL' ? 'All-Time' : effectiveYear} Book Highlights
        </h2>
      </div>

      <div className="highlights-grid">
        <div className="highlight-card">
          <span className="highlight-kicker" style={{ color: 'var(--up)' }}>
            <Heart size={12} /> Highest % Thumbs Up
          </span>
          <span className="highlight-title">{joinTitles(highlights.topUp)}</span>
          <span className="highlight-meta mono">
            {highlights.topUp[0]
              ? `${formatPct(highlights.topUp[0].pctUp)} (${highlights.topUp[0].thumbsUp}/${highlights.topUp[0].rated} votes)`
              : 'No rated books'}
          </span>
        </div>

        <div className="highlight-card">
          <span className="highlight-kicker" style={{ color: 'var(--down)' }}>
            <ThumbsDown size={12} /> Highest % Thumbs Down
          </span>
          <span className="highlight-title">{joinTitles(highlights.topDown)}</span>
          <span className="highlight-meta mono">
            {highlights.topDown[0]
              ? `${formatPct(highlights.topDown[0].pctDown)} (${highlights.topDown[0].thumbsDown}/${highlights.topDown[0].rated} votes)`
              : 'No thumbs down recorded'}
          </span>
        </div>

        <div className="highlight-card">
          <span className="highlight-kicker" style={{ color: 'var(--mid)' }}>
            <Minus size={12} /> Most Middle Thumbs
          </span>
          <span className="highlight-title">{joinTitles(highlights.topMid)}</span>
          <span className="highlight-meta mono">
            {highlights.topMid[0]
              ? `${formatPct(highlights.topMid[0].pctMiddle)} (${highlights.topMid[0].middleThumb}/${highlights.topMid[0].rated} votes)`
              : 'No middle thumbs recorded'}
          </span>
        </div>

        <div className="highlight-card">
          <span className="highlight-kicker">
            <Users size={12} /> Best Attended
          </span>
          <span className="highlight-title">{joinTitles(highlights.mostAttended)}</span>
          <span className="highlight-meta mono">
            {highlights.mostAttended[0] ? `${highlights.mostAttended[0].attended} attendees` : '—'}
          </span>
        </div>
      </div>

      {/* Individual Superlatives */}
      {memberStats.length > 0 && (
        <>
          <div className="section-header">
            <h2 className="section-title">
              Member Superlatives ({highlights.actualMin}+ rated for %)
            </h2>
          </div>
          <div className="highlights-grid">
            <div className="highlight-card">
              <span className="highlight-kicker">
                <Award size={12} /> Highest Attendance
              </span>
              <span className="highlight-title">{joinMembers(highlights.topAttender)}</span>
              <span className="highlight-meta mono">
                {highlights.topAttender[0]
                  ? `${highlights.topAttender[0].attended} / ${kpis.totalBooks} meetings`
                  : '—'}
              </span>
            </div>

            <div className="highlight-card">
              <span className="highlight-kicker" style={{ color: 'var(--up)' }}>
                <Heart size={12} /> Biggest Lover
              </span>
              <span className="highlight-title">{joinMembers(highlights.biggestLover)}</span>
              <span className="highlight-meta mono">
                {highlights.biggestLover[0]
                  ? `${formatPct(highlights.biggestLover[0].pctUp)} thumbs up (${highlights.biggestLover[0].thumbsUp}/${highlights.biggestLover[0].rated})`
                  : '—'}
              </span>
            </div>

            <div className="highlight-card">
              <span className="highlight-kicker" style={{ color: 'var(--down)' }}>
                <Flame size={12} /> Biggest Hater
              </span>
              <span className="highlight-title">{joinMembers(highlights.biggestHater)}</span>
              <span className="highlight-meta mono">
                {highlights.biggestHater[0]
                  ? `${formatPct(highlights.biggestHater[0].pctDown)} thumbs down (${highlights.biggestHater[0].thumbsDown}/${highlights.biggestHater[0].rated})`
                  : 'No thumbs down'}
              </span>
            </div>

            <div className="highlight-card">
              <span className="highlight-kicker" style={{ color: 'var(--mid)' }}>
                <Minus size={12} /> Biggest Fence-Sitter
              </span>
              <span className="highlight-title">{joinMembers(highlights.biggestFence)}</span>
              <span className="highlight-meta mono">
                {highlights.biggestFence[0]
                  ? `${formatPct(highlights.biggestFence[0].pctMiddle)} middle (${highlights.biggestFence[0].middleThumb}/${highlights.biggestFence[0].rated})`
                  : 'No middle thumbs'}
              </span>
            </div>
          </div>
        </>
      )}

      {/* Member Leaderboard Table */}
      <div className="section-header">
        <h2 className="section-title">Member Breakdown</h2>
        <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Tap a column to sort</span>
      </div>

      {memberStats.length === 0 ? (
        <div className="empty-state">No member activity recorded for this period yet.</div>
      ) : (
        <div className="table-wrap">
          <table className="stats-table">
            <thead>
              <tr>
                <th>Member</th>
                <SortHeader label="Attended" sortKey="attended" activeSort={sortBy} onSort={setSortBy} />
                <SortHeader label="% 👍" sortKey="pctUp" activeSort={sortBy} onSort={setSortBy} />
                <SortHeader label="% 🤜" sortKey="pctMiddle" activeSort={sortBy} onSort={setSortBy} />
                <SortHeader label="% 👎" sortKey="pctDown" activeSort={sortBy} onSort={setSortBy} />
                <SortHeader label="Picked" sortKey="booksPicked" activeSort={sortBy} onSort={setSortBy} />
                <SortHeader label="Away Read/DNF" sortKey="absentRead" activeSort={sortBy} onSort={setSortBy} />
              </tr>
            </thead>
            <tbody>
              {memberStats.map((s) => (
                <tr key={s.member.member_id}>
                  <td style={{ fontWeight: 500 }}>{s.member.display_name}</td>
                  <td className="num mono">{s.attended}</td>
                  <td className="num mono" style={{ color: s.pctUp !== null ? 'var(--up)' : undefined }}>
                    {formatPct(s.pctUp)}
                  </td>
                  <td className="num mono" style={{ color: s.pctMiddle ? 'var(--mid)' : undefined }}>
                    {formatPct(s.pctMiddle)}
                  </td>
                  <td className="num mono" style={{ color: s.pctDown ? 'var(--down)' : undefined }}>
                    {formatPct(s.pctDown)}
                  </td>
                  <td className="num mono">{s.booksPicked || '—'}</td>
                  <td className="num mono">
                    {s.absentRead || s.absentDnf ? `${s.absentRead} / ${s.absentDnf}` : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
