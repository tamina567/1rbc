/** @OnlyCurrentDoc */
/**
 * One Rule Book Club — Hardened Google Apps Script Web App API
 *
 * Security & Reliability Features:
 * - @OnlyCurrentDoc + appsscript.json restrict OAuth strictly to THIS spreadsheet.
 * - Salted SHA-256 passcode hashing with constant-time digest comparison (with
 *   automatic compatibility for any existing plaintext CLUB_PASSCODE).
 * - POST-only authentication (passcode never sent in GET query strings).
 * - Brute-force throttling via CacheService on failed passcode attempts.
 * - Spreadsheet formula-injection neutralization on all user text fields.
 * - Optimistic concurrency guard (expected_updated_at) to prevent silent overwrites.
 * - Soft-archiving deleted meetings to a "Deleted Archive" tab before removal.
 */

var SHEET_NAMES = {
  MEETINGS: 'Meetings',
  MEMBERS: 'Members',
  RESPONSES: 'Responses',
  DELETED_ARCHIVE: 'Deleted Archive',
};

var LIMITS = {
  MAX_BODY_BYTES: 100000,
  MAX_TITLE: 200,
  MAX_AUTHOR: 200,
  MAX_NOTES: 2000,
  MAX_NAME: 100,
  MAX_SHORT_NAME: 40,
  MAX_RESPONSES: 250,
  MIN_PASSCODE_LENGTH: 10,
  AUTH_FAIL_WINDOW_SEC: 600,
  AUTH_FAIL_MAX: 20,
};

var VALID_ATTENDANCE = { ATTENDED: true, ABSENT: true, UNKNOWN: true };
var VALID_READ_STATUS = { '': true, READ: true, DNF: true, DID_NOT_READ: true, UNKNOWN: true };
var VALID_RATING = { '': true, THUMB_UP: true, MIDDLE_THUMB: true, THUMB_DOWN: true };

/**
 * Adds a menu to the Google Sheet toolbar for managing the club passcode.
 */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Book Club App')
    .addItem('Set Club Passcode', 'promptSetPasscode')
    .addItem('Check Passcode Status', 'showPasscodeStatus')
    .addToUi();
}

function promptSetPasscode() {
  var ui = SpreadsheetApp.getUi();
  var res = ui.prompt(
    'Set Book Club Passcode',
    'Enter a strong shared passcode (at least ' +
      LIMITS.MIN_PASSCODE_LENGTH +
      ' characters, e.g. three random words):',
    ui.ButtonSet.OK_CANCEL
  );
  if (res.getSelectedButton() !== ui.Button.OK) return;
  var code = (res.getResponseText() || '').trim();
  if (code.length < LIMITS.MIN_PASSCODE_LENGTH) {
    ui.alert('Passcode must be at least ' + LIMITS.MIN_PASSCODE_LENGTH + ' characters.');
    return;
  }

  var salt = Utilities.getUuid().replace(/-/g, '');
  var hash = sha256Hex_(salt + ':' + code.normalize('NFC'));
  var props = PropertiesService.getScriptProperties();
  props.setProperties(
    {
      CLUB_PASSCODE_SALT: salt,
      CLUB_PASSCODE_HASH: hash,
    },
    false
  );
  // Remove any legacy plaintext passcode property once hashed
  props.deleteProperty('CLUB_PASSCODE');
  CacheService.getScriptCache().remove('auth_fail_count');
  ui.alert('Passcode saved securely (salted SHA-256)! Share the passcode or magic link with your club.');
}

function showPasscodeStatus() {
  var ui = SpreadsheetApp.getUi();
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('CLUB_PASSCODE_HASH')) {
    ui.alert('Club passcode is configured and stored securely as a salted SHA-256 hash.');
  } else if (props.getProperty('CLUB_PASSCODE')) {
    ui.alert(
      'Club passcode is configured (legacy plaintext). Run "Set Club Passcode" to upgrade it to salted SHA-256.'
    );
  } else {
    ui.alert('No passcode set yet. Use "Book Club App -> Set Club Passcode" first.');
  }
}

/**
 * GET /exec — Does not accept passcodes in URLs (use POST action: "getData").
 */
function doGet() {
  return jsonResponse_({
    ok: false,
    error: 'Use POST requests with action "getData".',
    code: 'METHOD_NOT_ALLOWED',
  });
}

