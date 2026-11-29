/**
 * IEEE CS SEU Student Branch Chapter — Member Verification & Claim Portal
 * Production-Hardened Google Apps Script Backend API (Code.gs)
 *
 * Security Features:
 *   1. No hardcoded admin password — salted SHA-256 hash stored in ScriptProperties.
 *   2. Short-lived random Admin Session Tokens (30-min TTL in CacheService) + explicit Logout.
 *   3. Brute-force lockout on Admin Login (5 failed attempts -> 15-min lockout).
 *   4. Per-ID verification throttling & anti-spam rate limiting on claims/updates.
 *   5. Spreadsheet Formula Injection neutralization (=, +, -, @) + strict input length caps.
 *   6. Strict Two-Factor row-level isolation (IEEE Member ID + Phone OR Email).
 *   7. Automatic Security_Audit_Log tab for all admin & security events.
 *   8. LockService concurrency protection on all write operations.
 */

const CONFIG = {
  MAIN_SHEET_NAME: 'Sheet1',
  CLAIMS_SHEET_NAME: 'Pending_Claims',
  UPDATES_SHEET_NAME: 'Update_Requests',
  AUDIT_SHEET_NAME: 'Security_Audit_Log',
  LOCK_TIMEOUT_MS: 20000,
  TIMEZONE: 'Asia/Dhaka',

  // Security & Rate-Limit Settings
  ADMIN_SESSION_TTL_SEC: 1800,     // 30 minutes
  ADMIN_MAX_FAILED_ATTEMPTS: 5,    // Lock after 5 wrong passcodes
  ADMIN_LOCKOUT_TTL_SEC: 900,      // 15-minute lockout
  VERIFY_MAX_FAILS_PER_ID: 10,     // Max failed 2FA attempts per IEEE ID per window
  VERIFY_WINDOW_SEC: 600,          // 10-minute window
  SUBMIT_COOLDOWN_SEC: 60,         // 1 submission per IEEE ID per 60s

  // Salted SHA-256 fallback hash (overridden if initializeAdminPasscode() is run)
  DEFAULT_ADMIN_SALT: '5ada92a8f253ae5d07527a1d6ce45fc7',
  DEFAULT_ADMIN_HASH: '8d9c55a72b1d6da99eb629389093dbc83dccb86dd3b0fbbb49ada9f3c7d567af'
};

// Exact 15 columns of Sheet1
const MAIN_HEADERS = [
  'Name',
  'SEU Student ID',
  'Department',
  'Batch',
  'Contact Number',
  'Email Address',
  'IEEE Member ID',
  'IEEE CS',
  'New/Renew',
  'Membership Year',
  'Reference(Sir)',
  'IEEE Membership Card ',
  'IEEE Certificate',
  'IEEE CS Certificate',
  'Referred By'
];

const CLAIMS_HEADERS = [
  'Claim ID',
  'Timestamp',
  'Name',
  'SEU Student ID',
  'Department',
  'Batch',
  'Contact Number',
  'Email Address',
  'IEEE Member ID',
  'IEEE CS',
  'New/Renew',
  'Membership Year',
  'Reference(Sir)',
  'Referred By',
  'Proof Link / Notes',
  'Status'
];

const UPDATES_HEADERS = [
  'Request ID',
  'Timestamp',
  'IEEE Member ID',
  'Current Name',
  'Requested Name',
  'Requested SEU ID',
  'Requested Department',
  'Requested Batch',
  'Requested Phone',
  'Requested Email',
  'Reason / Notes',
  'Status'
];

const AUDIT_HEADERS = [
  'Timestamp',
  'Event',
  'Actor',
  'Target',
  'Details'
];

/* ============================================================================
 * ONE-TIME SETUP FUNCTIONS (Run from Apps Script Editor)
 * ============================================================================ */

/**
 * 1. Run this once from the Apps Script Editor to create missing tabs.
 */
function setupSheets() {
  ensureSheetsExist();
}

/**
 * 2. Run this ONCE from the Apps Script Editor to set your strong Admin Passcode.
 *    Replace 'CHANGE_ME_STRONG_PASSCODE' with your real private password,
 *    click Run, and then erase the password from this file before saving!
 */
function initializeAdminPasscode() {
  const NEW_PASSCODE = 'CHANGE_ME_STRONG_PASSCODE';
  if (!NEW_PASSCODE || NEW_PASSCODE === 'CHANGE_ME_STRONG_PASSCODE' || NEW_PASSCODE.length < 8) {
    throw new Error('Please replace CHANGE_ME_STRONG_PASSCODE with a strong passcode (at least 8 characters) and run again.');
  }
  setAdminPasscodeInternal(NEW_PASSCODE);
  Logger.log('Admin passcode hash stored securely in Script Properties. Now remove the plain passcode from initializeAdminPasscode() and save.');
}

function setAdminPasscodeInternal(plainPasscode) {
  const salt = Utilities.getUuid().replace(/-/g, '');
  const hash = sha256Hex(salt + ':' + String(plainPasscode));
  const props = PropertiesService.getScriptProperties();
  props.setProperty('ADMIN_PASS_SALT', salt);
  props.setProperty('ADMIN_PASS_HASH', hash);
  logAuditEvent('ADMIN_PASSCODE_SET', 'Owner', 'System', 'Admin passcode hash updated in ScriptProperties.');
}

/**
 * 3. Run this from the Apps Script Editor if Admin Login is locked after 5 failed attempts.
 */
function unlockAdminLogin() {
  const cache = CacheService.getScriptCache();
  cache.remove('admin_lockout');
  cache.remove('admin_fail_count');
  logAuditEvent('ADMIN_UNLOCKED_MANUALLY', 'Owner', 'AdminPanel', 'Lockout cleared manually.');
}

/* ============================================================================
 * HTTP ENTRY POINTS
 * ============================================================================ */

