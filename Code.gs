/**
 * IEEE CS SEU Student Branch Chapter — Member Verification & Claim Portal
 * Google Apps Script Backend API (Code.gs)
 *
 * Connected Google Sheet: IEEE CS Membership 2026
 * Tabs:
 *   1. Sheet1          (Main Verified Members — 15 exact columns)
 *   2. Pending_Claims  (Auto-created if missing)
 *   3. Update_Requests (Auto-created if missing)
 */

const CONFIG = {
  ADMIN_PIN: '2026', // Change this PIN before deploying to production
  MAIN_SHEET_NAME: 'Sheet1',
  CLAIMS_SHEET_NAME: 'Pending_Claims',
  UPDATES_SHEET_NAME: 'Update_Requests',
  LOCK_TIMEOUT_MS: 20000,
  TIMEZONE: 'Asia/Dhaka'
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

/* ============================================================================
 * HTTP ENTRY POINTS
 * ============================================================================ */

function doGet(e) {
  try {
    ensureSheetsExist();
    const action = (e && e.parameter && e.parameter.action) ? e.parameter.action : 'ping';
    if (action === 'ping') {
      return jsonResponse({
        ok: true,
        service: 'IEEE CS SEU Verification & Claim API',
        status: 'online',
        timestamp: formatTimestamp(new Date())
      });
    }
    return jsonResponse({
      ok: false,
      error: 'Use POST requests for verification, claim, update, and admin actions.'
    });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message || String(err) });
  }
}

function doPost(e) {
  try {
    ensureSheetsExist();

    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse({ ok: false, error: 'Empty request payload.' });
    }

    let payload;
    try {
      payload = JSON.parse(e.postData.contents);
    } catch (parseErr) {
      return jsonResponse({ ok: false, error: 'Invalid JSON payload.' });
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

      case 'checkStatus':
        return jsonResponse(handleCheckStatus(payload));

      case 'adminLogin':
        return jsonResponse(handleAdminLogin(payload));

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
        return jsonResponse({ ok: false, error: 'Unknown action: ' + action });
    }
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message || String(err) });
  }
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/* ============================================================================
 * SHEET INITIALIZATION & UTILITIES
 * ============================================================================ */

/**
 * Can also be run manually from the Apps Script editor to initialize tabs.
 */
function setupSheets() {
  ensureSheetsExist();
}

function ensureSheetsExist() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  // Ensure Sheet1 exists (if user renamed the first tab, fallback to first sheet only if Sheet1 is missing)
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

  // Auto-create Pending_Claims if missing
  let claimsSheet = ss.getSheetByName(CONFIG.CLAIMS_SHEET_NAME);
  if (!claimsSheet) {
    claimsSheet = ss.insertSheet(CONFIG.CLAIMS_SHEET_NAME);
    styleHeaderRow(claimsSheet, CLAIMS_HEADERS);
  } else if (claimsSheet.getLastRow() === 0) {
    styleHeaderRow(claimsSheet, CLAIMS_HEADERS);
  }

  // Auto-create Update_Requests if missing
  let updatesSheet = ss.getSheetByName(CONFIG.UPDATES_SHEET_NAME);
  if (!updatesSheet) {
    updatesSheet = ss.insertSheet(CONFIG.UPDATES_SHEET_NAME);
    styleHeaderRow(updatesSheet, UPDATES_HEADERS);
  } else if (updatesSheet.getLastRow() === 0) {
    styleHeaderRow(updatesSheet, UPDATES_HEADERS);
  }

  return { ss, mainSheet, claimsSheet, updatesSheet };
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

/**
 * Normalizes Bangladeshi phone numbers into 11-digit 01XXXXXXXXX format.
 * Examples:
 *   "+880 1317-801194" -> "01317801194"
 *   "8801751601039"    -> "01751601039"
 *   "1643362125"       -> "01643362125" (handles Sheets stripping leading 0)
 *   "01751601039"      -> "01751601039"
 */
