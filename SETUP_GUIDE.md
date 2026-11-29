# IEEE CS SEU Member Verification & Claim Portal — Setup Guide

Follow these steps to connect your **`IEEE CS Membership 2026.xlsx`** spreadsheet to the live verification portal using Google Apps Script (100% free, no external server required).

---

## Step 1: Convert the Excel File to a Native Google Sheet

Apps Script only works on native Google Sheets (not raw `.xlsx` files).

1. Upload `IEEE CS Membership 2026.xlsx` to your **Google Drive** (if not already uploaded).
2. Double-click the `.xlsx` file in Google Drive to open it in Google Sheets preview mode.
3. In the top menu, click **File → Save as Google Sheets**.
4. A new native Google Sheet tab will open. Close the old `.xlsx` tab and use this new Google Sheet from now on.
5. Verify that your main tab at the bottom is named **`Sheet1`** and has these exact 15 column headers in Row 1 (`A1:O1`):
   - `Name`
   - `SEU Student ID`
   - `Department`
   - `Batch`
   - `Contact Number`
   - `Email Address`
   - `IEEE Member ID`
   - `IEEE CS`
   - `New/Renew`
   - `Membership Year`
   - `Reference(Sir)`
   - `IEEE Membership Card `
   - `IEEE Certificate`
   - `IEEE CS Certificate`
   - `Referred By`

> **Note:** You do **not** need to create `Pending_Claims` or `Update_Requests` manually — `Code.gs` will automatically create and format both tabs with headers on its first run.

---

## Step 2: Add the Backend Script (`Code.gs`)

1. Inside your converted Google Sheet, click **Extensions → Apps Script** in the top menu.
2. Delete any default `function myFunction() {}` code in the editor.
3. Open your local [`Code.gs`](./Code.gs) file, copy the entire contents, and paste it into the Apps Script editor.
4. *(Optional but recommended)* Near the top of `Code.gs`, change `ADMIN_PIN: '2026'` to your preferred private ExCom PIN.
5. Click the **Save** icon (or press `Ctrl + S`) and name the project **`IEEE CS SEU Verification API`**.

---

## Step 3: Initialize Tabs & Grant Permissions

1. In the Apps Script toolbar, select the function **`setupSheets`** from the dropdown next to the **Run** button.
2. Click **Run**.
3. Google will prompt you for authorization:
   - Click **Review Permissions** → select your Google account.
   - If you see *"Google hasn't verified this app"*, click **Advanced → Go to IEEE CS SEU Verification API (unsafe) → Allow**.
4. Switch back to your Google Sheet — you should now see two newly created tabs: **`Pending_Claims`** and **`Update_Requests`** with navy-blue headers.

---

## Step 4: Deploy as a Web App

1. In the Apps Script editor, click **Deploy → New deployment** (top right).
2. Click the gear icon next to **Select type** and choose **Web app**.
3. Configure the deployment settings exactly as follows:
   - **Description:** `IEEE CS SEU Portal v1`
   - **Execute as:** `Me (your email)`
   - **Who has access:** `Anyone` *(required so students can verify without logging into your Google account)*
4. Click **Deploy**.
5. Copy the generated **Web app URL** — it looks like:
   ```text
   https://script.google.com/macros/s/AKfycbxxxxxxxxxxxxxxxxxxxxxxxx/exec
   ```

---

## Step 5: Connect `index.html` to Your Live Google Sheet

You have two ways to connect the URL:

### Option A — Permanent Production Setup (Recommended before sharing with students)
1. Open [`index.html`](./index.html) in any code editor (VS Code, Notepad++, etc.).
2. Find this line near the top of the `<script>` section:
   ```javascript
   const DEFAULT_APPS_SCRIPT_URL = '';
   ```
3. Paste your Web App URL inside the quotes:
   ```javascript
   const DEFAULT_APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbxxxxxxxxxxxxxxxxxxxxxxxx/exec';
   ```
4. Save `index.html`. Now whenever anyone opens the portal, it connects directly to your live Google Sheet and automatically hides Demo Mode.

### Option B — Quick Local Testing (Without editing code)
1. Open `index.html` directly in your browser.
2. Click **Configure Sheet URL** in the top banner.
3. Paste your Web App URL, click **Test Connection** to confirm `Service online`, and click **Save & Apply**.

---

## Step 6: Host the Portal Online for Students (Free Options)

Because the entire frontend is a single `index.html` file, you can publish it in under 2 minutes:

- **GitHub Pages:** Create a repository, upload `index.html`, go to **Settings → Pages**, and deploy from the `main` branch.
- **Netlify Drop:** Go to [app.netlify.com/drop](https://app.netlify.com/drop) and drag-and-drop the folder containing `index.html`.
- **Cloudflare Pages / Vercel:** Connect your repo or upload the folder directly.

---

## Troubleshooting & Maintenance

- **After editing `Code.gs` (e.g., changing the Admin PIN):**
  You must click **Deploy → Manage deployments → Edit (pencil icon) → Version: New version → Deploy**. Simply clicking Save in Apps Script does not update the live Web App URL.
- **Phone Number Matching (`+880` / missing leading `0`):**
  Both `Code.gs` and `index.html` automatically normalize `+8801...`, `8801...`, `01...`, and 10-digit `1...` numbers (like `1643362125` when Sheets strips the leading zero) into standard `01XXXXXXXXX` format.
- **Privacy Guarantee:**
  Students can never list or search other members. A record is returned **only** when both `IEEE Member ID` and (`Contact Number` or `Email Address`) match the exact same row in `Sheet1`.
