# Fumibako（文箱）: document and contract management

A Japanese-language system for keeping a company's contracts and documents in order. It registers a
contract straight from its Word or PDF file, keeps every version of every document, sends drafts
through an approval route that is worked out from the document itself, controls who may open what,
warns the people responsible before a contract ends or renews itself, searches titles, properties
and full text in one box, and keeps a tamper-evident record of everything that happens.

All the data is synthetic. "サンプル商事株式会社", its departments, its 55 business partners and every
person in it are made up. `npm run db:seed` creates them by simulating twelve years of contracts,
drafts, approvals, renewals, meeting minutes and reports, and generates real PDF and Word files for
them. The system runs locally on `localhost`. It is not deployed anywhere.

## What it does

| Area | What happens |
|---|---|
| Contract registration | Drop a contract (.docx or .pdf). The text is extracted and the partner, period, amount, automatic renewal, renewal term and notice period are read out of it, each shown with the sentence it came from. The document type is suggested from keywords. The partner is matched against the partner list (or added). Everything is editable before it is saved as draft 0.1 with a contract number (CT-YYYY-NNNN). |
| Document classification | 11 document types (contracts, memoranda, statements of work, purchase orders, rules, minutes, reports), each with a retention label. Libraries per department, plus company-wide rules and a confidential board library. Tags, partner, department and confidentiality (公開 / 社内 / 機密) on every document. |
| Version control | Drafts are numbered 0.1, 0.2 … and published versions 1.0, 2.0 …. Check-out locks a document so only one person saves the next version; check-in asks what changed. Any earlier version can be viewed, downloaded or restored as a new version. Each version keeps a snapshot of the document's properties as they were when it was saved, and the history highlights what changed between snapshots. |
| Comparison | Two versions are compared sentence by sentence (Japanese sentence boundaries, brackets respected); a sentence replaced by another is compared character by character, so a changed amount or day stands out. |
| Approval | Submitting a draft runs the "承認ルートの決定" flow: the submitter's manager always; legal for contracts and confidential documents; an executive when the amount is ¥10M or more (configurable). Self-approval is skipped and repeated approvers are merged. The last approval publishes the draft as the next major version and makes the contract 有効. Rejection needs a reason and sends the draft back. Approvers are notified in the app and by mail. |
| Access control | Libraries grant read / edit / full control to everyone, a department, a role or a person. A document inherits its library's permissions or gets its own; marking it 機密 makes them its own automatically. People on a document's approval route may read it. Admins and auditors read everything. A refusal is answered as "not found" and recorded. |
| Expiry alerts | A daily flow (08:00 Japan time) finds contracts crossing the thresholds: 90 / 60 / 30 / 7 days before the end, and 30 / 14 / 7 days before the last day to refuse an automatic renewal. Each threshold is sent once, in one digest per person; within 30 days their manager gets it too. Ended contracts are renewed or closed automatically according to their terms. |
| Full-text search | One box searches title, partner, department, type, contract number, file name and the text of the current version. Prefixes narrow it (`相手:青葉`, `部署:営業`, `種別:NDA`, `状態:承認済`, `年:2025`, `満了<2027-03-31`, `タイトル:`, `本文:`, `"exact phrase"`, `-exclude`); a partial name is resolved to the real one and shown back. Facets with counts, highlighted matches, relevance or date order. Results are trimmed by permissions inside the search engine, so counts and facets never reveal documents the reader cannot open. |
| Revision history | Every document has its own trail: registration, versions, property changes (field by field), permission changes, check-outs, approvals, downloads and refused access. |
| Audit reporting | The audit log is append-only (a database trigger refuses updates and deletes) and hash-chained: each record holds the hash of the one before, and "改ざんを検証" recomputes the chain. The report shows activity per day, per action and per person, refused access, views and downloads of confidential documents, and failed sign-ins for any period, with a filtered log and a CSV export (BOM for Excel, spreadsheet formulas neutralised). |
| Retention | Retention labels (e.g. contracts: 10 years after the end; reports: 5 years after creation). A weekly flow lists what is due and tells legal. Nothing is deleted automatically: legal reviews and moves it to the trash, and a legal hold blocks that. |
| Flow history | Every automatic run (expiry alerts, approval routing, retention review, search re-indexing) is stored with its steps and their results, and can be run by hand. |
| Roles | 管理者 (everything), 法務 (all contracts, approvals, retention, settings read-only), 監査 (reads everything, audit report), 管理職 and 一般 (their libraries). |

## How the brief's suggested tools map to this build

The brief suggested SharePoint Online, Microsoft Graph API, Power Automate, TypeScript/React,
SharePoint Search, Microsoft Entra ID and optionally Azure AI Search. This build uses TypeScript and
React; it does not use SharePoint, Microsoft Graph, Power Automate, Entra ID or Azure. The same jobs
are done with an open stack:

| Suggested | Here |
|---|---|
| SharePoint Online (libraries, versions, metadata, permissions) | PostgreSQL 16: libraries, documents, versions with property snapshots, library and document permissions; files stored once per SHA-256 on disk |
| Microsoft Graph API | Not used. The app's own REST API (Fastify) does the reading and writing |
| Power Automate (flows) | A small flow engine in TypeScript (`server/flows`) that records each run and its steps, an in-process daily scheduler, and `npm run flow` for cron |
| SharePoint Search / Azure AI Search | Meilisearch 1.x with Japanese tokenisation, permission filters, facets and highlights |
| Microsoft Entra ID | Not used. Local accounts with scrypt-hashed passwords and an httpOnly session cookie; roles, departments and managers are kept in the database |
| Outlook mail | nodemailer over SMTP. Locally it goes to Mailpit, which keeps every message in a web inbox and sends nothing outside |

## Stack

- Server: Node.js 22+, TypeScript, Fastify 5, Kysely with PostgreSQL 16, zod.
- Search: Meilisearch (JavaScript client).
- Files: mammoth (Word text and preview), pdf.js (PDF text on the server, page rendering in the browser), sanitize-html.
- Web: React 19, React Router, TanStack Query, Recharts, lucide icons, Vite.
- Sample files: pdfkit and docx generate the seeded contracts, minutes and reports.
- Tests: Vitest (unit and integration against a real database and search index), Playwright (system Google Chrome), ESLint, tsc.

## Run it

```bash
npm install
scripts/services.sh start fumibako_test fumibako_e2e   # PostgreSQL 16 (localhost:5439), Meilisearch (localhost:7711), Mailpit (no root needed)
npm run db:seed                                         # synthetic data up to today; wipes the database first (about 40 s)
npm run build
npm start                                               # http://127.0.0.1:8011
```

`scripts/services.sh` looks for `pg_ctl`, `meilisearch` and `mailpit` on `PATH` or in `~/.local/opt`
(set `PG_BIN`, `MEILISEARCH` or `MAILPIT` otherwise). Mailpit's inbox is at http://127.0.0.1:8036.

For development, `npm run dev` runs the API with reload and Vite on http://127.0.0.1:5181.

`npx tsx scripts/demo-files.ts` writes two drafts of a new contract into `var/demo-files` for trying
the registration wizard and check-in.

### Sign in

Every demo account uses the password `fumibako-demo`. The sign-in page lists them.

| Account | Who |
|---|---|
| `ogawa@fumibako.example` | 小川 美咲, sales (一般) |
| `ishida@fumibako.example` | 石田 健太, head of sales (manager approver) |
| `morimoto@fumibako.example` | 森本 彩, legal (legal approver) |
| `takagi@fumibako.example` | 高木 正人, director (executive approver) |
| `fujii@fumibako.example` | 藤井 誠, internal audit |
| `admin@fumibako.example` | 渡辺 浩二, system administrator |

### Settings

| Variable | Default |
|---|---|
| `DATABASE_URL` | `postgres://fumibako@localhost:5439/fumibako` |
| `MEILI_URL`, `MEILI_MASTER_KEY`, `MEILI_INDEX` | `http://127.0.0.1:7711`, the local development key, `fumibako_documents` |
| `HOST`, `PORT`, `ORIGIN` | `127.0.0.1`, `8011`, `http://127.0.0.1:8011` (used in mail links and the cross-site check) |
| `SMTP_HOST`, `SMTP_PORT`, `MAIL_MODE` | `127.0.0.1`, `1036`, `smtp` (`off` sends no mail; notifications in the app still work) |
| `FUMIBAKO_VAR_DIR` | `var` (stored files) |
| `FUMIBAKO_SCHEDULER` | on; `0` turns off the daily scheduler (use `npm run flow expiry` from cron instead) |
| `FUMIBAKO_TODAY` | unset; `YYYY-MM-DD` fixes "today" for demonstrations and tests |

Alert thresholds, the daily run time, the executive-approval amount and the approvers are edited on
the 設定 page.

## Tests

```bash
scripts/check.sh      # types, lint, unit + integration tests, end-to-end tests
```

- Unit tests: version numbering, permission resolution, contract term extraction, expiry thresholds,
  retention, the search query language, approval routing and the sentence diff.
- Integration tests run the API in process against their own seeded database (`fumibako_test`) and
  search index: sign-in and the cross-site check, registration from a Word file with a Japanese file
  name, check-out, versions and comparison, the approval route for a ¥14.4M contract up to the
  published 1.0, rejection, search trimming, confidential documents, alerts sent once, the
  append-only audit log, detection of an edited audit record, and the CSV export.
- End-to-end tests drive Google Chrome through the same paths with Playwright on port 8021 and the
  `fumibako_e2e` database.

## Layout

```
server/      Fastify app, routes, services (documents, contracts, approvals, search, audit, mail), flows, scheduler
shared/      code used by both sides: versions, permissions, contract terms, retention, search query, diff
web/src/     React pages and components
scripts/     seed data and sample-file generator, migrations, flows by hand, local services, checks
tests/       unit, integration and end-to-end tests
```
