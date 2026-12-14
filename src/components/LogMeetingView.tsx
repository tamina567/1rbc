import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpenCheck,
  CalendarPlus,
  Check,
  Loader2,
  Minus,
  RefreshCw,
  RotateCcw,
  Search,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  UserPlus,
} from 'lucide-react';
import type {
  DraftResponse,
  Meeting,
  MeetingDraft,
  Member,
  MemberResponse,
  Rating,
  ReadStatus,
} from '../types';
import {
  formatDisplayDate,
  formatRelativeTime,
  inferWrappedYear,
  rankMembersByRecentAttendance,
  todayIsoLocal,
  type DefaultMeetingPick,
} from '../utils/stats';

interface LogMeetingViewProps {
  meetings: Meeting[];
  members: Member[];
  responses: MemberResponse[];
  activeMeeting: Meeting | null;
  activeContext: 'default-today' | 'default-upcoming' | 'default-recent' | 'editing-past' | 'new';
  defaultPick: DefaultMeetingPick | null;
  hasReturnScreen: boolean;
  saving: boolean;
  conflictMessage: string | null;
  onSaveMeeting: (draft: MeetingDraft, responses: DraftResponse[]) => Promise<void>;
  onDeleteMeeting: (meetingId: string) => Promise<void>;
  onAddMember: (displayName: string, shortName?: string) => Promise<Member | null>;
  onStartNewMeeting: () => void;
  onCancelEdit: () => void;
  onReloadAfterConflict: () => void;
  onDirtyChange: (dirty: boolean) => void;
}

const AWAY_READ_OPTIONS: Array<{ value: Exclude<ReadStatus, ''>; label: string }> = [
  { value: 'UNKNOWN', label: 'Unknown' },
  { value: 'READ', label: 'Read' },
  { value: 'DNF', label: 'Started / DNF' },
  { value: 'DID_NOT_READ', label: "Didn't read" },
];

function buildInitialState(activeMeeting: Meeting | null, responses: MemberResponse[]) {
  const draftMap: Record<string, DraftResponse> = {};
  const preservedUnknowns: DraftResponse[] = [];

  if (activeMeeting) {
    for (const r of responses) {
      if (r.meeting_id !== activeMeeting.meeting_id) continue;
      if (r.attendance === 'UNKNOWN') {
        preservedUnknowns.push({
          member_id: r.member_id,
          attendance: 'UNKNOWN',
          read_status: '',
          rating: '',
        });
        continue;
      }
      draftMap[r.member_id] = {
        member_id: r.member_id,
        attendance: r.attendance,
        read_status: r.attendance === 'ABSENT' ? r.read_status || 'UNKNOWN' : '',
        rating: r.attendance === 'ATTENDED' ? r.rating : '',
      };
    }
  }

  return { draftMap, preservedUnknowns };
}