function doGet(e) {
  try {
    ensureSheetsExist();
    const action = (e && e.parameter && e.parameter.action) ? String(e.parameter.action).trim() : 'ping';
    if (action === 'ping') {
      return jsonResponse({
        ok: true,
        service: 'IEEE CS SEU Verification & Claim API',
        status: 'online',
        timestamp: formatTimestamp(new Date())
      });
    }
    return jsonResponse({ ok: false, error: 'Method not allowed.' });
  } catch (err) {
    return jsonResponse({ ok: false, error: 'Service temporarily unavailable.' });
  }
}

function doPost(e) {
  try {
    ensureSheetsExist();

    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse({ ok: false, error: 'Empty request payload.' });
    }

    if (e.postData.contents.length > 16384) {
      return jsonResponse({ ok: false, error: 'Request payload too large.' });
    }

    let payload;
    try {
      payload = JSON.parse(e.postData.contents);
    } catch (parseErr) {
      return jsonResponse({ ok: false, error: 'Invalid JSON payload.' });
    }

    if (!payload || typeof payload !== 'object') {
      return jsonResponse({ ok: false, error: 'Invalid request format.' });
    }

    const action = String(payload.action || '').trim();

    switch (action) {
      case 'ping':
        return jsonResponse({
          ok: true,
          service: 'IEEE CS SEU Verification & Claim API',
          status: 'online',
          timestamp: formatTimestamp(new Date())
        });

      case 'verifyMember':
        return jsonResponse(handleVerifyMember(payload));

      case 'submitClaim':
        return jsonResponse(handleSubmitClaim(payload));

      case 'submitUpdate':
        return jsonResponse(handleSubmitUpdate(payload));

      case 'submitDocumentLinks':
        return jsonResponse(handleSubmitDocumentLinks(payload));

      case 'checkStatus':
        return jsonResponse(handleCheckStatus(payload));

      case 'adminLogin':
        return jsonResponse(handleAdminLogin(payload));

      case 'adminLogout':
        return jsonResponse(handleAdminLogout(payload));

      case 'adminDashboard':
        return jsonResponse(handleAdminDashboard(payload));

      case 'approveClaim':
        return jsonResponse(handleApproveClaim(payload));

      case 'rejectClaim':
        return jsonResponse(handleRejectClaim(payload));

      case 'approveUpdate':
        return jsonResponse(handleApproveUpdate(payload));

      case 'rejectUpdate':
        return jsonResponse(handleRejectUpdate(payload));

      default:
        return jsonResponse({ ok: false, error: 'Unsupported action.' });
    }
  } catch (err) {
    // Never leak internal stack traces to callers
    return jsonResponse({ ok: false, error: 'An unexpected server error occurred. Please try again.' });
  }
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/* ============================================================================
 * CRYPTOGRAPHY, SANITIZATION & RATE-LIMITING
 * ============================================================================ */

function sha256Hex(input) {
  const rawHash = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(input), Utilities.Charset.UTF_8);
  return rawHash.map(function(b) {
    const v = (b < 0 ? b + 256 : b).toString(16);
    return v.length === 1 ? '0' + v : v;
  }).join('');
}

function constantTimeEquals(a, b) {
  const strA = String(a || '');
  const strB = String(b || '');
  if (strA.length !== strB.length) return false;
  let diff = 0;
  for (let i = 0; i < strA.length; i++) {
    diff |= strA.charCodeAt(i) ^ strB.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Prevents Spreadsheet Formula Injection (=, +, -, @, tab, CR) and caps length.
 */
function sanitizeText(val, maxLen) {
  const limit = maxLen || 120;
  let s = String(val === null || val === undefined ? '' : val)
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .trim();
  if (s.length > limit) {
    s = s.slice(0, limit);
  }
  return s;
}

function toSafeSheetCell(val, maxLen) {
  const s = sanitizeText(val, maxLen);
  if (!s) return '';
  if (/^[=+\-@\t\r]/.test(s)) {
    return "'" + s;
  }
  return s;
}

function toSafeTextCell(val, maxLen) {
  const s = sanitizeText(val, maxLen);
  return s ? "'" + s : '';
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(email || '').trim());
}

function isValidHttpUrl(str) {
  return /^https?:\/\/[^\s]+$/i.test(String(str || '').trim());
}

function isValidGoogleDriveUrl(str) {
  return /^https:\/\/(drive|docs)\.google\.com\/[^\s]+$/i.test(String(str || '').trim());
}

function checkRateLimit(cacheKey, maxCount, windowSec) {
  const cache = CacheService.getScriptCache();
  const current = parseInt(cache.get(cacheKey) || '0', 10);
  if (current >= maxCount) {
    return { allowed: false, count: current };
  }
  return { allowed: true, count: current };
}

function incrementRateLimit(cacheKey, windowSec) {
  const cache = CacheService.getScriptCache();
  const current = parseInt(cache.get(cacheKey) || '0', 10);
  cache.put(cacheKey, String(current + 1), windowSec);
  return current + 1;
}

/* ============================================================================
 * SHEET INITIALIZATION & AUDIT LOGGING
 * ============================================================================ */

function ensureSheetsExist() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  let mainSheet = ss.getSheetByName(CONFIG.MAIN_SHEET_NAME);
  if (!mainSheet) {
    const sheets = ss.getSheets();
    if (sheets.length > 0) {
      mainSheet = sheets[0];
    } else {
      mainSheet = ss.insertSheet(CONFIG.MAIN_SHEET_NAME);
      styleHeaderRow(mainSheet, MAIN_HEADERS);
    }
  }

  let claimsSheet = ss.getSheetByName(CONFIG.CLAIMS_SHEET_NAME);
  if (!claimsSheet) {
    claimsSheet = ss.insertSheet(CONFIG.CLAIMS_SHEET_NAME);
    styleHeaderRow(claimsSheet, CLAIMS_HEADERS);
  } else if (claimsSheet.getLastRow() === 0) {
    styleHeaderRow(claimsSheet, CLAIMS_HEADERS);
  }

  let updatesSheet = ss.getSheetByName(CONFIG.UPDATES_SHEET_NAME);
  if (!updatesSheet) {
    updatesSheet = ss.insertSheet(CONFIG.UPDATES_SHEET_NAME);
    styleHeaderRow(updatesSheet, UPDATES_HEADERS);
  } else if (updatesSheet.getLastRow() === 0) {
    styleHeaderRow(updatesSheet, UPDATES_HEADERS);
  }

  let auditSheet = ss.getSheetByName(CONFIG.AUDIT_SHEET_NAME);
  if (!auditSheet) {
    auditSheet = ss.insertSheet(CONFIG.AUDIT_SHEET_NAME);
    styleHeaderRow(auditSheet, AUDIT_HEADERS);
  } else if (auditSheet.getLastRow() === 0) {
    styleHeaderRow(auditSheet, AUDIT_HEADERS);
  }

  return { ss, mainSheet, claimsSheet, updatesSheet, auditSheet };
}

