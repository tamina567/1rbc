import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Edit3,
  MessageSquareText,
  Minus,
  Search,
  ThumbsDown,
  ThumbsUp,
  Users,
} from 'lucide-react';
import type { Meeting, Member, MemberResponse } from '../types';
import {
  formatDisplayDate,
  formatPct,
  isUpcomingUnattended,
  sortMeetingsNewestFirst,
  summarizeMeeting,
  todayIsoLocal,
} from '../utils/stats';

interface HistoryViewProps {
  meetings: Meeting[];
  members: Member[];
  responses: MemberResponse[];
  onEditMeeting: (meeting: Meeting) => void;
}

export function HistoryView({
  meetings,
  members,
  responses,
  onEditMeeting,
}: HistoryViewProps) {
  const [selectedYear, setSelectedYear] = useState<number | 'ALL'>('ALL');
  const [query, setQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const todayIso = todayIsoLocal();

  const memberMap = useMemo(() => {
    const map = new Map<string, Member>();
    for (const m of members) map.set(m.member_id, m);
    return map;
  }, [members]);

  const responsesByMeeting = useMemo(() => {
    const map = new Map<string, MemberResponse[]>();
    for (const r of responses) {
      const list = map.get(r.meeting_id) ?? [];
      list.push(r);
      map.set(r.meeting_id, list);
    }
    return map;
  }, [responses]);

  const years = useMemo(() => {
    const set = new Set<number>();
    for (const m of meetings) set.add(m.wrapped_year);
    return Array.from(set).sort((a, b) => b - a);
  }, [meetings]);

  // Guard against a deleted year staying selected
  const effectiveYear: number | 'ALL' =
    selectedYear === 'ALL' || years.includes(selectedYear) ? selectedYear : 'ALL';

  const filteredSummaries = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sortMeetingsNewestFirst(meetings)
      .filter((m) => {
        if (effectiveYear !== 'ALL' && m.wrapped_year !== effectiveYear) return false;
        if (!q) return true;
        const picker = m.chosen_by_member_id
          ? memberMap.get(m.chosen_by_member_id)?.display_name.toLowerCase() ?? ''
          : '';
        return (
          m.book_title.toLowerCase().includes(q) ||
          m.author.toLowerCase().includes(q) ||
          (m.notes || '').toLowerCase().includes(q) ||
          picker.includes(q) ||
          String(m.wrapped_year).includes(q)
        );
      })
      .map((m) => summarizeMeeting(m, responsesByMeeting.get(m.meeting_id) ?? []));
  }, [meetings, effectiveYear, query, memberMap, responsesByMeeting]);

  const grouped = useMemo(() => {
    const map = new Map<number, typeof filteredSummaries>();
    for (const s of filteredSummaries) {
      const list = map.get(s.meeting.wrapped_year) ?? [];
      list.push(s);
      map.set(s.meeting.wrapped_year, list);
    }
    return Array.from(map.entries()).sort((a, b) => b[0] - a[0]);
  }, [filteredSummaries]);

  return (
    <div>
      <div className="roster-toolbar">
        <div className="search-wrap">
          <Search size={14} className="search-icon" />
          <input
            id="history-search-input"
            type="search"
            className="input search-input"
            placeholder="Search books, authors, or who picked…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      <div className="filter-strip" role="group" aria-label="Filter by year">
        <button
          type="button"
          aria-pressed={effectiveYear === 'ALL'}
          className={`year-pill ${effectiveYear === 'ALL' ? 'active' : ''}`}
          onClick={() => setSelectedYear('ALL')}
        >
          All ({meetings.length})
        </button>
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
      </div>

      {grouped.length === 0 ? (
        <div className="empty-state">No meetings match your filter.</div>
      ) : (
        grouped.map(([year, items]) => (
          <section key={year} className="year-group">
            <h2 className="year-group-title">
              <span className="mono">{year}</span>
              <span>
                {items.length} {items.length === 1 ? 'book' : 'books'}
              </span>
            </h2>

            <div className="book-list">
              {items.map((summary) => {
                const { meeting } = summary;
                const isOpen = expandedId === meeting.meeting_id;
                const picker = meeting.chosen_by_member_id
                  ? memberMap.get(meeting.chosen_by_member_id)
                  : undefined;
                const mResponses = responsesByMeeting.get(meeting.meeting_id) ?? [];
                const isUpcoming = isUpcomingUnattended(meeting, mResponses, todayIso);

                const attendedList = mResponses
                  .filter((r) => r.attendance === 'ATTENDED')
                  .sort((a, b) => {
                    const order = { THUMB_UP: 0, MIDDLE_THUMB: 1, THUMB_DOWN: 2, '': 3 };
                    return order[a.rating] - order[b.rating];
                  });
                const absentWithNote = mResponses.filter(
                  (r) =>
                    r.attendance === 'ABSENT' &&
                    (r.read_status === 'READ' ||
                      r.read_status === 'DNF' ||
                      r.read_status === 'DID_NOT_READ')
                );

                return (
                  <article key={meeting.meeting_id} className="book-row">
                    <button
                      type="button"
                      className="book-row-summary"
                      onClick={() => setExpandedId(isOpen ? null : meeting.meeting_id)}
                      aria-expanded={isOpen}
                    >
                      <div className="book-meta">
                        <div className="book-title">{meeting.book_title}</div>
                        <div className="book-sub">
                          {meeting.author && <span>{meeting.author}</span>}
                          <span className="mono" style={{ color: 'var(--text-muted)' }}>
                            {formatDisplayDate(meeting.meeting_date)}
                          </span>
                          {picker && (
                            <span className="status-dot-tag">
                              Picked by {picker.short_name || picker.display_name}
                            </span>
                          )}
                          {meeting.notes && (
                            <span
                              className="status-dot-tag"
                              title="Has meeting notes"
                              style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}
                            >
                              <MessageSquareText size={10.5} />
                              Notes
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="book-right">
                        {isUpcoming ? (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span className="status-pill upcoming">Upcoming</span>
                            {isOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                          </div>
                        ) : (
                          <>
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 8,
                                fontSize: 12.5,
                                color: 'var(--text-secondary)',
                              }}
                            >
                              <span
                                className="mono"
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                                title="Attendees"
                              >
                                <Users size={12} />
                                {summary.attended}
                              </span>
                              <span
                                className="mono"
                                style={{
                                  fontWeight: 600,
                                  color:
                                    summary.pctUp !== null && summary.pctUp >= 0.7
                                      ? 'var(--up)'
                                      : summary.pctDown !== null && summary.pctDown >= 0.4
                                        ? 'var(--down)'
                                        : 'var(--text)',
                                }}
                              >
                                {formatPct(summary.pctUp)} 👍
                              </span>
                              {isOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                            </div>

                            <div
                              className="vote-bar"
                              aria-label={`${summary.thumbsUp} up, ${summary.middleThumb} middle, ${summary.thumbsDown} down`}
                            >
                              {summary.thumbsUp > 0 && (
                                <span
                                  className="vote-bar-seg vote-bar-up"
                                  style={{ flex: summary.thumbsUp }}
                                />
                              )}
                              {summary.middleThumb > 0 && (
                                <span
                                  className="vote-bar-seg vote-bar-mid"
                                  style={{ flex: summary.middleThumb }}
                                />
                              )}
                              {summary.thumbsDown > 0 && (
                                <span
                                  className="vote-bar-seg vote-bar-down"
                                  style={{ flex: summary.thumbsDown }}
                                />
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    </button>

                    {isOpen && (
                      <div className="book-detail">
                        <div className="detail-actions">
                          <span style={{ fontSize: 12, color: 'var(--text-muted)' }} className="mono">
                            {isUpcoming
                              ? 'Scheduled ahead — not logged yet'
                              : `${summary.thumbsUp} up · ${summary.middleThumb} mid · ${summary.thumbsDown} down${
                                  summary.noRatingAttended > 0
                                    ? ` · ${summary.noRatingAttended} no rating`
                                    : ''
                                }`}
                          </span>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => onEditMeeting(meeting)}
                          >
                            <Edit3 size={12.5} />
                            {isUpcoming ? 'Log / Edit' : 'Edit night'}
                          </button>
                        </div>

                        {!isUpcoming && (
                          <div className="detail-chips">
                            {attendedList.map((r) => {
                              const mem = memberMap.get(r.member_id);
                              const name = mem?.short_name || mem?.display_name || r.member_id;
                              const cls =
                                r.rating === 'THUMB_UP'
                                  ? 'up'
                                  : r.rating === 'MIDDLE_THUMB'
                                    ? 'mid'
                                    : r.rating === 'THUMB_DOWN'
                                      ? 'down'
                                      : '';
                              return (
                                <span key={r.member_id} className={`vote-chip ${cls}`}>
                                  {r.rating === 'THUMB_UP' && <ThumbsUp size={11} />}
                                  {r.rating === 'MIDDLE_THUMB' && <Minus size={11} />}
                                  {r.rating === 'THUMB_DOWN' && <ThumbsDown size={11} />}
                                  {name}
                                </span>
                              );
                            })}
                            {attendedList.length === 0 && (
                              <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                                No attendees recorded yet.
                              </span>
                            )}
                          </div>
                        )}

                        {absentWithNote.length > 0 && (
                          <div style={{ marginTop: 10 }}>
                            <div
                              style={{
                                fontSize: 11,
                                fontWeight: 600,
                                textTransform: 'uppercase',
                                letterSpacing: '0.04em',
                                color: 'var(--text-muted)',
                                marginBottom: 6,
                              }}
                            >
                              Away · Reading status
                            </div>
                            <div className="detail-chips">
                              {absentWithNote.map((r) => {
                                const mem = memberMap.get(r.member_id);
                                const name = mem?.short_name || mem?.display_name || r.member_id;
                                const label =
                                  r.read_status === 'READ'
                                    ? 'Read'
                                    : r.read_status === 'DNF'
                                      ? 'DNF'
                                      : r.read_status === 'DID_NOT_READ'
                                        ? "Didn't read"
                                        : '';
                                return (
                                  <span key={r.member_id} className="vote-chip absent">
                                    {name}
                                    {label ? ` · ${label}` : ''}
                                  </span>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {meeting.notes && (
                          <div className="meeting-note-box">
                            <div className="meeting-note-label">
                              <MessageSquareText size={11} />
                              Notes from the night
                            </div>
                            {meeting.notes}
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