/**
 * POST /exec (Content-Type: text/plain with JSON body to avoid CORS preflight)
 * Supported actions:
 *  - getData:       { action: "getData", code }
 *  - verify:        { action: "verify", code }
 *  - saveMeeting:   { action: "saveMeeting", code, meeting, responses, expected_updated_at }
 *  - deleteMeeting: { action: "deleteMeeting", code, meeting_id }
 *  - addMember:     { action: "addMember", code, display_name, short_name }
 */
function doPost(e) {
  var lock = LockService.getScriptLock();
  var lockAcquired = false;
  try {
    var rawBody = e && e.postData && e.postData.contents ? String(e.postData.contents) : '';
    if (!rawBody || rawBody.length > LIMITS.MAX_BODY_BYTES) {
      return jsonResponse_({ ok: false, error: 'Invalid or oversized request.' });
    }

    var payload;
    try {
      payload = JSON.parse(rawBody);
    } catch (_) {
      return jsonResponse_({ ok: false, error: 'Malformed JSON request.' });
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return jsonResponse_({ ok: false, error: 'Invalid request payload.' });
    }

    var code = typeof payload.code === 'string' ? payload.code.trim() : '';
    var authResult = verifyPasscode_(code);
    if (!authResult.ok) {
      return jsonResponse_({ ok: false, error: authResult.error, code: authResult.code });
    }

    var action = typeof payload.action === 'string' ? payload.action : '';
    if (action === 'verify') {
      return jsonResponse_({ ok: true });
    }

    lock.waitLock(15000);
    lockAcquired = true;

    if (action === 'getData') {
      var data = readAllData_();
      return jsonResponse_({
        ok: true,
        meetings: data.meetings,
        members: data.members,
        responses: data.responses,
        sheetUrl: SpreadsheetApp.getActiveSpreadsheet().getUrl(),
        syncedAt: new Date().toISOString(),
      });
    }

    if (action === 'saveMeeting') {
      var expectedUpdatedAt =
        typeof payload.expected_updated_at === 'string' ? payload.expected_updated_at.trim() : '';
      var result = saveMeeting_(payload.meeting, payload.responses, expectedUpdatedAt);
      if (result.conflict) {
        var latest = readAllData_();
        return jsonResponse_({
          ok: false,
          code: 'CONFLICT',
          error: 'Someone else updated this meeting. Reload the latest version before saving.',
          meetings: latest.meetings,
          members: latest.members,
          responses: latest.responses,
          sheetUrl: SpreadsheetApp.getActiveSpreadsheet().getUrl(),
          syncedAt: new Date().toISOString(),
        });
      }
      return jsonResponse_({
        ok: true,
        meeting: result.meeting,
        responses: result.responses,
        syncedAt: new Date().toISOString(),
      });
    }

    if (action === 'deleteMeeting') {
      var delId = typeof payload.meeting_id === 'string' ? payload.meeting_id.trim() : '';
      deleteMeeting_(delId);
      return jsonResponse_({ ok: true, syncedAt: new Date().toISOString() });
    }

    if (action === 'addMember') {
      var added = addMember_(payload.display_name, payload.short_name);
      return jsonResponse_({
        ok: true,
        member: added.member,
        existed: added.existed,
        syncedAt: new Date().toISOString(),
      });
    }

    return jsonResponse_({ ok: false, error: 'Unknown action.' });
  } catch (err) {
    console.error('Book Club API error:', err);
    var safeMsg =
      err && err.isValidationError && err.message
        ? String(err.message)
        : 'Server error while saving to Google Sheets. Please try again.';
    return jsonResponse_({ ok: false, error: safeMsg });
  } finally {
    if (lockAcquired) {
      try {
        lock.releaseLock();
      } catch (_) {}
    }
  }
}

/* ==================== Auth & Security Helpers ==================== */

function validationError_(msg) {
  var e = new Error(msg);
  e.isValidationError = true;
  return e;
}

function sha256Hex_(input) {
  var bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    input,
    Utilities.Charset.UTF_8
  );
  var out = '';
  for (var i = 0; i < bytes.length; i++) {
    var b = bytes[i] < 0 ? bytes[i] + 256 : bytes[i];
    out += ('0' + b.toString(16)).slice(-2);
  }
  return out;
}

