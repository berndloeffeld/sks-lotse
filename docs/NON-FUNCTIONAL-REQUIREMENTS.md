# Sizing and non-functional requirements

Expected load and the non-functional requirements (NFRs) the project already meets.

Numbers marked **assumption** are estimates. Replace them with the real ones from the daily KPI report ([ADR-0032](adr/0032-daily-kpi-report.md)).

## 1. Sizing

Basis: ~5,000 SKS licences a year (given), so roughly 6,000 exam candidates including retakes. ~70 % of them learn digitally (~4,200), and at least two established competitors share that market. **Assumption:** SKS Lotse reaches up to 30 % of the digital learners.

| | Low (5 %) | Medium (15 %) | **High (30 %, planning figure)** |
|---|---|---|---|
| New accounts per year | ~210 | ~630 | **~1,260** |
| Active at once, average / season peak | ~30 / ~80 | ~100 / ~240 | **~190 / ~485** |
| Online at once, peak | 4–8 | 12–24 | **25–50** |

Derivation: a learner is active for 6–10 weeks; the season peak (February to May) is ~2.5 × the average; 5–10 % of the peak-active accounts are online in the same minute.

Derived load (planning figure):
- **Requests:** peak ~4–8 req/s, from ~100–150 calls per 30-minute session. The single worker should carry ~50–100 req/s; **not measured**.
- **Data:** under 300 MB. `question_progress` ≈ accounts × ~540 questions ≈ 680k rows; the catalog has ~638 raw questions ([ADR-0017](adr/0017-official-topic-taxonomy-and-seemannschaft-merge.md)). Kartenaufgaben add ~18 short rows per completed sheet (`chart_attempt_tasks`, [ADR-0052](adr/0052-chart-exercises-from-reviewed-yaml.md)); their exercises (solutions as text, [ADR-0053](adr/0053-chart-solutions-transcribed-as-text.md)) and the few drawings and the PDF cut of every task and solution (about 7 MB for ten sheets, loaded only for the current task, [ADR-0063](adr/0063-chart-task-original-beside-the-form.md)) are static files, not database rows.
- **Lotsen-Checks:** up to ~10,000 a year, at most 5 in flight at once, catalog and Kartenaufgaben together. A Kartenaufgaben check ([ADR-0058](adr/0058-lotsen-check-for-chart-exercises.md)) runs on a stronger model with a longer prompt: a few seconds instead of about two (a catalog check, [ADR-0066](adr/0066-lotsen-check-with-topic-context-on-haiku-5-5.md): median 2.2 s, at most ~11 s measured, 15 s timeout), up to its 45 s timeout, holding its slot (and a worker thread) as long. A whole exam's check ([ADR-0072](adr/0072-lotsen-check-for-a-whole-exam.md)) is up to 30 catalog checks in one background run, at most 2 at a time and retried when the slots are busy, so it never takes more than 2 of the 5 slots; at most 3 such runs per learner and day.
- **Login mails:** ~4,000–6,000 a year (7-day session, no refresh token).

## 2. Non-functional requirements

| Area | Requirement |
|---|---|
| Security | Login required for anything stored; the catalog by topic is open, served statically, with no open API route for it |
| | Hashed, short-lived, purpose-bound email codes |
| | Session cookie not readable by scripts, `__Host-` prefixed when deployed; logout ends all sessions |
| | Every route needs a session unless listed as public |
| | After login, only a path of the app itself is accepted as the return target (no open redirect) |
| | Layered abuse protection (IP and email limits, blocklists) |
| | Admin: allowlist plus TOTP (one code per day; export and deletion need one from the last 5 min) |
| | Enforced CSP, HSTS, frame denial (API responses: `default-src 'none'`) |
| | Request bodies capped before they are read (413 over 64 KB, 1 MB for the Stripe webhook) |
| | security.txt (RFC 9116) with the reporting contact |
| | Prompt-injection hardening of the AI check |
| | No secrets in the git repository |
| | Continuous security scanning |
| | No merge with a known-vulnerable dependency (pip-audit, npm audit high+) |
| Privacy | Deletion and export of personal data |
| | A retention limit for personal data that outlives the account (blocked addresses: 24 months) |
| | EU hosting; Anthropic (US) under a data processing agreement |
| Availability | Readiness check; traffic only to a deploy that passes it |
| | Monitoring and status page (partly: no target) |
| | Configurable maintenance mode |
| Performance | Catalog served from memory; cap on concurrent LLM calls (shared by both kinds of Lotsen-Check) |
| | Prerendered public pages, incl. the catalog by topic and the Kartenaufgaben (guests cause no API load beyond the session check), cached hashed assets, self-hosted fonts |
| | One instance, one worker, on purpose |
