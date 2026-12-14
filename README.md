# 📚 One Rule Book Club — Web App

A lightweight, free-to-host web app for logging **One Rule Book Club** meetings straight into Google Sheets.

- **Frontend**: Static Vite + React + TypeScript app hosted free on **GitHub Pages**
- **Backend**: Container-bound **Google Apps Script** (`apps-script/Code.gs`) restricted to the single spreadsheet via `@OnlyCurrentDoc`
- **Privacy**: Zero book club data is stored in this repository — all data lives privately in Google Sheets behind a shared club passcode verified server-side.

---

## Setup

### 1. Google Apps Script (bound to your Google Sheet)

1. Open your Book Club database Google Sheet → **Extensions → Apps Script**.
2. Paste [`apps-script/Code.gs`](./apps-script/Code.gs) into `Code.gs` and **Save**.
   - The `/** @OnlyCurrentDoc */` directive restricts OAuth access strictly to **this single spreadsheet** (`spreadsheets.currentonly`).
3. Reload the Sheet, click **Book Club App → Set Club Passcode**, and set a strong shared passcode.
4. Click **Deploy → New deployment → Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone**
5. Copy the `/exec` URL.

### 2. GitHub Pages

1. In **Settings → Pages**, set **Source** to **GitHub Actions**.
2. In **Settings → Secrets and variables → Actions → Variables**, set `VITE_APPS_SCRIPT_URL` to your `/exec` URL.
3. Push to `main` (or re-run the workflow) to deploy.

---

## Local Development

```bash
npm install
npm run dev
```