function constantTimeHexEquals_(a, b) {
  // Both inputs are fixed 64-char SHA-256 hex strings
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function verifyPasscode_(provided) {
  var cache = CacheService.getScriptCache();
  var failCount = Number(cache.get('auth_fail_count') || '0');
  if (failCount >= LIMITS.AUTH_FAIL_MAX) {
    return {
      ok: false,
      code: 'RATE_LIMITED',
      error: 'Too many incorrect attempts. Please wait a few minutes and try again.',
    };
  }

  var props = PropertiesService.getScriptProperties();
  var storedHash = props.getProperty('CLUB_PASSCODE_HASH');
  var storedSalt = props.getProperty('CLUB_PASSCODE_SALT');
  var legacyPlain = props.getProperty('CLUB_PASSCODE');

  var normalized = typeof provided === 'string' ? provided.normalize('NFC') : '';
  var matched = false;

  if (storedHash && storedSalt) {
    var candidateHash = sha256Hex_(storedSalt + ':' + normalized);
    matched = constantTimeHexEquals_(candidateHash, storedHash);
  } else if (legacyPlain) {
    // Compare fixed-length SHA-256 digests so even legacy plaintext avoids length timing leaks
    var hProvided = sha256Hex_(normalized);
    var hExpected = sha256Hex_(legacyPlain.normalize('NFC'));
    matched = constantTimeHexEquals_(hProvided, hExpected);
  }

  if (!normalized || !matched) {
    var nextFails = failCount + 1;
    cache.put('auth_fail_count', String(nextFails), LIMITS.AUTH_FAIL_WINDOW_SEC);
    Utilities.sleep(Math.min(2000, 250 * nextFails));
    return { ok: false, code: 'UNAUTHORIZED', error: 'Unauthorized.' };
  }

  if (failCount > 0) {
    cache.remove('auth_fail_count');
  }
  return { ok: true };
}

/**
 * Neutralizes spreadsheet formula injection (=, +, -, @, tab, CR) by prefixing
 * a leading apostrophe so Google Sheets stores the cell as literal text.
 */
function sanitizeCell_(value, maxLen) {
  var s = String(value || '').trim();
  if (maxLen && s.length > maxLen) {
    s = s.slice(0, maxLen);
  }
  if (/^[=+\-@\t\r]/.test(s)) {
    return "'" + s;
  }
  return s;
}

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function getSheet_(name) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(name);
  if (!sheet) throw new Error('Missing required tab: ' + name);
  return sheet;
}

function getLastRowInColA_(sheet) {
  var last = sheet.getLastRow();
  if (last <= 1) return 1;
  var colA = sheet.getRange(1, 1, last, 1).getValues();
  for (var i = colA.length - 1; i >= 1; i--) {
    if (String(colA[i][0] || '').trim() !== '') return i + 1;
  }
  return 1;
}

function inferWrappedYearFromIso_(isoDate) {
  if (isoDate && /^\d{4}-\d{2}/.test(isoDate)) {
    var y = Number(isoDate.slice(0, 4));
    var m = Number(isoDate.slice(5, 7));
    if (y >= 2000 && y <= 2100) {
      return m === 12 ? y + 1 : y;
    }
  }
  var now = new Date();
  return now.getMonth() === 11 ? now.getFullYear() + 1 : now.getFullYear();
}

function formatDateCell_(val, tz) {
  if (val === null || val === undefined || val === '') return '';
  if (Object.prototype.toString.call(val) === '[object Date]' && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, tz, 'yyyy-MM-dd');
  }
  var s = String(val).trim();
  var dmy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dmy) {
    var dd = ('0' + dmy[1]).slice(-2);
    var mm = ('0' + dmy[2]).slice(-2);
    return dmy[3] + '-' + mm + '-' + dd;
  }
  return s;
}

function getValidMemberIdSet_() {
  var memSheet = getSheet_(SHEET_NAMES.MEMBERS);
  var rows = memSheet.getDataRange().getValues();
  var set = {};
  for (var i = 1; i < rows.length; i++) {
    var mid = String(rows[i][0] || '').trim();
    if (mid) set[mid] = true;
  }
  return set;
}