function styleHeaderRow(sheet, headers) {
  const range = sheet.getRange(1, 1, 1, headers.length);
  range.setValues([headers]);
  range.setFontWeight('bold');
  range.setBackground('#002855');
  range.setFontColor('#FFFFFF');
  range.setVerticalAlignment('middle');
  sheet.setFrozenRows(1);
}

function logAuditEvent(event, actor, target, details) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const auditSheet = ss.getSheetByName(CONFIG.AUDIT_SHEET_NAME);
    if (!auditSheet) return;
    auditSheet.appendRow([
      formatTimestamp(new Date()),
      toSafeSheetCell(event, 60),
      toSafeSheetCell(actor, 60),
      toSafeSheetCell(target, 80),
      toSafeSheetCell(details, 300)
    ]);
  } catch (e) {
    // Do not break primary workflow if audit logging fails
  }
}

function getMainSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss.getSheetByName(CONFIG.MAIN_SHEET_NAME) || ss.getSheets()[0];
}

function formatTimestamp(date) {
  return Utilities.formatDate(date, CONFIG.TIMEZONE, 'yyyy-MM-dd HH:mm:ss');
}

function generateId(prefix) {
  const datePart = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyyMMdd');
  const randomPart = Math.floor(1000 + Math.random() * 9000);
  return prefix + '-' + datePart + '-' + randomPart;
}

/* ============================================================================
 * NORMALIZATION & PRIVACY-SAFE MATCHING
 * ============================================================================ */

function normalizeIeeeId(val) {
  return String(val === null || val === undefined ? '' : val).trim().replace(/\s+/g, '');
}

function normalizeEmail(val) {
  return String(val === null || val === undefined ? '' : val).trim().toLowerCase();
}

function normalizePhone(val) {
  let raw = String(val === null || val === undefined ? '' : val).trim();
  if (!raw) return '';
  let cleaned = raw.replace(/[\s\-\(\)\.]/g, '');
  if (cleaned.startsWith('+880')) {
    cleaned = '0' + cleaned.slice(4);
  } else if (cleaned.startsWith('880') && cleaned.length === 13) {
    cleaned = '0' + cleaned.slice(3);
  } else if (/^1\d{9}$/.test(cleaned)) {
    cleaned = '0' + cleaned;
  }
  return cleaned;
}

function matchesSecondFactor(rowPhone, rowEmail, inputContactOrEmail) {
  const trimmed = String(inputContactOrEmail || '').trim();
  if (!trimmed) return false;

  if (trimmed.includes('@')) {
    const targetEmail = normalizeEmail(trimmed);
    const storedEmail = normalizeEmail(rowEmail);
    return Boolean(targetEmail && storedEmail && targetEmail === storedEmail);
  } else {
    const targetPhone = normalizePhone(trimmed);
    const storedPhone = normalizePhone(rowPhone);
    return Boolean(targetPhone && storedPhone && targetPhone === storedPhone);
  }
}

function rowToMemberObject(row, rowNumber) {
  return {
    rowNumber: rowNumber,
    name: String(row[0] || '').trim(),
    seuStudentId: String(row[1] || '').trim(),
    department: String(row[2] || '').trim(),
    batch: String(row[3] || '').trim(),
    contactNumber: normalizePhone(row[4]) || String(row[4] || '').trim(),
    emailAddress: String(row[5] || '').trim(),
    ieeeMemberId: normalizeIeeeId(row[6]),
    ieeeCs: String(row[7] || '').trim(),
    newRenew: String(row[8] || '').trim(),
    membershipYear: String(row[9] || '').trim(),
    referenceSir: String(row[10] || '').trim(),
    ieeeMembershipCard: String(row[11] || '').trim(),
    ieeeCertificate: String(row[12] || '').trim(),
    ieeeCsCertificate: String(row[13] || '').trim(),
    referredBy: String(row[14] || '').trim()
  };
}

function getAllMainMembers() {
  const sheet = getMainSheet();
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];

  const values = sheet.getRange(2, 1, lastRow - 1, 15).getDisplayValues();
  const members = [];

  for (let i = 0; i < values.length; i++) {
    const row = values[i];
    const name = String(row[0] || '').trim();
    const ieeeId = normalizeIeeeId(row[6]);
    if (!name && !ieeeId) continue;
    members.push(rowToMemberObject(row, i + 2));
  }

  return members;
}

function findVerifiedMember(ieeeIdInput, contactOrEmailInput) {
  const targetIeeeId = normalizeIeeeId(ieeeIdInput);
  const targetSecond = String(contactOrEmailInput || '').trim();
  if (!targetIeeeId || !targetSecond) return null;

  const members = getAllMainMembers();
  for (let i = 0; i < members.length; i++) {
    const m = members[i];
    if (
      m.ieeeMemberId === targetIeeeId &&
      matchesSecondFactor(m.contactNumber, m.emailAddress, targetSecond)
    ) {
      return m;
    }
  }
  return null;
}

/* ============================================================================
 * STUDENT ENDPOINTS
 * ============================================================================ */

