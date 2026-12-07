# LendFlow LMS — Loan & Monthly Interest Management Software (Web + Android)

A full-stack personal & micro-lending management platform built for **Monthly Interest + Flexible Principal** loans, featuring:
- **Client Outstanding Balances** (Principal Disbursed, Principal Outstanding, Unpaid Accrued Interest, Total Receivable, Lifetime Interest Earned)
- **Monthly Interest Engine** (Reducing Principal or Fixed Principal basis, location-agnostic monthly cycle dates via `Temporal.PlainDate`, FIFO interest allocation)
- **In-App Reminders & Notifications** (Overdue, Due Today, Upcoming 7-Day cycles, Maturity alerts, Snooze/Mark Read + Native Android & Browser notifications)
- **Chronological Client Ledger (Statement of Account)** with running balances
- **Shareable PDF Payment Receipts & Ledger Statements** (`jsPDF` + Native Android Share Sheet / Web Download)
- **4-Sheet Excel Export (`.xlsx`)** (`Client Balances`, `Loans Register`, `Transactions Ledger`, `Reminders & Dues`)

---

## Quick Start (Web App + API Server)

```bash
cd /Users/Yogeshwaran/Documents/Antigravity/lendflow-lms
npm run dev
```

- **Web App**: [http://localhost:5180](http://localhost:5180)
- **API Server**: [http://localhost:4050](http://localhost:4050)

---

## Using the Android App

### Option 1: Instant Android Install over Wi-Fi / Cloud (No APK Build Needed)
1. Start the server (`npm run dev`) while your Mac and Android phone are on the same Wi-Fi network.
2. Open the **Receipts, Excel & App** tab in the Web App to see your live **Android Wi-Fi URL** (e.g., `http://192.168.x.x:5180`).
3. Open that URL in **Chrome on Android** and tap **Install App / Add to Home Screen** — it installs as a full-screen standalone Android app synced live with your Web database.

### Option 2: Native Android APK (Capacitor Android Studio Project)
A complete native Android project with `@capacitor/local-notifications`, `@capacitor/filesystem`, and `@capacitor/share` is pre-generated in `client/android/`:

```bash
# Sync any frontend changes to the native Android project
npm run android:sync

# Open in Android Studio to run on device or build an APK
npm run android:open
```

Inside the Android APK, open **More -> Custom API Server URL** to point the app to your Mac's LAN IP (`http://<LAN-IP>:4050`) or your cloud server URL.

---

## Security / Login (required before putting the app online)

Every `/api` route needs a signed-in admin (`Authorization: Bearer <token>`), except
`POST /api/auth/login` and `GET /api/health`. Tokens expire after 12 hours. Failed sign-ins
are limited to 5 per 15 minutes per IP.

Add these keys to `server/.env` (never commit `.env`; the values below are placeholders):

```ini
# Required. Long random string used to sign login tokens (at least 32 characters).
# Generate one with:  node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
SESSION_SECRET=<long-random-string>

# Used ONLY on the first start, when no user exists yet, to create the admin account.
ADMIN_USERNAME=<your-admin-username>
ADMIN_PASSWORD=<a-strong-password-at-least-8-characters>

# Optional. Comma-separated browser origins allowed to call the API from another site.
# Not needed when the web app is served by this server (same origin).
# The Capacitor Android app runs at http://localhost, so add it when you use the APK:
ALLOWED_ORIGIN=http://localhost,https://your-frontend.example.com

# Optional. Set to 1 when running behind one reverse proxy (e.g. Render) so the
# login rate limit sees the real client IP. Leave unset when not behind a proxy.
# TRUST_PROXY=1
```

Notes:
- The server refuses to start if `SESSION_SECRET` is missing, or if no user exists yet and
  `ADMIN_USERNAME` / `ADMIN_PASSWORD` are missing.
- After the admin has been created, changing `ADMIN_PASSWORD` in `.env` does **not** change the
  stored password; you can remove `ADMIN_PASSWORD` from `.env` after the first start.
- Changing `SESSION_SECRET` signs everyone out (all existing tokens stop working).
- Passwords are stored as scrypt hashes in the `app_users` table (both PostgreSQL and PGlite;
  see `server/migrations/002_app_users.sql`). "Clear all data" does not remove the admin.