function readAllData_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var tz = ss.getSpreadsheetTimeZone() || 'Australia/Sydney';

  var mSheet = getSheet_(SHEET_NAMES.MEETINGS);
  var mRows = mSheet.getDataRange().getValues();
  var meetings = [];
  for (var i = 1; i < mRows.length; i++) {
    var r = mRows[i];
    var id = String(r[0] || '').trim();
    if (!id) continue;
    var dateStr = formatDateCell_(r[3], tz);
    var yearNum = Number(r[4]) || inferWrappedYearFromIso_(dateStr);
    meetings.push({
      meeting_id: id,
      book_title: String(r[1] || '').trim(),
      author: String(r[2] || '').trim(),
      meeting_date: dateStr,
      wrapped_year: yearNum,
      chosen_by_member_id: String(r[5] || '').trim(),
      updated_at: String(r[6] || '').trim(),
      notes: String(r[9] || '').trim(),
    });
  }

  var memSheet = getSheet_(SHEET_NAMES.MEMBERS);
  var memRows = memSheet.getDataRange().getValues();
  var members = [];
  for (var j = 1; j < memRows.length; j++) {
    var mr = memRows[j];
    var mid = String(mr[0] || '').trim();
    if (!mid) continue;
    members.push({
      member_id: mid,
      display_name: String(mr[1] || '').trim(),
      short_name: String(mr[2] || '').trim(),
      created_at: String(mr[3] || '').trim(),
    });
  }

  var rSheet = getSheet_(SHEET_NAMES.RESPONSES);
  var rRows = rSheet.getDataRange().getValues();
  var responses = [];
  for (var k = 1; k < rRows.length; k++) {
    var rr = rRows[k];
    var rMid = String(rr[0] || '').trim();
    var rMemId = String(rr[1] || '').trim();
    if (!rMid || !rMemId) continue;
    responses.push({
      meeting_id: rMid,
      member_id: rMemId,
      attendance: String(rr[2] || '').trim(),
      read_status: String(rr[3] || '').trim(),
      rating: String(rr[4] || '').trim(),
      updated_at: String(rr[5] || '').trim(),
    });
  }

  return { meetings: meetings, members: members, responses: responses };
}