function handleVerifyMember(payload) {
  const ieeeId = normalizeIeeeId(sanitizeText(payload.ieeeId, 30));
  const contactOrEmail = sanitizeText(payload.contactOrEmail, 120);

  if (!ieeeId || !contactOrEmail) {
    return {
      ok: false,
      error: 'Please enter both your IEEE Member ID and your registered Phone Number or Email Address.'
    };
  }

  // Throttle repeated failed attempts against a specific IEEE ID
  const rateKey = 'verify_fail_' + sha256Hex(ieeeId);
  const rl = checkRateLimit(rateKey, CONFIG.VERIFY_MAX_FAILS_PER_ID, CONFIG.VERIFY_WINDOW_SEC);
  if (!rl.allowed) {
    return {
      ok: false,
      error: 'Too many failed verification attempts for this ID. Please wait 10 minutes before trying again.'
    };
  }

  const member = findVerifiedMember(ieeeId, contactOrEmail);
  if (!member) {
    incrementRateLimit(rateKey, CONFIG.VERIFY_WINDOW_SEC);
    return {
      ok: true,
      verified: false,
      message: 'No matching verified record was found. Please check your IEEE Member ID and Phone/Email, or submit a Missing Record Claim.'
    };
  }

  // Clear fail counter on valid 2FA match
  CacheService.getScriptCache().remove(rateKey);

  const publicMember = Object.assign({}, member);
  delete publicMember.rowNumber;

  return {
    ok: true,
    verified: true,
    member: publicMember
  };
}

function handleSubmitClaim(payload) {
  const data = payload.data || {};
  const name = sanitizeText(data.name, 100);
  const seuStudentId = sanitizeText(data.seuStudentId, 30);
  const department = sanitizeText(data.department || 'CSE', 30);
  const batch = sanitizeText(data.batch, 20);
  const contactNumber = normalizePhone(sanitizeText(data.contactNumber, 25));
  const emailAddress = sanitizeText(data.emailAddress, 120);
  const ieeeMemberId = normalizeIeeeId(sanitizeText(data.ieeeMemberId, 30));
  const ieeeCs = (String(data.ieeeCs || 'Yes').trim() === 'No') ? 'No' : 'Yes';
  const newRenew = (String(data.newRenew || 'New').trim() === 'Renew') ? 'Renew' : 'New';
  const membershipYear = (String(data.membershipYear || '1st').trim() === '2nd') ? '2nd' : '1st';
  const referenceSir = sanitizeText(data.referenceSir, 80);
  const referredBy = sanitizeText(data.referredBy, 80);
  const proofNotes = sanitizeText(data.proofNotes, 500);

  if (!name || !ieeeMemberId || !contactNumber || !emailAddress || !proofNotes) {
    return {
      ok: false,
      error: 'Name, IEEE Member ID, Contact Number, Email Address, and Proof Link/Notes are required.'
    };
  }

  if (!/^\d{5,15}$/.test(ieeeMemberId)) {
    return { ok: false, error: 'Please enter a valid numeric IEEE Member ID.' };
  }

  if (!isValidEmail(emailAddress)) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }

  // Anti-spam cooldown per IEEE Member ID
  const cooldownKey = 'claim_cd_' + sha256Hex(ieeeMemberId);
  const cache = CacheService.getScriptCache();
  if (cache.get(cooldownKey)) {
    return { ok: false, error: 'A claim was just submitted for this IEEE ID. Please wait a minute before submitting again.' };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(CONFIG.LOCK_TIMEOUT_MS);

  try {
    const { claimsSheet } = ensureSheetsExist();
    const claimId = generateId('CLM');
    const timestamp = formatTimestamp(new Date());

    claimsSheet.appendRow([
      claimId,
      timestamp,
      toSafeSheetCell(name, 100),
      toSafeTextCell(seuStudentId, 30),
      toSafeSheetCell(department, 30),
      toSafeSheetCell(batch, 20),
      toSafeTextCell(contactNumber, 25),
      toSafeSheetCell(emailAddress, 120),
      toSafeTextCell(ieeeMemberId, 30),
      ieeeCs,
      newRenew,
      membershipYear,
      toSafeSheetCell(referenceSir, 80),
      toSafeSheetCell(referredBy, 80),
      toSafeSheetCell(proofNotes, 500),
      'Pending'
    ]);

    cache.put(cooldownKey, '1', CONFIG.SUBMIT_COOLDOWN_SEC);

    return {
      ok: true,
      claimId: claimId,
      timestamp: timestamp,
      status: 'Pending',
      message: 'Your missing record claim has been submitted for admin review.'
    };
  } finally {
    lock.releaseLock();
  }
}

function handleSubmitUpdate(payload) {
  const ieeeId = normalizeIeeeId(sanitizeText(payload.ieeeId, 30));
  const contactOrEmail = sanitizeText(payload.contactOrEmail, 120);
  const data = payload.data || {};

  if (!ieeeId || !contactOrEmail) {
    return { ok: false, error: 'Verification credentials are required to submit an update request.' };
  }

  // Re-verify student identity server-side
  const verifiedMember = findVerifiedMember(ieeeId, contactOrEmail);
  if (!verifiedMember) {
    return { ok: false, error: 'Identity verification failed. Unable to submit update request.' };
  }

  const requestedName = sanitizeText(data.name, 100);
  const requestedSeuId = sanitizeText(data.seuStudentId, 30);
  const requestedDept = sanitizeText(data.department, 30);
  const requestedBatch = sanitizeText(data.batch, 20);
  const requestedPhone = data.contactNumber ? normalizePhone(sanitizeText(data.contactNumber, 25)) : '';
  const requestedEmail = sanitizeText(data.emailAddress, 120);
  const reason = sanitizeText(data.reason, 400);

  if (!reason) {
    return { ok: false, error: 'Please provide a brief reason or note for the requested update.' };
  }

  if (requestedEmail && !isValidEmail(requestedEmail)) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }

  const cooldownKey = 'upd_cd_' + sha256Hex(verifiedMember.ieeeMemberId);
  const cache = CacheService.getScriptCache();
  if (cache.get(cooldownKey)) {
    return { ok: false, error: 'An update request was just submitted. Please wait a minute before submitting another.' };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(CONFIG.LOCK_TIMEOUT_MS);

  try {
    const { updatesSheet } = ensureSheetsExist();
    const requestId = generateId('UPD');
    const timestamp = formatTimestamp(new Date());

    updatesSheet.appendRow([
      requestId,
      timestamp,
      toSafeTextCell(verifiedMember.ieeeMemberId, 30),
      toSafeSheetCell(verifiedMember.name, 100),
      toSafeSheetCell(requestedName || verifiedMember.name, 100),
      toSafeTextCell(requestedSeuId || verifiedMember.seuStudentId, 30),
      toSafeSheetCell(requestedDept || verifiedMember.department, 30),
      toSafeSheetCell(requestedBatch || verifiedMember.batch, 20),
      toSafeTextCell(requestedPhone || verifiedMember.contactNumber, 25),
      toSafeSheetCell(requestedEmail || verifiedMember.emailAddress, 120),
      toSafeSheetCell(reason, 400),
      'Pending'
    ]);

    cache.put(cooldownKey, '1', CONFIG.SUBMIT_COOLDOWN_SEC);

    return {
      ok: true,
      requestId: requestId,
      timestamp: timestamp,
      status: 'Pending',
      message: 'Your profile update request has been submitted for admin approval.'
    };
  } finally {
    lock.releaseLock();
  }
}