export function LogMeetingView({
  meetings,
  members,
  responses,
  activeMeeting,
  activeContext,
  defaultPick,
  hasReturnScreen,
  saving,
  conflictMessage,
  onSaveMeeting,
  onDeleteMeeting,
  onAddMember,
  onStartNewMeeting,
  onCancelEdit,
  onReloadAfterConflict,
  onDirtyChange,
}: LogMeetingViewProps) {
  // Mounted with key={formKey} from App.tsx so background syncs never wipe unsaved edits.
  const initial = useMemo(
    () => buildInitialState(activeMeeting, responses),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const [bookTitle, setBookTitle] = useState(() => activeMeeting?.book_title ?? '');
  const [author, setAuthor] = useState(() => activeMeeting?.author ?? '');
  const [meetingDate, setMeetingDate] = useState(
    () => activeMeeting?.meeting_date ?? todayIsoLocal()
  );
  const [chosenBy, setChosenBy] = useState(() => activeMeeting?.chosen_by_member_id ?? '');
  const [notes, setNotes] = useState(() => activeMeeting?.notes ?? '');

  const [draftMap, setDraftMap] = useState<Record<string, DraftResponse>>(() => initial.draftMap);
  const [preservedUnknowns] = useState<DraftResponse[]>(() => initial.preservedUnknowns);
  const [newlyAddedIds, setNewlyAddedIds] = useState<string[]>([]);
  const [isDirty, setIsDirty] = useState(false);

  const [memberSearch, setMemberSearch] = useState('');
  const [showAddMember, setShowAddMember] = useState(false);
  const [newMemberName, setNewMemberName] = useState('');
  const [addingMember, setAddingMember] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    onDirtyChange(isDirty);
  }, [isDirty, onDirtyChange]);

  const markDirty = () => {
    if (!isDirty) setIsDirty(true);
  };

  // Automated Dec–Nov year. Preserves historical year when editing
  // an existing meeting without changing its date (prevents Dec 2018–2021 drift).
  const wrappedYear = useMemo(() => {
    if (activeMeeting && meetingDate === activeMeeting.meeting_date) {
      return activeMeeting.wrapped_year;
    }
    if (meetingDate) return inferWrappedYear(meetingDate);
    if (activeMeeting) return activeMeeting.wrapped_year;
    return inferWrappedYear(todayIsoLocal());
  }, [meetingDate, activeMeeting]);

  const rankedAllMembers = useMemo(
    () => rankMembersByRecentAttendance(members, meetings, responses, 12),
    [members, meetings, responses]
  );

  // Active roster: members who attended >=1 of the last 12 completed meetings,
  // plus anyone already recorded on the active meeting or newly added this session.
  const activeMembers = useMemo(() => {
    const editedIds = new Set(Object.keys(draftMap));
    const addedSet = new Set(newlyAddedIds);
    return rankedAllMembers.filter(
      ({ member, recentAttended }) =>
        recentAttended > 0 || editedIds.has(member.member_id) || addedSet.has(member.member_id)
    );
  }, [rankedAllMembers, draftMap, newlyAddedIds]);

  const visibleMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    if (!q) return activeMembers;
    return rankedAllMembers.filter(
      ({ member }) =>
        member.display_name.toLowerCase().includes(q) ||
        member.short_name.toLowerCase().includes(q)
    );
  }, [activeMembers, rankedAllMembers, memberSearch]);

  const setEntry = (memberId: string, entry: DraftResponse | null) => {
    markDirty();
    setDraftMap((prev) => {
      const next = { ...prev };
      if (!entry) delete next[memberId];
      else next[memberId] = entry;
      return next;
    });
  };

  const tapThumbDirect = (memberId: string, rating: Exclude<Rating, ''>) => {
    const cur = draftMap[memberId];
    if (cur && cur.attendance === 'ATTENDED' && cur.rating === rating) {
      setEntry(memberId, null);
    } else {
      setEntry(memberId, {
        member_id: memberId,
        attendance: 'ATTENDED',
        read_status: '',
        rating,
      });
    }
  };

  const tapAttendedNoVote = (memberId: string) => {
    const cur = draftMap[memberId];
    if (cur && cur.attendance === 'ATTENDED' && !cur.rating) {
      setEntry(memberId, null);
    } else {
      setEntry(memberId, {
        member_id: memberId,
        attendance: 'ATTENDED',
        read_status: '',
        rating: '',
      });
    }
  };

  const toggleAway = (memberId: string) => {
    const cur = draftMap[memberId];
    if (cur && cur.attendance === 'ABSENT') {
      setEntry(memberId, null);
    } else {
      setEntry(memberId, {
        member_id: memberId,
        attendance: 'ABSENT',
        read_status: 'UNKNOWN',
        rating: '',
      });
    }
  };

  const setAwayReadStatus = (memberId: string, status: Exclude<ReadStatus, ''>) => {
    setEntry(memberId, {
      member_id: memberId,
      attendance: 'ABSENT',
      read_status: status,
      rating: '',
    });
  };

  const tally = useMemo(() => {
    let attended = 0;
    let up = 0;
    let mid = 0;
    let down = 0;
    let awayRead = 0;
    let awayDnf = 0;

    for (const r of Object.values(draftMap)) {
      if (r.attendance === 'ATTENDED') {
        attended++;
        if (r.rating === 'THUMB_UP') up++;
        else if (r.rating === 'MIDDLE_THUMB') mid++;
        else if (r.rating === 'THUMB_DOWN') down++;
      } else if (r.attendance === 'ABSENT') {
        if (r.read_status === 'READ') awayRead++;
        else if (r.read_status === 'DNF') awayDnf++;
      }
    }
    return { attended, up, mid, down, awayRead, awayDnf };
  }, [draftMap]);

  const savedAttendeeCount = useMemo(() => {
    if (!activeMeeting) return 0;
    return responses.filter(
      (r) => r.meeting_id === activeMeeting.meeting_id && r.attendance === 'ATTENDED'
    ).length;
  }, [activeMeeting, responses]);

  const handleAddPerson = async () => {
    const name = newMemberName.trim();
    if (!name) return;
    setAddingMember(true);
    try {
      const added = await onAddMember(name);
      if (added) {
        setNewlyAddedIds((prev) =>
          prev.includes(added.member_id) ? prev : [...prev, added.member_id]
        );
        setEntry(added.member_id, {
          member_id: added.member_id,
          attendance: 'ATTENDED',
          read_status: '',
          rating: '',
        });
        setNewMemberName('');
        setShowAddMember(false);
        setMemberSearch('');
      }
    } finally {
      setAddingMember(false);
    }
  };

  const handleSubmit = async () => {
    if (!bookTitle.trim()) return;
    const draft: MeetingDraft = {
      meeting_id: activeMeeting?.meeting_id,
      book_title: bookTitle.trim(),
      author: author.trim(),
      meeting_date: meetingDate.trim(),
      wrapped_year: wrappedYear,
      chosen_by_member_id: chosenBy,
      notes: notes.trim(),
      expected_updated_at: activeMeeting?.updated_at,
    };

    // Preserve any untouched historical UNKNOWN attendance rows so editing never deletes them
    const touchedIds = new Set(Object.keys(draftMap));
    const untouchedUnknowns = preservedUnknowns.filter((u) => !touchedIds.has(u.member_id));
    const payloadResponses = [...Object.values(draftMap), ...untouchedUnknowns];

    await onSaveMeeting(draft, payloadResponses);
  };

  const handleClearNewForm = () => {
    setBookTitle('');
    setAuthor('');
    setMeetingDate(todayIsoLocal());
    setChosenBy('');
    setNotes('');
    setDraftMap({});
    setNewlyAddedIds([]);
    setIsDirty(false);
  };

  const statusKicker = useMemo(() => {
    if (!activeMeeting) return null;
    if (activeContext === 'default-today') return 'Tonight';
    if (activeContext === 'default-upcoming')
      return `Upcoming · ${formatDisplayDate(activeMeeting.meeting_date)}`;
    if (activeContext === 'default-recent')
      return `Recent · ${formatDisplayDate(activeMeeting.meeting_date)}`;
    return 'Editing past night';
  }, [activeMeeting, activeContext]);

  const savedMeta = useMemo(() => {
    if (!activeMeeting) return '';
    const rel = formatRelativeTime(activeMeeting.updated_at);
    if (savedAttendeeCount > 0) {
      return `${savedAttendeeCount} logged${rel ? ` · ${rel}` : ''}`;
    }
    return rel ? `Not logged yet · ${rel}` : 'Not logged yet';
  }, [activeMeeting, savedAttendeeCount]);

  // Show a clear Cancel button whenever editing from another screen, creating a new night
  // while an active/upcoming night exists, or when there are unsaved changes.
  const isEditingFromOtherScreen = hasReturnScreen || activeContext === 'editing-past';
  const showCancelButton =
    isEditingFromOtherScreen || (activeContext === 'new' && Boolean(defaultPick)) || isDirty;

  return (
    <div>
      {/* Conflict Guard Banner */}
      {conflictMessage && (
        <div className="conflict-banner" role="alert">
          <div className="conflict-banner-text">
            <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{conflictMessage}</span>
          </div>
          <button
            id="reload-conflict-btn"
            type="button"
            className="btn btn-sm"
            onClick={onReloadAfterConflict}
            style={{ background: 'var(--bg-elevated)' }}
          >
            <RefreshCw size={12.5} />
            Reload latest
          </button>
        </div>
      )}

      {/* Minimal Active/Pre-loaded Status Bar */}
      {activeMeeting ? (
        <div className="active-status-bar">
          <div className="active-status-info">
            <span
              className={`status-pill ${
                activeContext === 'default-today'
                  ? 'today'
                  : activeContext === 'default-upcoming'
                    ? 'upcoming'
                    : ''
              }`}
            >
              {statusKicker}
            </span>
            <span className="active-status-meta mono">{savedMeta}</span>
          </div>
          {isEditingFromOtherScreen ? (
            <button
              id="cancel-edit-top-btn"
              type="button"
              className="btn btn-sm"
              onClick={onCancelEdit}
            >
              Cancel
            </button>
          ) : (
            <button
              id="new-night-btn"
              type="button"
              className="btn btn-sm"
              onClick={onStartNewMeeting}
            >
              <CalendarPlus size={13} />
              New Night
            </button>
          )}
        </div>
      ) : (
        defaultPick && (
          <div className="active-status-bar">
            <span className="active-status-meta">New book club night</span>
            <button
              id="cancel-new-top-btn"
              type="button"
              className="btn btn-sm"
              onClick={onCancelEdit}
            >
              Cancel
            </button>
          </div>
        )
      )}

      {/* Book Metadata Panel */}
      <section className="panel" aria-label="Book details">
        <div className="section-header" style={{ marginBottom: 12 }}>
          <h2 className="section-title">
            {activeMeeting ? 'Meeting Details' : 'New Book Club Night'}
          </h2>
          {!activeMeeting && (bookTitle || notes || Object.keys(draftMap).length > 0) && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={handleClearNewForm}>
              <RotateCcw size={12} />
              Reset
            </button>
          )}
        </div>

        <div className="form-grid">
          <div className="field">
            <label className="field-label" htmlFor="book-title-input">
              Book Title *
            </label>
            <input
              id="book-title-input"
              type="text"
              className="input"
              placeholder="e.g. I Want Everything"
              value={bookTitle}
              onChange={(e) => {
                markDirty();
                setBookTitle(e.target.value);
              }}
            />
          </div>

          <div className="field">
            <label className="field-label" htmlFor="book-author-input">
              Author
            </label>
            <input
              id="book-author-input"
              type="text"
              className="input"
              placeholder="e.g. Dominic Amerena"
              value={author}
              onChange={(e) => {
                markDirty();
                setAuthor(e.target.value);
              }}
            />
          </div>

          <div className="field">
            <label className="field-label" htmlFor="meeting-date-input">
              <span>Date</span>
              <span className="wrapped-auto-pill mono" title="Dec–Nov book club year (automatic)">
                {wrappedYear}
              </span>
            </label>
            <input
              id="meeting-date-input"
              type="date"
              className="input mono"
              value={meetingDate}
              onChange={(e) => {
                markDirty();
                setMeetingDate(e.target.value);
              }}
            />
          </div>

          <div className="field">
            <label className="field-label" htmlFor="chosen-by-select">
              Chosen By
            </label>
            <select
              id="chosen-by-select"
              className="select"
              value={chosenBy}
              onChange={(e) => {
                markDirty();
                setChosenBy(e.target.value);
              }}
            >
              <option value="">— Unknown / Group —</option>
              {activeMembers.map(({ member }) => (
                <option key={member.member_id} value={member.member_id}>
                  {member.display_name}
                </option>
              ))}
              {rankedAllMembers
                .filter(
                  ({ member }) => !activeMembers.some((a) => a.member.member_id === member.member_id)
                )
                .map(({ member }) => (
                  <option key={member.member_id} value={member.member_id}>
                    {member.display_name}
                  </option>
                ))}
            </select>
          </div>

          <div className="field span-2">
            <label className="field-label" htmlFor="meeting-notes-input">
              <span>Notes</span>
              <span className="field-hint">Optional · comments from the night</span>
            </label>
            <textarea
              id="meeting-notes-input"
              className="textarea"
              rows={3}
              maxLength={2000}
              placeholder="Hot takes, standout quotes, or how opinions changed during discussion…"
              value={notes}
              onChange={(e) => {
                markDirty();
                setNotes(e.target.value);
              }}
            />
          </div>
        </div>
      </section>

      {/* Sticky Live Tally Strip */}
      <div className="tally-bar" aria-live="polite">
        <div className="tally-pills">
          <span className="tally-item mono">
            <strong>{tally.attended}</strong> attended
          </span>
          <span className="tally-item up mono">
            <ThumbsUp size={13} /> {tally.up}
          </span>
          <span className="tally-item mid mono">
            <Minus size={13} /> {tally.mid}
          </span>
          <span className="tally-item down mono">
            <ThumbsDown size={13} /> {tally.down}
          </span>
        </div>
        {(tally.awayRead > 0 || tally.awayDnf > 0) && (
          <span className="tally-item muted mono" style={{ fontSize: 12 }}>
            <BookOpenCheck size={13} />
            {tally.awayRead > 0 ? `${tally.awayRead} read` : ''}
            {tally.awayRead > 0 && tally.awayDnf > 0 ? ' · ' : ''}
            {tally.awayDnf > 0 ? `${tally.awayDnf} DNF` : ''} (away)
          </span>
        )}
      </div>

      {/* Member Checklist Controls */}
      <div className="section-header" style={{ marginTop: 14 }}>
        <h2 className="section-title">Attendance &amp; Ratings</h2>
        <button
          id="toggle-add-person-btn"
          type="button"
          className="btn btn-sm"
          onClick={() => setShowAddMember((v) => !v)}
        >
          <UserPlus size={13} />
          Add person
        </button>
      </div>

      <p className="roster-hint">
        Tap a thumb to mark attended &amp; rated in one tap, or tap <strong>Away</strong> to record
        read status.
      </p>

      {showAddMember && (
        <div className="inline-add-box">
          <input
            id="new-member-input"
            type="text"
            className="input"
            placeholder="Full name (e.g. Alex Chen)"
            value={newMemberName}
            onChange={(e) => setNewMemberName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleAddPerson();
              }
            }}
            autoFocus
          />
          <button
            id="confirm-add-person-btn"
            type="button"
            className="btn btn-primary btn-sm"
            disabled={addingMember || !newMemberName.trim()}
            onClick={() => void handleAddPerson()}
          >
            {addingMember ? 'Adding…' : 'Add person'}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setShowAddMember(false)}
          >
            Cancel
          </button>
        </div>
      )}

      <div className="roster-toolbar">
        <div className="search-wrap">
          <Search size={14} className="search-icon" />
          <input
            id="member-search-input"
            type="search"
            className="input search-input"
            placeholder="Search active or past members…"
            value={memberSearch}
            onChange={(e) => setMemberSearch(e.target.value)}
          />
        </div>
      </div>

      {/* Option 2: Direct 1-Tap Thumbs + Away */}
      <div className="member-list" role="list">
        {visibleMembers.map(({ member }) => {
          const entry = draftMap[member.member_id];
          const isAttended = entry?.attendance === 'ATTENDED';
          const isAway = entry?.attendance === 'ABSENT';
          const rating = isAttended ? entry.rating : '';
          const awayRead = isAway ? entry.read_status || 'UNKNOWN' : '';

          return (
            <div
              key={member.member_id}
              className={`member-row ${isAttended ? 'attended' : ''} ${isAway ? 'away' : ''}`}
              role="listitem"
            >
              <div className="member-row-main">
                <button
                  type="button"
                  className="member-name-btn"
                  onClick={() => tapAttendedNoVote(member.member_id)}
                  aria-pressed={isAttended && !rating}
                  title="Tap name to mark attended without a rating"
                >
                  <span className={`member-name ${isAway ? 'is-away' : ''}`}>
                    {member.display_name}
                  </span>
                  {isAttended && !rating && (
                    <span
                      className="attended-dot"
                      title="Attended (no rating)"
                      aria-label="Attended without rating"
                    >
                      <Check size={11} strokeWidth={3} />
                    </span>
                  )}
                </button>

                <div
                  className="thumb-group"
                  role="group"
                  aria-label={`Attendance and rating for ${member.display_name}`}
                >
                  <button
                    type="button"
                    className={`thumb-btn ${rating === 'THUMB_UP' ? 'active-up' : ''}`}
                    onClick={() => tapThumbDirect(member.member_id, 'THUMB_UP')}
                    title="Attended — Thumbs Up"
                    aria-label={`Thumbs up for ${member.display_name}`}
                    aria-pressed={rating === 'THUMB_UP'}
                  >
                    <ThumbsUp size={15} />
                  </button>
                  <button
                    type="button"
                    className={`thumb-btn ${rating === 'MIDDLE_THUMB' ? 'active-mid' : ''}`}
                    onClick={() => tapThumbDirect(member.member_id, 'MIDDLE_THUMB')}
                    title="Attended — Middle Thumb"
                    aria-label={`Middle thumb for ${member.display_name}`}
                    aria-pressed={rating === 'MIDDLE_THUMB'}
                  >
                    <Minus size={15} />
                  </button>
                  <button
                    type="button"
                    className={`thumb-btn ${rating === 'THUMB_DOWN' ? 'active-down' : ''}`}
                    onClick={() => tapThumbDirect(member.member_id, 'THUMB_DOWN')}
                    title="Attended — Thumbs Down"
                    aria-label={`Thumbs down for ${member.display_name}`}
                    aria-pressed={rating === 'THUMB_DOWN'}
                  >
                    <ThumbsDown size={15} />
                  </button>
                  <button
                    type="button"
                    className={`away-btn ${isAway ? 'active' : ''}`}
                    onClick={() => toggleAway(member.member_id)}
                    aria-pressed={isAway}
                  >
                    Away
                  </button>
                </div>
              </div>

              {isAway && (
                <div className="away-tray">
                  <span className="away-tray-label">Read?</span>
                  <div
                    className="chip-row"
                    role="radiogroup"
                    aria-label={`Read status for ${member.display_name}`}
                  >
                    {AWAY_READ_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        aria-checked={awayRead === opt.value}
                        className={`chip ${awayRead === opt.value ? 'selected' : ''}`}
                        onClick={() => setAwayReadStatus(member.member_id, opt.value)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {visibleMembers.length === 0 && (
          <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
            No member matches “{memberSearch}”. Use <strong>+ Add person</strong> above to add them.
          </div>
        )}
      </div>

      {/* Delete option when editing an existing meeting */}
      {activeMeeting && (
        <div style={{ marginTop: 18, display: 'flex', justifyContent: 'flex-end' }}>
          {!confirmDelete ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ color: 'var(--down)' }}
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 size={13} />
              Delete this meeting
            </button>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 12.5, color: 'var(--down)' }}>Archive &amp; remove?</span>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                disabled={saving}
                onClick={() => void onDeleteMeeting(activeMeeting.meeting_id)}
              >
                Confirm delete
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setConfirmDelete(false)}
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      )}

      {/* Sticky Save Footer */}
      <div className="save-footer">
        <div className="save-footer-inner">
          <div className="save-footer-summary">
            {bookTitle.trim() ? (
              <>
                <strong style={{ color: 'var(--text)' }}>{bookTitle.trim()}</strong>
                <span className="mono"> · {tally.attended} attended</span>
              </>
            ) : (
              <span>Enter a book title to save</span>
            )}
          </div>
          <div className="footer-actions">
            {showCancelButton && (
              <button
                id="cancel-edit-btn"
                type="button"
                className="btn"
                disabled={saving}
                onClick={onCancelEdit}
              >
                Cancel
              </button>
            )}
            <button
              id="save-meeting-btn"
              type="button"
              className="btn btn-primary"
              disabled={saving || !bookTitle.trim()}
              onClick={() => void handleSubmit()}
            >
              {saving ? (
                <>
                  <Loader2 size={15} className="spin" />
                  Saving…
                </>
              ) : activeMeeting ? (
                'Save Changes'
              ) : (
                'Save Night'
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