function slugify_(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function padRow6_(row) {
  var out = [];
  for (var i = 0; i < 6; i++) {
    out.push(i < row.length && row[i] !== undefined ? row[i] : '');
  }
  return out;
}

function saveMeeting_(meetingInput, responsesInput, expectedUpdatedAt) {
  if (!meetingInput || typeof meetingInput !== 'object') {
    throw validationError_('Meeting details are required.');
  }
  var rawTitle = String(meetingInput.book_title || '').trim();
  if (!rawTitle) {
    throw validationError_('Book title is required.');
  }
  if (responsesInput !== undefined && !Array.isArray(responsesInput)) {
    throw validationError_('Responses must be an array.');
  }
  var incomingResponses = Array.isArray(responsesInput) ? responsesInput : [];
  if (incomingResponses.length > LIMITS.MAX_RESPONSES) {
    throw validationError_('Too many responses in one request.');
  }

  var bookTitle = rawTitle.slice(0, LIMITS.MAX_TITLE);
  var author = String(meetingInput.author || '').trim().slice(0, LIMITS.MAX_AUTHOR);
  var notes = String(meetingInput.notes || '').trim().slice(0, LIMITS.MAX_NOTES);
  var meetingDate = String(meetingInput.meeting_date || '').trim();
  if (meetingDate && !/^\d{4}-\d{2}-\d{2}$/.test(meetingDate)) {
    throw validationError_('Date must be in YYYY-MM-DD format.');
  }

  var wrappedYear = Number(meetingInput.wrapped_year);
  if (!wrappedYear || !isFinite(wrappedYear) || wrappedYear < 2000 || wrappedYear > 2100) {
    wrappedYear = inferWrappedYearFromIso_(meetingDate);
  } else {
    wrappedYear = Math.floor(wrappedYear);
  }

  var validMembers = getValidMemberIdSet_();
  var chosenBy = String(meetingInput.chosen_by_member_id || '').trim();
  if (chosenBy && !validMembers[chosenBy]) {
    throw validationError_('Selected picker is not in the member list.');
  }

  var now = new Date().toISOString();
  var meetingId = String(meetingInput.meeting_id || '').trim();
  if (meetingId && !/^[a-z0-9-]+$/i.test(meetingId)) {
    throw validationError_('Invalid meeting_id format.');
  }
  if (!meetingId) {
    var prefix = meetingDate || wrappedYear + '-00-00';
    var slug = slugify_(bookTitle).slice(0, 32) || 'book';
    meetingId = prefix + '-' + slug + '-' + Utilities.getUuid().slice(0, 8);
  }

  var mSheet = getSheet_(SHEET_NAMES.MEETINGS);
  var mData = mSheet.getDataRange().getValues();
  var rowToUpdate = -1;
  var currentUpdatedAt = '';
  for (var i = 1; i < mData.length; i++) {
    if (String(mData[i][0] || '').trim() === meetingId) {
      rowToUpdate = i + 1;
      currentUpdatedAt = String(mData[i][6] || '').trim();
      break;
    }
  }

  // Optimistic concurrency check: block blind overwrites if another member saved meanwhile
  if (rowToUpdate > 0 && expectedUpdatedAt && currentUpdatedAt && currentUpdatedAt !== expectedUpdatedAt) {
    return { conflict: true };
  }

  // Sanitize incoming responses BEFORE mutating either sheet
  var cleanResponses = [];
  var seenMembers = {};
  for (var rIdx = 0; rIdx < incomingResponses.length; rIdx++) {
    var item = incomingResponses[rIdx];
    if (!item || typeof item !== 'object') continue;
    var memId = String(item.member_id || '').trim();
    if (!memId || seenMembers[memId] || !validMembers[memId]) continue;
    seenMembers[memId] = true;

    var att = String(item.attendance || '').trim();
    var readStatus = String(item.read_status || '').trim();
    var rating = String(item.rating || '').trim();

    if (!VALID_ATTENDANCE[att]) continue;
    if (!VALID_READ_STATUS[readStatus]) readStatus = '';
    if (!VALID_RATING[rating]) rating = '';

    // Skip untouched absent rows to keep the Responses tab lean
    if (att === 'ABSENT' && !readStatus && !rating) continue;

    cleanResponses.push({
      meeting_id: meetingId,
      member_id: memId,
      attendance: att,
      read_status: att === 'ATTENDED' ? '' : readStatus,
      rating: att === 'ATTENDED' ? rating : '',
      updated_at: now,
    });
  }

  // Write Meetings row (only columns A:G and J so author_country/gender H:I stay untouched)
  var rowValues = [
    [
      meetingId,
      sanitizeCell_(bookTitle, LIMITS.MAX_TITLE),
      sanitizeCell_(author, LIMITS.MAX_AUTHOR),
      meetingDate,
      wrappedYear,
      chosenBy,
      now,
    ],
  ];
  var targetRow = rowToUpdate > 0 ? rowToUpdate : getLastRowInColA_(mSheet) + 1;
  mSheet.getRange(targetRow, 1, 1, 7).setValues(rowValues);
  mSheet.getRange(targetRow, 10, 1, 1).setValue(sanitizeCell_(notes, LIMITS.MAX_NOTES));

  // Rewrite Responses rows for this meeting_id cleanly (preserving all other meetings)
  var rSheet = getSheet_(SHEET_NAMES.RESPONSES);
  var existingR = rSheet.getDataRange().getValues();
  var keptRows = [];
  for (var k = 1; k < existingR.length; k++) {
    var existingMid = String(existingR[k][0] || '').trim();
    if (existingMid !== '' && existingMid !== meetingId) {
      keptRows.push(padRow6_(existingR[k]));
    }
  }
  for (var c = 0; c < cleanResponses.length; c++) {
    var cr = cleanResponses[c];
    keptRows.push([
      cr.meeting_id,
      cr.member_id,
      cr.attendance,
      cr.read_status,
      cr.rating,
      cr.updated_at,
    ]);
  }

  var prevCount = Math.max(0, existingR.length - 1);
  if (keptRows.length > 0 || prevCount > 0) {
    while (keptRows.length < prevCount) {
      keptRows.push(['', '', '', '', '', '']);
    }
    rSheet.getRange(2, 1, keptRows.length, 6).setValues(keptRows);
  }

  return {
    conflict: false,
    meeting: {
      meeting_id: meetingId,
      book_title: bookTitle,
      author: author,
      meeting_date: meetingDate,
      wrapped_year: wrappedYear,
      chosen_by_member_id: chosenBy,
      updated_at: now,
      notes: notes,
    },
    responses: cleanResponses,
  };
}

function archiveDeletedMeeting_(meetingRow, responseRows) {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var arch = ss.getSheetByName(SHEET_NAMES.DELETED_ARCHIVE);
    if (!arch) {
      arch = ss.insertSheet(SHEET_NAMES.DELETED_ARCHIVE);
      arch.appendRow(['deleted_at', 'meeting_id', 'book_title', 'meeting_date', 'snapshot_json']);
    }
    arch.appendRow([
      new Date().toISOString(),
      String(meetingRow[0] || ''),
      sanitizeCell_(meetingRow[1] || '', LIMITS.MAX_TITLE),
      String(meetingRow[3] || ''),
      JSON.stringify({ meeting: meetingRow, responses: responseRows }).slice(0, 45000),
    ]);
  } catch (err) {
    console.error('Could not write delete archive:', err);
  }
}