function normalizePhone(val) {
  let raw = String(val === null || val === undefined ? '' : val).trim();
  if (!raw) return '';
  // Strip spaces, dashes, parentheses, dots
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

function isEmailInput(val) {
  return String(val || '').includes('@');
}

function matchesSecondFactor(rowPhone, rowEmail, inputContactOrEmail) {
  const trimmed = String(inputContactOrEmail || '').trim();
  if (!trimmed) return false;

  if (isEmailInput(trimmed)) {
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
    // Skip completely blank separator rows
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
  const ieeeId = normalizeIeeeId(payload.ieeeId);
  const contactOrEmail = String(payload.contactOrEmail || '').trim();

  if (!ieeeId || !contactOrEmail) {
    return {
      ok: false,
      error: 'Please enter both your IEEE Member ID and your registered Phone Number or Email Address.'
    };
  }

  const member = findVerifiedMember(ieeeId, contactOrEmail);
  if (!member) {
    return {
      ok: true,
      verified: false,
      message: 'No matching verified record was found. Please verify your IEEE Member ID and Phone/Email, or submit a Missing Record Claim.'
    };
  }

  // Strip internal rowNumber before sending to student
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
  const name = String(data.name || '').trim();
  const seuStudentId = String(data.seuStudentId || '').trim();
  const department = String(data.department || 'CSE').trim();
  const batch = String(data.batch || '').trim();
  const contactNumber = normalizePhone(data.contactNumber);
  const emailAddress = String(data.emailAddress || '').trim();
  const ieeeMemberId = normalizeIeeeId(data.ieeeMemberId);
  const ieeeCs = String(data.ieeeCs || 'Yes').trim();
  const newRenew = String(data.newRenew || 'New').trim();
  const membershipYear = String(data.membershipYear || '1st').trim();
  const referenceSir = String(data.referenceSir || '').trim();
  const referredBy = String(data.referredBy || '').trim();
  const proofNotes = String(data.proofNotes || '').trim();

  if (!name || !ieeeMemberId || !contactNumber || !emailAddress) {
    return {
      ok: false,
      error: 'Name, IEEE Member ID, Contact Number, and Email Address are required.'
    };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(CONFIG.LOCK_TIMEOUT_MS);

  try {
    const { claimsSheet } = ensureSheetsExist();
    const claimId = generateId('CLM');
    const timestamp = formatTimestamp(new Date());

    // Prefix phone with apostrophe so Google Sheets preserves the leading zero
    const safePhone = contactNumber ? "'" + contactNumber : '';
    const safeSeuId = seuStudentId ? "'" + seuStudentId : '';
    const safeIeeeId = ieeeMemberId ? "'" + ieeeMemberId : '';

    claimsSheet.appendRow([
      claimId,
      timestamp,
      name,
      safeSeuId,
      department,
      batch,
      safePhone,
      emailAddress,
      safeIeeeId,
      ieeeCs,
      newRenew,
      membershipYear,
      referenceSir,
      referredBy,
      proofNotes,
      'Pending'
    ]);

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
  const ieeeId = normalizeIeeeId(payload.ieeeId);
  const contactOrEmail = String(payload.contactOrEmail || '').trim();
  const data = payload.data || {};

  if (!ieeeId || !contactOrEmail) {
    return { ok: false, error: 'Verification credentials are required to submit an update request.' };
  }

  // Re-verify student identity server-side before accepting any update request
  const verifiedMember = findVerifiedMember(ieeeId, contactOrEmail);
  if (!verifiedMember) {
    return { ok: false, error: 'Identity verification failed. Unable to submit update request.' };
  }

  const requestedName = String(data.name || '').trim();
  const requestedSeuId = String(data.seuStudentId || '').trim();
  const requestedDept = String(data.department || '').trim();
  const requestedBatch = String(data.batch || '').trim();
  const requestedPhone = data.contactNumber ? normalizePhone(data.contactNumber) : '';
  const requestedEmail = String(data.emailAddress || '').trim();
  const reason = String(data.reason || '').trim();

  if (!reason) {
    return { ok: false, error: 'Please provide a brief reason or note for the requested update.' };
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
      "'" + verifiedMember.ieeeMemberId,
      verifiedMember.name,
      requestedName || verifiedMember.name,
      requestedSeuId ? "'" + requestedSeuId : "'" + verifiedMember.seuStudentId,
      requestedDept || verifiedMember.department,
      requestedBatch || verifiedMember.batch,
      requestedPhone ? "'" + requestedPhone : "'" + verifiedMember.contactNumber,
      requestedEmail || verifiedMember.emailAddress,
      reason,
      'Pending'
    ]);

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

function handleCheckStatus(payload) {
  const ieeeId = normalizeIeeeId(payload.ieeeId);
  const contactOrEmail = String(payload.contactOrEmail || '').trim();

  if (!ieeeId || !contactOrEmail) {
    return {
      ok: false,
      error: 'Please enter both your IEEE Member ID and Phone Number or Email Address.'
    };
  }

  const { claimsSheet, updatesSheet } = ensureSheetsExist();
  const verifiedMember = findVerifiedMember(ieeeId, contactOrEmail);

  // Match claims belonging strictly to this student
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

  // Match update requests belonging strictly to this student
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
 * ADMIN ENDPOINTS (PIN PROTECTED)
 * ============================================================================ */

function validateAdminPin(pin) {
  return String(pin || '').trim() === String(CONFIG.ADMIN_PIN).trim();
}

function handleAdminLogin(payload) {
  if (!validateAdminPin(payload.pin)) {
    return { ok: false, error: 'Invalid Admin PIN.' };
  }
  return { ok: true, message: 'Admin authenticated.' };
}

function handleAdminDashboard(payload) {
  if (!validateAdminPin(payload.pin)) {
    return { ok: false, error: 'Unauthorized: Invalid Admin PIN.' };
  }

  const { claimsSheet, updatesSheet } = ensureSheetsExist();
  const members = getAllMainMembers();

  // Map members by IEEE ID for diff view
  const memberByIeee = {};
  let activeCsCount = 0;
  for (let i = 0; i < members.length; i++) {
    const m = members[i];
    if (m.ieeeMemberId) {
      memberByIeee[m.ieeeMemberId] = m;
    }
    if (String(m.ieeeCs || '').trim().toLowerCase() === 'yes') {
      activeCsCount++;
    }
  }

  // Load Claims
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

  // Load Update Requests + attach current Sheet1 values for Diff View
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
  if (!validateAdminPin(payload.pin)) {
    return { ok: false, error: 'Unauthorized: Invalid Admin PIN.' };
  }
  const claimId = String(payload.claimId || '').trim();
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

    if (targetRowIdx === -1) {
      return { ok: false, error: 'Claim ID not found: ' + claimId };
    }

    const currentStatus = String(claim[15] || 'Pending').trim();
    if (currentStatus.toLowerCase() === 'approved') {
      return { ok: false, error: 'This claim has already been approved.' };
    }

    const phone = normalizePhone(claim[6]) || String(claim[6] || '').trim();
    const seuId = String(claim[3] || '').trim();
    const ieeeId = normalizeIeeeId(claim[8]);

    // Append directly to Sheet1 (15 exact columns)
    mainSheet.appendRow([
      String(claim[2] || '').trim(),            // 1. Name
      seuId ? "'" + seuId : '',                 // 2. SEU Student ID
      String(claim[4] || '').trim(),            // 3. Department
      String(claim[5] || '').trim(),            // 4. Batch
      phone ? "'" + phone : '',                 // 5. Contact Number
      String(claim[7] || '').trim(),            // 6. Email Address
      ieeeId ? "'" + ieeeId : '',               // 7. IEEE Member ID
      String(claim[9] || '').trim(),            // 8. IEEE CS
      String(claim[10] || '').trim(),           // 9. New/Renew
      String(claim[11] || '').trim(),           // 10. Membership Year
      String(claim[12] || '').trim(),           // 11. Reference(Sir)
      String(claim[14] || '').trim().startsWith('http') ? String(claim[14] || '').trim() : '', // 12. IEEE Membership Card
      '',                                       // 13. IEEE Certificate
      '',                                       // 14. IEEE CS Certificate
      String(claim[13] || '').trim()            // 15. Referred By
    ]);

    // Update claim status to Approved
    claimsSheet.getRange(targetRowIdx, 16).setValue('Approved');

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
  if (!validateAdminPin(payload.pin)) {
    return { ok: false, error: 'Unauthorized: Invalid Admin PIN.' };
  }
  const claimId = String(payload.claimId || '').trim();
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
        return {
          ok: true,
          claimId: claimId,
          status: 'Rejected',
          message: 'Claim marked as Rejected.'
        };
      }
    }

    return { ok: false, error: 'Claim ID not found: ' + claimId };
  } finally {
    lock.releaseLock();
  }
}

function handleApproveUpdate(payload) {
  if (!validateAdminPin(payload.pin)) {
    return { ok: false, error: 'Unauthorized: Invalid Admin PIN.' };
  }
  const requestId = String(payload.requestId || '').trim();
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

    if (targetUpdateRowIdx === -1) {
      return { ok: false, error: 'Request ID not found: ' + requestId };
    }

    if (String(req[11] || '').trim().toLowerCase() === 'approved') {
      return { ok: false, error: 'This update request has already been approved.' };
    }

    const targetIeeeId = normalizeIeeeId(req[2]);
    const lastMainRow = mainSheet.getLastRow();
    if (lastMainRow <= 1) {
      return { ok: false, error: 'Main sheet is empty.' };
    }

    const mainIeeeIds = mainSheet.getRange(2, 7, lastMainRow - 1, 1).getDisplayValues();
    let matchedMainRows = [];
    for (let i = 0; i < mainIeeeIds.length; i++) {
      if (normalizeIeeeId(mainIeeeIds[i][0]) === targetIeeeId) {
        matchedMainRows.push(i + 2);
      }
    }

    if (matchedMainRows.length === 0) {
      return { ok: false, error: 'Matching IEEE Member ID (' + targetIeeeId + ') not found in Sheet1.' };
    }

    const newName = String(req[4] || '').trim();
    const newSeuId = String(req[5] || '').trim();
    const newDept = String(req[6] || '').trim();
    const newBatch = String(req[7] || '').trim();
    const newPhone = normalizePhone(req[8]) || String(req[8] || '').trim();
    const newEmail = String(req[9] || '').trim();

    // Update all matching rows in Sheet1 (columns 1 to 6: Name, SEU ID, Dept, Batch, Contact, Email)
    for (let j = 0; j < matchedMainRows.length; j++) {
      const rIdx = matchedMainRows[j];
      if (newName) mainSheet.getRange(rIdx, 1).setValue(newName);
      if (newSeuId) mainSheet.getRange(rIdx, 2).setValue("'" + newSeuId);
      if (newDept) mainSheet.getRange(rIdx, 3).setValue(newDept);
      if (newBatch) mainSheet.getRange(rIdx, 4).setValue(newBatch);
      if (newPhone) mainSheet.getRange(rIdx, 5).setValue("'" + newPhone);
      if (newEmail) mainSheet.getRange(rIdx, 6).setValue(newEmail);
    }

    // Mark update request Approved
    updatesSheet.getRange(targetUpdateRowIdx, 12).setValue('Approved');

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
  if (!validateAdminPin(payload.pin)) {
    return { ok: false, error: 'Unauthorized: Invalid Admin PIN.' };
  }
  const requestId = String(payload.requestId || '').trim();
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
        return {
          ok: true,
          requestId: requestId,
          status: 'Rejected',
          message: 'Update request marked as Rejected.'
        };
      }
    }

    return { ok: false, error: 'Request ID not found: ' + requestId };
  } finally {
    lock.releaseLock();
  }
}