function handleSubmitDocumentLinks(payload) {
  const ieeeId = normalizeIeeeId(sanitizeText(payload.ieeeId, 30));
  const contactOrEmail = sanitizeText(payload.contactOrEmail, 120);
  const data = payload.data || {};

  if (!ieeeId || !contactOrEmail) {
    return { ok: false, error: 'Verification credentials are required to share Drive links.' };
  }

  // Strict server-side 2FA check before modifying any document link
  const verifiedMember = findVerifiedMember(ieeeId, contactOrEmail);
  if (!verifiedMember) {
    return { ok: false, error: 'Identity verification failed. Unable to save Drive links.' };
  }

  const cardUrl = sanitizeText(data.ieeeMembershipCard, 300);
  const ieeeCertUrl = sanitizeText(data.ieeeCertificate, 300);
  const csCertUrl = sanitizeText(data.ieeeCsCertificate, 300);

  if (!cardUrl && !ieeeCertUrl && !csCertUrl) {
    return { ok: false, error: 'Please paste at least one Google Drive link.' };
  }

  if (cardUrl && !isValidGoogleDriveUrl(cardUrl)) {
    return { ok: false, error: 'IEEE Membership Card must be a valid https://drive.google.com/ link.' };
  }
  if (ieeeCertUrl && !isValidGoogleDriveUrl(ieeeCertUrl)) {
    return { ok: false, error: 'IEEE Certificate must be a valid https://drive.google.com/ link.' };
  }
  if (csCertUrl && !isValidGoogleDriveUrl(csCertUrl)) {
    return { ok: false, error: 'IEEE CS Certificate must be a valid https://drive.google.com/ link.' };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(CONFIG.LOCK_TIMEOUT_MS);

  try {
    const mainSheet = getMainSheet();
    const rowIdx = verifiedMember.rowNumber;
    const updatedFields = [];

    // Only fill cells that do NOT already contain an http(s) URL (prevents overwriting verified links)
    if (cardUrl && !isValidHttpUrl(verifiedMember.ieeeMembershipCard)) {
      mainSheet.getRange(rowIdx, 12).setValue(cardUrl);
      updatedFields.push('IEEE Membership Card');
    }
    if (ieeeCertUrl && !isValidHttpUrl(verifiedMember.ieeeCertificate)) {
      mainSheet.getRange(rowIdx, 13).setValue(ieeeCertUrl);
      updatedFields.push('IEEE Certificate');
    }
    if (csCertUrl && !isValidHttpUrl(verifiedMember.ieeeCsCertificate)) {
      mainSheet.getRange(rowIdx, 14).setValue(csCertUrl);
      updatedFields.push('IEEE CS Certificate');
    }

    if (updatedFields.length === 0) {
      return {
        ok: false,
        error: 'The selected document link(s) are already uploaded. Use "Request Information Update" if you need an admin to replace an existing link.'
      };
    }

    logAuditEvent(
      'DOCUMENT_LINK_SHARED',
      'Student:' + verifiedMember.ieeeMemberId,
      verifiedMember.name,
      'Uploaded Drive links for: ' + updatedFields.join(', ')
    );

    const refreshed = findVerifiedMember(ieeeId, contactOrEmail);
    const publicMember = refreshed ? Object.assign({}, refreshed) : Object.assign({}, verifiedMember);
    delete publicMember.rowNumber;

    return {
      ok: true,
      updatedFields: updatedFields,
      member: publicMember,
      message: 'Google Drive link(s) saved successfully for: ' + updatedFields.join(', ')
    };
  } finally {
    lock.releaseLock();
  }
}

function handleCheckStatus(payload) {
  const ieeeId = normalizeIeeeId(sanitizeText(payload.ieeeId, 30));
  const contactOrEmail = sanitizeText(payload.contactOrEmail, 120);

  if (!ieeeId || !contactOrEmail) {
    return {
      ok: false,
      error: 'Please enter both your IEEE Member ID and Phone Number or Email Address.'
    };
  }

  const { claimsSheet, updatesSheet } = ensureSheetsExist();
  const verifiedMember = findVerifiedMember(ieeeId, contactOrEmail);

  const claims = [];
  if (claimsSheet.getLastRow() > 1) {
    const claimRows = claimsSheet.getRange(2, 1, claimsSheet.getLastRow() - 1, CLAIMS_HEADERS.length).getDisplayValues();
    for (let i = 0; i < claimRows.length; i++) {
      const r = claimRows[i];
      const rowIeee = normalizeIeeeId(r[8]);
      if (rowIeee === ieeeId && matchesSecondFactor(r[6], r[7], contactOrEmail)) {
        claims.push({
          claimId: String(r[0] || '').trim(),
          timestamp: String(r[1] || '').trim(),
          name: String(r[2] || '').trim(),
          ieeeMemberId: rowIeee,
          ieeeCs: String(r[9] || '').trim(),
          newRenew: String(r[10] || '').trim(),
          membershipYear: String(r[11] || '').trim(),
          status: String(r[15] || 'Pending').trim()
        });
      }
    }
  }

  const updates = [];
  if (updatesSheet.getLastRow() > 1) {
    const updateRows = updatesSheet.getRange(2, 1, updatesSheet.getLastRow() - 1, UPDATES_HEADERS.length).getDisplayValues();
    for (let i = 0; i < updateRows.length; i++) {
      const r = updateRows[i];
      const rowIeee = normalizeIeeeId(r[2]);
      const matchesRequested = matchesSecondFactor(r[8], r[9], contactOrEmail);
      const matchesVerified = Boolean(verifiedMember && verifiedMember.ieeeMemberId === rowIeee);
      if (rowIeee === ieeeId && (matchesRequested || matchesVerified)) {
        updates.push({
          requestId: String(r[0] || '').trim(),
          timestamp: String(r[1] || '').trim(),
          ieeeMemberId: rowIeee,
          currentName: String(r[3] || '').trim(),
          requestedName: String(r[4] || '').trim(),
          reason: String(r[10] || '').trim(),
          status: String(r[11] || 'Pending').trim()
        });
      }
    }
  }

  return {
    ok: true,
    isCurrentlyVerified: Boolean(verifiedMember),
    claims: claims.reverse(),
    updates: updates.reverse()
  };
}

/* ============================================================================
 * ADMIN AUTHENTICATION (Salted SHA-256 + Session Tokens + Lockout)
 * ============================================================================ */

function verifyAdminPasscode(inputPasscode) {
  const props = PropertiesService.getScriptProperties();
  const salt = props.getProperty('ADMIN_PASS_SALT') || CONFIG.DEFAULT_ADMIN_SALT;
  const storedHash = props.getProperty('ADMIN_PASS_HASH') || CONFIG.DEFAULT_ADMIN_HASH;

  if (!salt || !storedHash) {
    return { configured: false, valid: false };
  }

  const candidateHash = sha256Hex(salt + ':' + String(inputPasscode || '').trim());
  return { configured: true, valid: constantTimeEquals(candidateHash, storedHash) };
}

function createAdminSessionToken() {
  const token = sha256Hex(Utilities.getUuid() + ':' + Date.now() + ':' + Math.random());
  CacheService.getScriptCache().put('admin_sess_' + token, 'valid', CONFIG.ADMIN_SESSION_TTL_SEC);
  return token;
}

function validateAdminSession(token) {
  const cleanToken = sanitizeText(token, 128);
  if (!cleanToken) return false;
  const cache = CacheService.getScriptCache();
  const val = cache.get('admin_sess_' + cleanToken);
  if (val === 'valid') {
    // Sliding expiration: refresh TTL on active admin request
    cache.put('admin_sess_' + cleanToken, 'valid', CONFIG.ADMIN_SESSION_TTL_SEC);
    return true;
  }
  return false;
}

function handleAdminLogin(payload) {
  const cache = CacheService.getScriptCache();
  const lockKey = 'admin_lockout';
  const failKey = 'admin_fail_count';

  if (cache.get(lockKey)) {
    return {
      ok: false,
      error: 'Admin login is temporarily locked due to too many failed attempts. Please try again in 15 minutes.'
    };
  }

  const passcode = String(payload.pin || payload.passcode || '');
  const check = verifyAdminPasscode(passcode);

  if (!check.configured) {
    return {
      ok: false,
      error: 'Admin passcode is not configured yet. Run initializeAdminPasscode() in Apps Script first.'
    };
  }

  if (!check.valid) {
    const fails = incrementRateLimit(failKey, CONFIG.ADMIN_LOCKOUT_TTL_SEC);
    logAuditEvent('ADMIN_LOGIN_FAILED', 'Unknown', 'AdminPanel', 'Failed attempt #' + fails);

    if (fails >= CONFIG.ADMIN_MAX_FAILED_ATTEMPTS) {
      cache.put(lockKey, 'locked', CONFIG.ADMIN_LOCKOUT_TTL_SEC);
      logAuditEvent('ADMIN_LOCKOUT_TRIGGERED', 'System', 'AdminPanel', 'Locked for 15 minutes after ' + fails + ' failed attempts.');
      return {
        ok: false,
        error: 'Too many failed attempts. Admin login locked for 15 minutes.'
      };
    }

    return { ok: false, error: 'Invalid Admin Passcode.' };
  }

  // Success: clear failure counter and issue short-lived session token
  cache.remove(failKey);
  const sessionToken = createAdminSessionToken();
  logAuditEvent('ADMIN_LOGIN_SUCCESS', 'Admin', 'AdminPanel', 'Session token issued (30-min TTL).');

  return {
    ok: true,
    sessionToken: sessionToken,
    expiresInSeconds: CONFIG.ADMIN_SESSION_TTL_SEC,
    message: 'Admin authenticated.'
  };
}

function handleAdminLogout(payload) {
  const cleanToken = sanitizeText(payload.sessionToken, 128);
  if (cleanToken) {
    CacheService.getScriptCache().remove('admin_sess_' + cleanToken);
    logAuditEvent('ADMIN_LOGOUT', 'Admin', 'AdminPanel', 'Session token revoked.');
  }
  return { ok: true, message: 'Logged out.' };
}

/* ============================================================================
 * ADMIN ENDPOINTS (SESSION TOKEN PROTECTED)
 * ============================================================================ */

function handleAdminDashboard(payload) {
  if (!validateAdminSession(payload.sessionToken)) {
    return { ok: false, unauthorized: true, error: 'Session expired or unauthorized. Please sign in again.' };
  }

  const { claimsSheet, updatesSheet } = ensureSheetsExist();
  const members = getAllMainMembers();

  const memberByIeee = {};
  let activeCsCount = 0;
  for (let i = 0; i < members.length; i++) {
    const m = members[i];
    if (m.ieeeMemberId) memberByIeee[m.ieeeMemberId] = m;
    if (String(m.ieeeCs || '').trim().toLowerCase() === 'yes') activeCsCount++;
  }

  const claims = [];
  let pendingClaimsCount = 0;
  if (claimsSheet.getLastRow() > 1) {
    const claimRows = claimsSheet.getRange(2, 1, claimsSheet.getLastRow() - 1, CLAIMS_HEADERS.length).getDisplayValues();
    for (let i = 0; i < claimRows.length; i++) {
      const r = claimRows[i];
      if (!r[0] && !r[2]) continue;
      const status = String(r[15] || 'Pending').trim();
      if (status.toLowerCase() === 'pending') pendingClaimsCount++;
      claims.push({
        claimId: String(r[0] || '').trim(),
        timestamp: String(r[1] || '').trim(),
        name: String(r[2] || '').trim(),
        seuStudentId: String(r[3] || '').trim(),
        department: String(r[4] || '').trim(),
        batch: String(r[5] || '').trim(),
        contactNumber: normalizePhone(r[6]) || String(r[6] || '').trim(),
        emailAddress: String(r[7] || '').trim(),
        ieeeMemberId: normalizeIeeeId(r[8]),
        ieeeCs: String(r[9] || '').trim(),
        newRenew: String(r[10] || '').trim(),
        membershipYear: String(r[11] || '').trim(),
        referenceSir: String(r[12] || '').trim(),
        referredBy: String(r[13] || '').trim(),
        proofNotes: String(r[14] || '').trim(),
        status: status
      });
    }
  }

  const updates = [];
  let pendingUpdatesCount = 0;
  if (updatesSheet.getLastRow() > 1) {
    const updateRows = updatesSheet.getRange(2, 1, updatesSheet.getLastRow() - 1, UPDATES_HEADERS.length).getDisplayValues();
    for (let i = 0; i < updateRows.length; i++) {
      const r = updateRows[i];
      if (!r[0] && !r[2]) continue;
      const status = String(r[11] || 'Pending').trim();
      if (status.toLowerCase() === 'pending') pendingUpdatesCount++;
      const ieeeId = normalizeIeeeId(r[2]);
      const current = memberByIeee[ieeeId] || null;

      updates.push({
        requestId: String(r[0] || '').trim(),
        timestamp: String(r[1] || '').trim(),
        ieeeMemberId: ieeeId,
        currentName: String(r[3] || '').trim(),
        requested: {
          name: String(r[4] || '').trim(),
          seuStudentId: String(r[5] || '').trim(),
          department: String(r[6] || '').trim(),
          batch: String(r[7] || '').trim(),
          contactNumber: normalizePhone(r[8]) || String(r[8] || '').trim(),
          emailAddress: String(r[9] || '').trim()
        },
        current: current ? {
          name: current.name,
          seuStudentId: current.seuStudentId,
          department: current.department,
          batch: current.batch,
          contactNumber: current.contactNumber,
          emailAddress: current.emailAddress
        } : null,
        reason: String(r[10] || '').trim(),
        status: status
      });
    }
  }

  return {
    ok: true,
    summary: {
      totalVerified: members.length,
      activeIeeeCs: activeCsCount,
      pendingClaims: pendingClaimsCount,
      pendingUpdates: pendingUpdatesCount
    },
    claims: claims.reverse(),
    updates: updates.reverse(),
    members: members
  };
}

function handleApproveClaim(payload) {
  if (!validateAdminSession(payload.sessionToken)) {
    return { ok: false, unauthorized: true, error: 'Session expired or unauthorized.' };
  }
  const claimId = sanitizeText(payload.claimId, 40);
  if (!claimId) return { ok: false, error: 'Missing claimId.' };

  const lock = LockService.getScriptLock();
  lock.waitLock(CONFIG.LOCK_TIMEOUT_MS);

  try {
    const { mainSheet, claimsSheet } = ensureSheetsExist();
    const lastRow = claimsSheet.getLastRow();
    if (lastRow <= 1) return { ok: false, error: 'Claim not found.' };

    const claimRows = claimsSheet.getRange(2, 1, lastRow - 1, CLAIMS_HEADERS.length).getDisplayValues();
    let targetRowIdx = -1;
    let claim = null;

    for (let i = 0; i < claimRows.length; i++) {
      if (String(claimRows[i][0] || '').trim() === claimId) {
        targetRowIdx = i + 2;
        claim = claimRows[i];
        break;
      }
    }

    if (targetRowIdx === -1) return { ok: false, error: 'Claim ID not found.' };
    if (String(claim[15] || 'Pending').trim().toLowerCase() === 'approved') {
      return { ok: false, error: 'This claim has already been approved.' };
    }

    const phone = normalizePhone(claim[6]) || String(claim[6] || '').trim();
    const seuId = String(claim[3] || '').trim();
    const ieeeId = normalizeIeeeId(claim[8]);
    const proofStr = String(claim[14] || '').trim();

    mainSheet.appendRow([
      toSafeSheetCell(claim[2], 100),
      toSafeTextCell(seuId, 30),
      toSafeSheetCell(claim[4], 30),
      toSafeSheetCell(claim[5], 20),
      toSafeTextCell(phone, 25),
      toSafeSheetCell(claim[7], 120),
      toSafeTextCell(ieeeId, 30),
      toSafeSheetCell(claim[9], 10),
      toSafeSheetCell(claim[10], 15),
      toSafeSheetCell(claim[11], 15),
      toSafeSheetCell(claim[12], 80),
      isValidHttpUrl(proofStr) ? proofStr : '',
      '',
      '',
      toSafeSheetCell(claim[13], 80)
    ]);

    claimsSheet.getRange(targetRowIdx, 16).setValue('Approved');
    logAuditEvent('CLAIM_APPROVED', 'Admin', claimId, 'Appended IEEE ID ' + ieeeId + ' to Sheet1.');

    return {
      ok: true,
      claimId: claimId,
      status: 'Approved',
      message: 'Claim approved and student record added to Sheet1.'
    };
  } finally {
    lock.releaseLock();
  }
}

function handleRejectClaim(payload) {
  if (!validateAdminSession(payload.sessionToken)) {
    return { ok: false, unauthorized: true, error: 'Session expired or unauthorized.' };
  }
  const claimId = sanitizeText(payload.claimId, 40);
  if (!claimId) return { ok: false, error: 'Missing claimId.' };

  const lock = LockService.getScriptLock();
  lock.waitLock(CONFIG.LOCK_TIMEOUT_MS);

  try {
    const { claimsSheet } = ensureSheetsExist();
    const lastRow = claimsSheet.getLastRow();
    if (lastRow <= 1) return { ok: false, error: 'Claim not found.' };

    const ids = claimsSheet.getRange(2, 1, lastRow - 1, 1).getDisplayValues();
    for (let i = 0; i < ids.length; i++) {
      if (String(ids[i][0] || '').trim() === claimId) {
        claimsSheet.getRange(i + 2, 16).setValue('Rejected');
        logAuditEvent('CLAIM_REJECTED', 'Admin', claimId, 'Marked as Rejected.');
        return { ok: true, claimId: claimId, status: 'Rejected', message: 'Claim marked as Rejected.' };
      }
    }

    return { ok: false, error: 'Claim ID not found.' };
  } finally {
    lock.releaseLock();
  }
}

function handleApproveUpdate(payload) {
  if (!validateAdminSession(payload.sessionToken)) {
    return { ok: false, unauthorized: true, error: 'Session expired or unauthorized.' };
  }
  const requestId = sanitizeText(payload.requestId, 40);
  if (!requestId) return { ok: false, error: 'Missing requestId.' };

  const lock = LockService.getScriptLock();
  lock.waitLock(CONFIG.LOCK_TIMEOUT_MS);

  try {
    const { mainSheet, updatesSheet } = ensureSheetsExist();
    const lastUpdateRow = updatesSheet.getLastRow();
    if (lastUpdateRow <= 1) return { ok: false, error: 'Update request not found.' };

    const updateRows = updatesSheet.getRange(2, 1, lastUpdateRow - 1, UPDATES_HEADERS.length).getDisplayValues();
    let targetUpdateRowIdx = -1;
    let req = null;

    for (let i = 0; i < updateRows.length; i++) {
      if (String(updateRows[i][0] || '').trim() === requestId) {
        targetUpdateRowIdx = i + 2;
        req = updateRows[i];
        break;
      }
    }

    if (targetUpdateRowIdx === -1) return { ok: false, error: 'Request ID not found.' };
    if (String(req[11] || '').trim().toLowerCase() === 'approved') {
      return { ok: false, error: 'This update request has already been approved.' };
    }

    const targetIeeeId = normalizeIeeeId(req[2]);
    const lastMainRow = mainSheet.getLastRow();
    if (lastMainRow <= 1) return { ok: false, error: 'Main sheet is empty.' };

    const mainIeeeIds = mainSheet.getRange(2, 7, lastMainRow - 1, 1).getDisplayValues();
    const matchedMainRows = [];
    for (let i = 0; i < mainIeeeIds.length; i++) {
      if (normalizeIeeeId(mainIeeeIds[i][0]) === targetIeeeId) {
        matchedMainRows.push(i + 2);
      }
    }

    if (matchedMainRows.length === 0) {
      return { ok: false, error: 'Matching IEEE Member ID not found in Sheet1.' };
    }

    const newName = toSafeSheetCell(req[4], 100);
    const newSeuId = toSafeTextCell(req[5], 30);
    const newDept = toSafeSheetCell(req[6], 30);
    const newBatch = toSafeSheetCell(req[7], 20);
    const newPhone = toSafeTextCell(normalizePhone(req[8]) || req[8], 25);
    const newEmail = toSafeSheetCell(req[9], 120);

    for (let j = 0; j < matchedMainRows.length; j++) {
      const rIdx = matchedMainRows[j];
      if (newName) mainSheet.getRange(rIdx, 1).setValue(newName);
      if (newSeuId) mainSheet.getRange(rIdx, 2).setValue(newSeuId);
      if (newDept) mainSheet.getRange(rIdx, 3).setValue(newDept);
      if (newBatch) mainSheet.getRange(rIdx, 4).setValue(newBatch);
      if (newPhone) mainSheet.getRange(rIdx, 5).setValue(newPhone);
      if (newEmail) mainSheet.getRange(rIdx, 6).setValue(newEmail);
    }

    updatesSheet.getRange(targetUpdateRowIdx, 12).setValue('Approved');
    logAuditEvent('UPDATE_APPROVED', 'Admin', requestId, 'Updated IEEE ID ' + targetIeeeId + ' (' + matchedMainRows.length + ' row(s)).');

    return {
      ok: true,
      requestId: requestId,
      status: 'Approved',
      updatedRows: matchedMainRows.length,
      message: 'Sheet1 updated successfully and request marked as Approved.'
    };
  } finally {
    lock.releaseLock();
  }
}

function handleRejectUpdate(payload) {
  if (!validateAdminSession(payload.sessionToken)) {
    return { ok: false, unauthorized: true, error: 'Session expired or unauthorized.' };
  }
  const requestId = sanitizeText(payload.requestId, 40);
  if (!requestId) return { ok: false, error: 'Missing requestId.' };

  const lock = LockService.getScriptLock();
  lock.waitLock(CONFIG.LOCK_TIMEOUT_MS);

  try {
    const { updatesSheet } = ensureSheetsExist();
    const lastRow = updatesSheet.getLastRow();
    if (lastRow <= 1) return { ok: false, error: 'Update request not found.' };

    const ids = updatesSheet.getRange(2, 1, lastRow - 1, 1).getDisplayValues();
    for (let i = 0; i < ids.length; i++) {
      if (String(ids[i][0] || '').trim() === requestId) {
        updatesSheet.getRange(i + 2, 12).setValue('Rejected');
        logAuditEvent('UPDATE_REJECTED', 'Admin', requestId, 'Marked as Rejected.');
        return { ok: true, requestId: requestId, status: 'Rejected', message: 'Update request marked as Rejected.' };
      }
    }

    return { ok: false, error: 'Request ID not found.' };
  } finally {
    lock.releaseLock();
  }
}