function deleteMeeting_(meetingId) {
  if (!meetingId || !/^[a-z0-9-]+$/i.test(meetingId)) {
    throw validationError_('Valid meeting_id is required.');
  }

  var mSheet = getSheet_(SHEET_NAMES.MEETINGS);
  var mData = mSheet.getDataRange().getValues();
  var deletedMeetingRow = null;
  var deleteRowIndices = [];
  for (var i = 1; i < mData.length; i++) {
    if (String(mData[i][0] || '').trim() === meetingId) {
      deletedMeetingRow = mData[i];
      deleteRowIndices.push(i + 1);
    }
  }

  var rSheet = getSheet_(SHEET_NAMES.RESPONSES);
  var rData = rSheet.getDataRange().getValues();
  var keptRows = [];
  var deletedResponses = [];
  for (var k = 1; k < rData.length; k++) {
    var existingMid = String(rData[k][0] || '').trim();
    if (existingMid === meetingId) {
      deletedResponses.push(padRow6_(rData[k]));
    } else if (existingMid !== '') {
      keptRows.push(padRow6_(rData[k]));
    }
  }

  if (deletedMeetingRow) {
    archiveDeletedMeeting_(deletedMeetingRow, deletedResponses);
  }

  for (var d = deleteRowIndices.length - 1; d >= 0; d--) {
    mSheet.deleteRow(deleteRowIndices[d]);
  }

  if (rData.length > 1) {
    while (keptRows.length < rData.length - 1) {
      keptRows.push(['', '', '', '', '', '']);
    }
    rSheet.getRange(2, 1, keptRows.length, 6).setValues(keptRows);
  }
}

function addMember_(displayNameRaw, shortNameRaw) {
  var displayName = String(displayNameRaw || '').trim().slice(0, LIMITS.MAX_NAME);
  if (!displayName) throw validationError_('Member name is required.');
  var shortName = (
    String(shortNameRaw || '').trim() || displayName.split(/\s+/)[0]
  ).slice(0, LIMITS.MAX_SHORT_NAME);

  var memSheet = getSheet_(SHEET_NAMES.MEMBERS);
  var data = memSheet.getDataRange().getValues();

  var lower = displayName.toLowerCase();
  var existingIds = {};
  for (var i = 1; i < data.length; i++) {
    var existingId = String(data[i][0] || '').trim();
    var existingName = String(data[i][1] || '').trim();
    if (existingId) existingIds[existingId] = true;
    if (existingName.toLowerCase() === lower) {
      return {
        existed: true,
        member: {
          member_id: existingId,
          display_name: existingName,
          short_name: String(data[i][2] || '').trim(),
          created_at: String(data[i][3] || '').trim(),
        },
      };
    }
  }

  var baseSlug = slugify_(displayName) || 'member';
  var memberId = baseSlug;
  var suffix = 2;
  while (existingIds[memberId]) {
    memberId = baseSlug + '-' + suffix;
    suffix++;
  }

  var now = new Date().toISOString();
  var nextRow = getLastRowInColA_(memSheet) + 1;
  memSheet
    .getRange(nextRow, 1, 1, 4)
    .setValues([[memberId, sanitizeCell_(displayName, LIMITS.MAX_NAME), sanitizeCell_(shortName, LIMITS.MAX_SHORT_NAME), now]]);

  return {
    existed: false,
    member: {
      member_id: memberId,
      display_name: displayName,
      short_name: shortName,
      created_at: now,
    },
  };
}
