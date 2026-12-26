# Amanah Community White Paper — v1.1

| | |
| --- | --- |
| **Version** | v1.1 |
| **Status** | Pre-release Draft |
| **Date** | 20 December 2026 |
| **Language** | English (translation of the Indonesian reference text) |
| **Predecessor** | [White Paper Edition 1.0 (reconstruction)](./white-paper-v1.0-rekonstruksi.md) · original PDF in `adjuntos/White_Paper_Amanah_Community.pdf` |
| **Document licence** | MIT — the same licence as the project code |

**Commitment to transparency.** This document does not sell plans as reality. Every feature carries a
status the reader can verify inside the repository: **Working** (usable, with automated tests),
**Partial** (the foundation exists but is incomplete or not yet verified in production), **Design
only** (thought through and written down, no code yet), or **Not started** (nothing exists). The
evidence cited consists of real files — SQL migrations, modules, test files — that anyone can run
again.

This is a **pre-release draft**. Its content may change before public launch, and anything in the
realm of law, fiqh, or funding still awaits confirmation from the project owner.

---

## Table of Contents

1. [Executive Summary & Vision](#1-executive-summary--vision)
2. [Organisation Structure & Institutions](#2-organisation-structure--institutions)
3. [Current Feature Status Matrix](#3-current-feature-status-matrix)
4. [Security, Privacy & Governance](#4-security-privacy--governance)
5. [Limitations & Production Prerequisites](#5-limitations--production-prerequisites)
6. [Muamalah Principles, Law & Funding](#6-muamalah-principles-law--funding)
7. [Roadmap & Changes from v1.0](#7-roadmap--changes-from-v10)

---

## 1. Executive Summary & Vision

Amanah Community is a **multi-community, multi-institution Progressive Web App (PWA)** that helps
run mosques, small prayer rooms (mushola), Qur'an learning centres (TPQ/TPA/LPQ), madrasahs, Islamic
boarding schools (pesantren), and neighbourhood or social communities. One account can be an officer
in several institutions at once, with a different role in each one and a strict data boundary
between them.

The problems it answers are unchanged since Edition 1.0: data scattered across notebooks,
spreadsheets, and chat messages; manual records that are hard to trace; late reports; and
communication processes that differ from one committee to the next. Amanah Community does not force
every institution onto the same menu — what it standardises is the security foundation and the
structure, not the content of the menus.

**Vision.** To become a digital tool that is easy to use and helps communities manage their trust
(amanah), activities, and information in an orderly and responsible way.

**Mission.**

1. Provide a platform that can be configured to each institution's own governance.
2. Make recording and reporting easier without sacrificing traceability.
3. Strengthen access control and privacy from the design stage.
4. Guarantee adequate access from mobile devices as the primary path, not an afterthought.
5. Provide a foundation that can be developed openly (MIT) and sustained.

**Working principles.** Trust and transparency; simplicity and inclusiveness; privacy by design;
access rights proportional to responsibility; exportable data; logging of important changes; and
incremental development driven by real needs — not by a competitor's feature list.

**Honest position for this release.** What works today is the **foundation**: user accounts,
multiple institutions, layered roles and permissions, member invitations, institution settings, four
languages including right-to-left layout for Arabic, help & user reports, and encrypted backups. The
cash ledger, prayer-time engine, education modules, and offline synchronisation **do not exist yet**.
Details per item are in [§3](#3-current-feature-status-matrix).

---

## 2. Organisation Structure & Institutions

The project's data foundation has three layers that must be understood before reading any feature:

| Layer | Database table | Term in the interface | Explanation |
| --- | --- | --- | --- |
| Parent organisation | `organizations` | “Organisation” | The legal body or foundation that owns several units. |
| Unit | `organization_units` | **“Institution”** (Indonesian: *Lembaga*) | Mosque, mushola, TPQ, madrasah, pesantren, RT/RW, community. |
| Membership | `memberships`, `organization_memberships`, `unit_invitations` | “Members”, “Invitations”, “Administrators” | Who holds which role, in which institution. |

> **Note on terminology.** In code, the unit is `organization_unit` (and the column `unit_id`). In
> the user interface the word used is **“Institution”** — Indonesian *Lembaga*, because that is what
> a mosque or TPQ committee understands. This document says “institution” for the unit and keeps
> `organization_unit` when talking about files or the schema.

**One institution, many people; one person, many institutions.** Each institution has its own data,
officers, activities, and books. One person can be attached to several institutions without a
duplicate identity; the relationship — guardian, learner, officer, teacher, or volunteer — is stored
as a relation with its own access limits. Aggregate data at the parent-organisation level is readable
only by holders of organisation permissions (`ORG_*`), not automatically by every unit officer.

**Institution types.** The `institution_type` column stores 16 values: `MASJID`, `MUSHOLA`, `TPQ`,
`TPA`, `LPQ_OTHER`, `MADRASAH_FORMAL_*`, `MADRASAH_DINIYAH_ULA/WUSTHA/ULYA`, `PESANTREN`, `RT_RW`,
`COMMUNITY`, `SOCIAL_ORGANIZATION`. It must be stressed that the institution type is currently used
only for **display labels and notification targeting**. **Per-type menu and module templates do not
exist yet** — there is no `src/modules/institutions/` directory; its intended job is done by
`src/modules/education/`, `finance/`, `inventory/`, and `platform/`. The templates themselves are
still missing. That is on the roadmap
([§7](#7-roadmap--changes-from-v10)).

**Formal and diniyah madrasahs are kept apart.** MADRASAH_FORMAL (MI, MTs, MA) and MADRASAH_DINIYAH
(Ula, Wustha, Ulya) are deliberately distinct so that menu and data templates are not silently
merged later.

**Platform administrators.** Above all organisations there is a **platform** level with staff roles
(`platform_staff`: `PLATFORM_OWNER`, `PLATFORM_ADMIN`, `PLATFORM_SUPPORT`, and so on) whose
permissions start with `platform:`. These permissions are **never guessed** from a role name on the
client; they are read from the database on the server. Platform staff can handle user reports and
maintenance, but they are not automatically allowed to read institution data.

---

## 3. Current Feature Status Matrix

Status legend: **Working** = in use and covered by automated tests · **Partial** = foundation exists,
not complete or not verified in production · **Design only** = written down, no code · **Not
started** = nothing exists.

### 3.1 Working

| Feature | Authorised users | Status | Evidence |
| --- | --- | --- | --- |
| Account registration & login | Public (not signed in) | Working | `workers/index.js` (`/api/auth/register`, `/api/auth/login`), `src/modules/auth/authService.js`, `tests/integration/worker.test.js` |
| Login attempt limiter (two keys: identifier + IP, escalating delays 15→30→60 minutes, HTTP 429 + `Retry-After`) | All login paths | Working | `migrations/0015_login_attempts.sql`, `src/modules/auth/loginAttemptService.js`, `tests/unit/login-attempts.test.js`, `tests/unit/login-attempts-invariant.test.js`, `tests/integration/login-pembatas-percobaan.test.js`, `docs/security/pembatas-percobaan-login.md` |
| Account enumeration defence (uniform answer for unknown e-mail) | Public | Working | `tests/integration/login-antipenebakan.test.js` |
| Change password from within a session | Any signed-in user | Working | `tests/integration/ubah-kata-sandi.test.js` |
| Institution picker (active context) | Members of ≥1 institution | Working | `public/src/app.js` (context preference), `tests/e2e/pemilih-konteks.mjs` |
| Organisation management (organisation, unit/institution, permissions, scoped notifications) | `ORG_OWNER`, `ORG_ADMIN` | Working | `migrations/0010`–`0013`, `src/modules/organization/`, `src/modules/orgs/`, `tests/integration/pengelola-organisasi.test.js`, `tests/e2e/panel-pengelola-organisasi.mjs` |
| Invitations & members (send, accept, decline; per-unit roles) | Institution officers with `members:*` / `invitations:*` | Working | `migrations/0008_unit_invitations.sql`, `src/modules/members/`, `tests/integration/unit-membership.test.js`, `tests/integration/invitation-response-session.test.js`, `tests/e2e/panel-anggota.mjs` |
| Help & Feedback / User Reports (report number `AC-<year>-<nnnn>`, public replies + internal notes, staged statuses) | Reporter: any account. Staff panel: `platform:reports` | Working | `migrations/0014_support_reports.sql`, `src/modules/support/supportReportService.js`, `docs/BANTUAN-DAN-LAPORAN.md`, `tests/integration/bantuan-dan-laporan.test.js`, `tests/e2e/laporan-pengguna.mjs` |
| Encrypted, organisation-scoped backup/restore (audit findings B1–B11 closed) | `ORG_OWNER` / `backup:*` | Working | `src/modules/backup/backupService.js`, `tests/unit/backup.test.js`, `tests/audit/backup-adversarial.mjs` (11 probes, 11 SAFE), `docs/audit-temuan.md` |
| PWA shell (installable, service worker caches the shell) | Everyone | Working | `public/manifest.webmanifest`, `public/sw.js`, `tests/e2e/flujo-navegador.mjs` |
| Four languages (Indonesian, English, العربية, 简体中文) + RTL layout for Arabic | Everyone | Working | `public/src/locales/{id,en,ar,zh-Hans}.js`, `public/src/i18n.js`, `tests/unit/i18n.test.js`, `docs/dukungan-bahasa.md` |
| Targeted notifications per institution / age group + delivery log (in-app channel) | Institution officers, platform staff | Working | `migrations/0002`, `0003`, `0005`, `0009`, `0012`, `src/modules/notifications/`, `tests/integration/notifikasi-organisasi.test.js`, `tests/e2e/panel-pemeliharaan.mjs` |

### 3.2 Partial

| Feature | Authorised users | Status | Evidence |
| --- | --- | --- | --- |
| Platform Notifications & Organisation Broadcasts | Platform staff (`platform:*`), institution officers | Partial — Web Push delivery (VAPID) is **not yet tested on Cloudflare production**; only subscription, delivery log, and recipient filtering are proven | `src/modules/notifications/webpush.js`, `src/modules/notifications/platformMaintenanceService.js`, `tests/integration/notifikasi-platform.test.js` |
| Home / per-role summary | Everyone | Partial — PWA shell and per-role menus exist; agenda/cash widgets do not | `public/index.html`, `public/src/app.js`, `tests/e2e/captura-dasbor.mjs` |
| Cash / Finance engine | `finance:*` per unit | Partial — **code, routes, migrations and panel exist**; never used by any institution and no aggregate report yet | `src/modules/finance/`, `workers/index.js` (`/api/finance/*`: accounts, categories, periods, settings, transactions), `migrations/0019`, `0020`, `0031`, `0032`, `0034`, `0035`, `0037`, the `finance.*` panel in `public/index.html` |
| Inventory and facilities | `inventory:*` per unit | Partial — **code, routes, migrations and panel exist** (items, stocktakes, detail, discrepancy validation); not used in production | `src/modules/inventory/`, `workers/index.js` (`/api/inventory/*`: items, stocktakes), `migrations/0021`, `0032`, `0036`, `public/src/inventory-ui.js` |
| Education: students, guardians, classes, attendance, grading | `student:*`, `class:*` | Partial — **students and classes are coded and have a panel**; guardians, attendance, grading and report cards do not exist | `src/modules/education/educationService.js`, `workers/index.js` (`/api/education/students`, `/api/education/classes`), `migrations/0030`, `0038`, `0039`, `0040`, `public/src/education-ui.js` |

### 3.3 Design only / Not started

Every row below has **no usable code**. Some permissions are already seeded in migrations so the
schema will not need to change later — that does not mean the feature exists.

| Feature | Authorised users (planned) | Status | Evidence / Notes |
| --- | --- | --- | --- |
| Restricted Funds (funds with a dedicated purpose) | `finance:*` | Not started | The cash engine exists; restricted funds have no table and no flow yet |
| Endowment goods (Waqf) & distribution | Design only | Design only | No schema and no flow yet |
| Prayer Times (schedule, method, time zone, `scheduled()`) | Everyone | Not started — only the `prayer_reminders` preference column exists; no calculation engine and no `scheduled()` handler | `migrations/` (`notification_preferences`), `workers/index.js` |
| Attendance, grading and report cards in education | `attendance:*`, `assessment:*`, `report:*` | Not started — permissions seeded, tables missing | Students and classes already exist; see §3.2 |
| Forgot Password via Email | Public | Not started — written design only, no endpoint, no e-mail provider | `docs/security/lupa-password.md` |
| Registration QR (member sign-up via QR code) | Design only | Design only | Does not exist |
| Offline Data Sync (IndexedDB / Outbox) | Everyone | Not started — the service worker only caches the shell; while offline the app renders but cannot save changes | `public/sw.js` (no IndexedDB in `public/src/`) |
| Automatic Google Drive backup | Design only | Design only | No integration of any kind |

> **How to verify the table yourself.** The statuses come from the repository content, not from
> intent: `ls migrations/` (30 migrations), `ls src/modules/` (auth, backup, education, finance,
> inventory, members, notifications, organization, orgs, platform, rbac, support), and
> `grep -rl "finance:" src workers` (it returns `workers/index.js` — the finance routes, not the
> permission seed alone). The `src/modules/institutions/` directory mentioned in the early v1.1
> **does not exist**; its intended job is done by `education/`, `finance/`, `inventory/` and
> `platform/`.

---

## 4. Security, Privacy & Governance

This section states **what actually exists**, including what is not yet ideal. An unproven security
claim is more dangerous than no claim at all.

### 4.1 What works

- **Server-side permission checks.** Every endpoint checks permissions and scope (`unit_id`,
  `organization_id`) in the Worker, not by hiding menus in the browser. Negative tests live in
  `tests/integration/otorisasi-unit.test.js`, `otorisasi-organisasi.test.js`, `member-otorisasi.test.js`.
- **Tenant isolation.** Data from one institution cannot be read from another, including through the
  API directly. Leaks in organisation backups were found (audit B1, B2, B5–B11) and then closed; the
  proof is re-tested with deliberately tampered backup files:
  `tests/audit/backup-adversarial.mjs` — **11 probes, 11 SAFE, 0 LEAKS**, as of 22 December 2026.
- **Security headers.** CSP, `X-Frame-Options`, `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: no-referrer`, and `Permissions-Policy`, applied by the Worker.
- **PBKDF2 with 600,000 iterations** for passwords, with constant-time verification.
- **Login attempt limiter** with two keys (identifier + IP) and escalating delays;
  `LOGIN_MAX_ATTEMPTS`, `LOGIN_WINDOW_MINUTES`, `LOGIN_ATTEMPT_RETENTION_HOURS` are configurable, and
  nonsensical values fall back to defaults.
- **Enumeration defence** on login: unknown e-mail and wrong password answer identically.
- **Audit log** carrying `organization_id` for significant changes (roles, membership, management).
- **Encrypted backups** scoped to an organisation — the encryption passphrase is never sent to the
  server, so recovery depends on the officer who keeps it.
- **Internal notes stay on the server.** In the reports module, `INTERNAL` replies are filtered in
  SQL, not hidden in the frontend; another user's report answers **404**, not 403.

### 4.2 Limitations that must be stated plainly

- **Sessions are still stored in `localStorage`.** The session token lives in `localStorage` (key
  `amanah_token`), which makes it vulnerable to XSS. Mitigations are a strict CSP, escaping on
  display, and never storing raw HTML — not an `HttpOnly` cookie. Moving to `HttpOnly` + `SameSite`
  cookies must happen before production. Details: `docs/security/sesi-dan-token.md`.
- **The login limiter slows attackers down, it does not lock them out.** An attacker with many IPs
  can still try more slowly. There is no permanent account lock, and counters live in D1, so they
  carry database latency.
- **No MFA/2FA**, no mandatory e-mail verification, and no self-service password recovery — users who
  forget their password must be handled manually until `lupa-password.md` is implemented.
- **Child data protection is not in the code yet.** The parental/guardian consent flow, legal
  guardian registration, and child data deletion requests **do not exist**. Therefore education
  modules must not be enabled publicly before all three exist.
- **No production monitoring or observability** (metrics, quota alerts, centralised error tracing).
- **Organisation-level isolation** (`organization_memberships` roles, migration 0010) is still
  moving towards completeness: the only way to grant organisation-level authority today is to merge
  permissions of all units. See ADR `docs/decisions/0002-peran-organisasi.md`, still a proposal.

### 4.3 Governance

Technical decisions are recorded as ADRs in `docs/decisions/`; the actual state of things is
recorded in `MEMORIA.md` and `docs/audit-temuan.md`. Schema changes must go through numbered
migrations and must not modify migrations that already ran. Security findings are reported privately
(`SECURITY.md`), never through public issues. Community data is not sold; sponsors get no access to
member, student, guardian, or personal transaction data.

<!-- owner confirmation needed: the child-protection and advertising-restriction paragraph below is
     copied verbatim from Edition 1.0 and is NOT modified; its implementation status is reported in
     §4.2 above. -->

Children's and learners' data requires special protection. Guardian and staff access is limited by
relationship and authority. Grades, attendance, documents, and family information must not become
public information. Avoid collecting unnecessary sensitive data, and do not target advertising at
children based on profiles or learning data.

---

## 5. Limitations & Production Prerequisites

This list is deliberately built as a **gate**, not as a side note. As long as an item remains
unmet, this platform is a **pre-release draft** and not a service ready to hold real institution
data.

### 5.1 Not production-ready because of technical limitations

| Prerequisite | Current state |
| --- | --- |
| Sessions in `HttpOnly` + `SameSite` cookies | Not done — still `localStorage` |
| Self-service password recovery (e-mail) | Not done — design only (`docs/security/lupa-password.md`) |
| E-mail verification | Not done |
| MFA for administrator accounts | Not done |
| Web Push tested on Cloudflare production (VAPID, expired subscriptions, quota) | Not tested; local only |
| Real Android/iOS device testing | Not performed |
| Monitoring, quota alerts, error tracing | None |
| Offline sync / conflict resolution | None — the app cannot save while offline |
| Child data protection (guardian consent, deletion) | None — blocks education modules |
| Production migration & rollback plan | Not written |

### 5.2 Non-technical prerequisites

- Approval from the project owner before production deployment.
- Legal and muamalah fiqh review of §6 before public service, sponsorship, or fundraising begins.
- Appointment of a data controller (who answers correction/deletion requests).
- A clear budget for Cloudflare quota (Workers, D1) with usage limits.

### 5.3 Limitations that will not disappear

- Notifications are never guaranteed to arrive to the second: browsers, battery savers, and operating
  system policies may delay them. Adhan audio may be blocked when the app is not open.
- Data is lost if the user clears browser data — including the institution context preference.
- Encrypted backup recovery depends on the passphrase held by the officer; the platform cannot
  recover that passphrase.

---

## 6. Muamalah Principles, Law & Funding

> **Scope of this section.** All text in §6 is copied from White Paper Edition 1.0 **without changes
> in meaning**, in line with the earlier reconstruction decision. Law, ethics, and funding are not
> technical territory, so the marker `<!-- perlu konfirmasi pemilik -->` is used for every paragraph
> the owner has not yet finalised.

<!-- owner confirmation needed: all of §6 below is copied from Edition 1.0 and not yet finalised. -->

Institutional funds and the platform operator's funds must be kept separate. Amanah Community acts as
a recording and reporting tool, not as an owner, custodian, or party automatically authorised to move
community funds.

Financial categories follow the institution. Funds designated for a specific purpose must be marked
and must not be diverted without lawful authorisation. Changes to important transactions need an
audit trail.

The funding model considered at an early stage is sponsorship or promotional partnership that is
real, transparent, and has a clear service output. Sponsor material must be labelled, have a duration
and terms, and must not access personal data.

Public donation features, fundraising campaigns, and public collection of contributions are not
enabled in the initial design. Future activation can only be considered after the organiser's legal
status, permits, legal obligations, and fund governance have been specifically reviewed.

Promotional material must avoid fraud, false claims, religious manipulation, and business categories
that conflict with the platform's policy and the principle of caution.

The platform upholds trust, honesty, clarity of contract, responsibility, privacy protection, and the
prevention of misuse. Financial records can be examined by the authorities without exposing personal
data to the public.

Features must not promise reward, religious legitimacy, or spiritual merit in exchange for buying a
service. Religious content must be presented responsibly and must not replace the authority of a
competent teacher, scholar, or institution.

This document is a product design, not a fatwa, legal advice, or certification of compliance. Actual
operations need review by competent legal counsel and a muamalah fiqh expert.

<!-- end of the section copied from Edition 1.0 -->

---

## 7. Roadmap & Changes from v1.0

### 7.1 What changed from v1.0 to v1.1

1. **Status is separated from narrative.** Edition 1.0 placed status notes inside paragraphs; v1.1
   uses a **matrix** with *Authorised users* and *Evidence* columns, so every claim can be checked
   file by file.
2. **Help & Feedback moves to “Working”.** Edition 1.0 did not list it (the feature joined
   afterwards): user reports with numbers `AC-<year>-<nnnn>`, public replies and internal notes, and
   the staff panel behind `platform:reports`.
3. **The login attempt limiter moves to “Working”** with migration `0015`, escalating delays, and
   invariant tests.
4. **Backup audit findings B1–B11 are closed** and cited as security evidence rather than as a
   promise: the adversarial file proves all 11 rejections.
5. **Terminology unified.** In the interface, the unit is called **“Institution”** (*Lembaga*), and
   the reports module uses the word **“report”** — never “ticket”. All four languages were
   harmonised, including the Arabic RTL wording.
6. **Unfinished parts are stated more firmly** (password recovery, offline/outbox, prayer times, cash
   engine, education, registration QR, Drive) together with the reasons.
7. **New §5: production prerequisites as a gate**, including the remaining `localStorage` session
   limitation.
8. **The document is translated** into English, Arabic, and Simplified Chinese; the Indonesian
   version remains the reference text.

### 7.2 Incremental roadmap

| Stage | Content | State as of v1.1 |
| --- | --- | --- |
| 0 | Audit and inventory of the actual state | **Done** — `docs/audit-temuan.md`, `MEMORIA.md`, ADRs |
| 1 | Organisation foundation: organisation, institutions, cross-institution membership, roles, permissions, data separation | **Nearly done** — organisation-level roles remain (`0010`, ADR 0002) |
| 2 | Session security & account recovery: `HttpOnly` cookie, password recovery, e-mail verification | **Next** — production prerequisite |
| 3 | Cash & finance engine: per-institution categories, transaction evidence, restricted funds, reports, audit trail | Not started |
| 4 | Activities, agenda, inventory | Not started |
| 5 | Education: TPQ, formal madrasah/MDT, pesantren — after child data protection | Design only |
| 6 | Prayer times & `scheduled()` handler | Half: the notification channel already exists |
| 7 | Offline sync (IndexedDB + outbox), conflict resolution | Not designed in code |
| 8 | Hardening & expansion: further security audit, self-host, quota monitoring, real device testing | Partial |

This order is not a promise of dates. What binds is the **condition**: stage 3 and later do not go
to production before the prerequisites in §5 are met.

### 7.3 Release criteria for v1.0 (production)

A production release is announced only if every item below is proven, not assumed:

1. `npm test` fully green, E2E `tests/e2e/jalankan-semua.mjs` fully green, and the backup adversarial
   audit with no leaks.
2. Sessions no longer in `localStorage`; self-service password recovery exists.
3. Web Push proven to work in the production environment on at least two kinds of device.
4. Real Android and iOS device testing documented.
5. A written migration, rollback, and quota-monitoring plan approved by the project owner.
6. §6 reviewed by legal counsel and a muamalah fiqh expert.

---

*AMANAH COMMUNITY | White Paper v1.1 — Pre-release Draft · 20 December 2026 · English translation · MIT licence.*
