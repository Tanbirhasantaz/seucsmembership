# IEEE CS SEU Member Verification & Claim Portal — Production Setup Guide

Follow these steps to connect your **`IEEE CS Membership 2026`** Google Sheet to the production-hardened verification portal.

---

## Step 1: Convert Excel to Google Sheets

1. Open `IEEE CS Membership 2026.xlsx` in Google Drive.
2. Click **File → Save as Google Sheets**.
3. Confirm the main tab is named **`Sheet1`** with the exact 15 columns (`A1:O1`):
   `Name`, `SEU Student ID`, `Department`, `Batch`, `Contact Number`, `Email Address`, `IEEE Member ID`, `IEEE CS`, `New/Renew`, `Membership Year`, `Reference(Sir)`, `IEEE Membership Card `, `IEEE Certificate`, `IEEE CS Certificate`, `Referred By`.

---

## Step 2: Paste `Code.gs` into Apps Script

1. In your Google Sheet, click **Extensions → Apps Script**.
2. Delete any default code and paste the full contents of [`Code.gs`](./Code.gs).
3. Save (`Ctrl + S`).

---

## Step 3: Initialize Tabs & Set Your Private Admin Passcode (CRITICAL)

For security, **no admin password is stored in GitHub or hardcoded in `Code.gs`**. Instead, a salted SHA-256 hash is stored privately inside Google Apps Script's `ScriptProperties`.

1. In the Apps Script toolbar, select **`setupSheets`** and click **Run** → grant permissions.
   - This automatically creates `Pending_Claims`, `Update_Requests`, and `Security_Audit_Log`.
2. Next, locate `initializeAdminPasscode()` near the top of `Code.gs`:
   ```javascript
   function initializeAdminPasscode() {
     const NEW_PASSCODE = 'CHANGE_ME_STRONG_PASSCODE';
     ...
   ```
3. Temporarily replace `'CHANGE_ME_STRONG_PASSCODE'` with a strong ExCom passcode (minimum 8 characters, e.g. `SEU-IEEE-CS#2026!`).
4. Select **`initializeAdminPasscode`** from the toolbar dropdown and click **Run**.
5. **Immediately change `'...'` back to `'CHANGE_ME_STRONG_PASSCODE'`** and press **Save (`Ctrl + S`)** so the plaintext passcode is never left in the code! Your salted hash is now stored securely inside Google's `ScriptProperties`.

---

## Step 4: Deploy as Web App

1. Click **Deploy → New deployment** (or **Deploy → Manage deployments → Edit → New version** if updating an existing deployment).
2. Type: **Web app**
3. **Execute as:** `Me`
4. **Who has access:** `Anyone`
5. Click **Deploy** and copy the Web App URL (`https://script.google.com/macros/s/.../exec`).

---

## Step 5: Connect `index.html` to Your Live URL

1. Open [`index.html`](./index.html) and locate:
   ```javascript
   const APPS_SCRIPT_URL = 'YOUR_APPS_SCRIPT_WEB_APP_URL_HERE';
   ```
2. Replace `'YOUR_APPS_SCRIPT_WEB_APP_URL_HERE'` with your copied `/exec` URL.
3. Commit and push to GitHub (`Settings → Pages → Branch: main` for free hosting).

---

## Security Protections Included

- **No Public Directory & Strict 2FA Isolation:** Students can only view their own row when both `IEEE Member ID` and (`Phone` or `Email`) match.
- **No Hardcoded Passwords or Demo Backdoors:** All demo data and public URL override controls are removed.
- **Salted SHA-256 Admin Passcode + 30-Min Session Tokens:** Admin passcode is never stored in plaintext and never resent after login; short-lived random session tokens are kept only in memory and revoked on sign-out.
- **Brute-Force Lockout & Rate Limiting:** 5 wrong admin passcodes trigger a 15-minute lockout; per-ID verification throttling and 60-second submission cooldowns prevent bots/spam.
- **Formula Injection Defense:** All user inputs written to Google Sheets and exported to CSV are neutralized against `=`, `+`, `-`, `@` formula attacks.
- **Security Audit Log:** Every admin login attempt, lockout, approval, and rejection is recorded in the `Security_Audit_Log` tab.
- **Content Security Policy (CSP):** Restricts network requests strictly to `script.google.com` / `script.googleusercontent.com`.
