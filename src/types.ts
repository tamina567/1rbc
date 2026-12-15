export type AttendanceStatus = 'ATTENDED' | 'ABSENT' | 'UNKNOWN';
export type ReadStatus = '' | 'READ' | 'DNF' | 'DID_NOT_READ' | 'UNKNOWN';
export type Rating = '' | 'THUMB_UP' | 'MIDDLE_THUMB' | 'THUMB_DOWN';

export interface Meeting {
  meeting_id: string;
  book_title: string;
  author: string;
  meeting_date: string; // YYYY-MM-DD or ''
  wrapped_year: number;
  chosen_by_member_id: string; // member_id or ''
  updated_at: string;
  notes?: string;
  author_country?: string;
  author_gender?: string;
}

export interface Member {
  member_id: string;
  display_name: string;
  short_name: string;
  created_at: string;
}

export interface MemberResponse {
  meeting_id: string;
  member_id: string;
  attendance: AttendanceStatus;
  read_status: ReadStatus;
  rating: Rating;
  updated_at: string;
}

export interface ClubData {
  meetings: Meeting[];
  members: Member[];
  responses: MemberResponse[];
  sheetUrl?: string;
  syncedAt?: string;
}

export interface DraftResponse {
  member_id: string;
  attendance: AttendanceStatus;
  read_status: ReadStatus;
  rating: Rating;
}

export interface MeetingDraft {
  meeting_id?: string;
  book_title: string;
  author: string;
  meeting_date: string;
  wrapped_year: number;
  chosen_by_member_id: string;
  notes?: string;
  expected_updated_at?: string;
}

export type ActiveTab = 'log' | 'history' | 'stats';
export type TextSize = 'normal' | 'large' | 'xl';
