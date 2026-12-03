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
