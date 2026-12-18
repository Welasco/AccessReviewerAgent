# Project context for AI agents (read this first)

This file is loaded automatically by GitHub Copilot CLI. It records **everything decided and verified so far**, so a new session can continue where the last one stopped. The full chronological history, with the owner's requests quoted verbatim, is in `docs/SESSION-HISTORY.md`. The original request is in `prompt/prompt.md`. Read both before making design changes.

Owner: Victor Santana (`vsantana@microsoft.com`), the approver for these requests in Core Identity.

## What this project is

Core Identity Access Reviewer: a **read-only, deterministic** daily triage of the owner's Core Identity **Pending Approvals** (https://coreidentity.microsoft.com). It produces a colour-coded HTML report (red / yellow / green) and emails it to the owner. A Windows Scheduled Task runs it every day.

## Non-negotiable rules (owner's explicit instructions)

1. **Never approve, reject, or modify any request. Ever.** The owner said: *"this is not approving or rejecting any request and must never do."* Do not add any code path that clicks, submits or calls approve/deny/reject/cancel in Core Identity, MSApprovals or anywhere else. Keep the read-only guard in `src/portal.js` intact (see "Read-only guard"). When probing live sites during development, use headless, no-click, write-blocked browsers.
2. **Deterministic, with no AI at runtime.** The daily run must not call an LLM or spend tokens. AI (Copilot) is used only at development time: discovering undocumented formats, writing code, repairing selectors. The owner understands and agrees that runtime AI is not required. Optional AI ideas, not implemented: judging free-text justifications, location hints for `v-` accounts, repairing selectors after portal changes. Any of these would run only on new request IDs, never daily on the same content.
3. **Email goes only to the signed-in user's own mailbox** (resolved from `/me`). There is no configurable recipient.
4. Do not commit `review.config.json` (it is git-ignored), the Edge profile, reports, or snapshots. They contain internal or authenticated data.

## Review rules (implemented in `src/review.js`)

| Group | Red | Yellow | Green |
|---|---|---|---|
| `ANF-Kusto-Reader` | Any `v-` account (vendor), or a directory country in China, Cuba, Iran, North Korea, Russia or Venezuela. A vendor whose US location can't be established gets an explicit warning. | Everything not red or green: FTEs outside Jean Ghanem's chain (CSS, ACE, others), or any missing evidence (no FTE status, no acknowledgement, unknown country, WorkIQ failure). | Confirmed FTE (`employeeType` in `fteTypes`) **with Jean Ghanem (`jeanghanem@microsoft.com`) anywhere in the manager chain**, explicit terms acknowledgement captured, and a recognised, non-restricted country. |
| `ANF-BillingData-Reader` | Not (direct manager is Paulo Costa **and** `b-` account). | Direct manager is Paulo Costa (`pmarques@microsoft.com`) **and** the UPN starts with `b-`. NetApp affiliation (company, department or display name containing "NetApp") is noted. The business justification is shown prominently. | Never. |
| Anything else | — | Manual review | Never |

Kusto terms text (shown in the report): *"I acknowledge I am not working in these countries (China, Cuba, Iran, North Korea, Russia, Venezuela) I also acknowledge I am not a vendor (v-account) working outside of the United States"*.

Every card shows: the group, the requester, the reasons, the business justification, the WorkIQ profile, the direct manager, the terms acknowledgement (Kusto only), a **graphical reporting chain** (manager → report boxes with ↓ arrows), a link to Core Identity, and a **direct Org Explorer link**.

## Architecture

```
Scheduled Task (daily 08:00, user context) → node src/run.js
  ├─ src/portal.js   Playwright + Microsoft Edge, persistent profile, headless, read-only guard → pending requests
  ├─ src/workiq.js   spawns `agency mcp workiq` (JSON-RPC over stdio):
  │                   - tool `fetch`     → Graph /users/{upn}, /users/{id}/manager (walks the full chain)
  │                   - tool `do_action` → /me/sendMail (email to self)
  ├─ src/review.js   fixed rules → tier + reasons
  ├─ src/report.js   email-safe HTML (inline styles + tables only); Org Explorer links
  └─ src/run.js      orchestration, atomic save of latest.html, email, failure reports, portal snapshot on failure
scripts/install-daily-task.ps1   live preflight, then registers task "Core Identity Access Review"
test/reviewer.test.js            node --test (rules, WorkIQ chain, HTML safety, Edge collector fixture, read-only guard)
```

Local state, all under `%LOCALAPPDATA%\CoreIdentityAccessReviewer\`:
- `edge-profile\`: signed-in Edge profile (Entra-joined PC; SSO works automatically).
- `latest.html`: latest report, replaced on every run.
- `portal-snapshot.html`: written when portal collection fails. Use it to map selectors.

Commands: `npm ci`, `npm test`, `npm run review` (live run plus email), `npm run setup:portal` (interactive sign-in window, **no guard**), `.\scripts\install-daily-task.ps1 -At 08:00`.

## Verified facts (checked live on 2026-12-18; don't re-discover)

- **Core Identity requires corporate network access** (Azure VPN "MSFT-AzVPN-Manual" or GSA Private Access). It is a **Blazor Server** app: the UI is driven over the `wss://coreidentity.microsoft.com/_blazor?id=…` WebSocket using the `blazorpack` (MessagePack) protocol. Sign-in ends with a POST form to `/signin-oidc`. HTTP setup uses POST `/_blazor/negotiate`.
- **Every UI action, Approve and Reject included, is sent page→server as a `BeginInvokeDotNetFromJS … DispatchEventAsync {"eventName":"click"}` frame.** No REST call is involved.
- **Read-only guard (`openPortal`, non-setup mode):**
  - drops every WebSocket frame containing `BeginInvokeDotNetFromJS`, except one click allowance valid for 5 s, granted only for the collector's own pagination control with the exact accessible name `Next` / `Next page`;
  - aborts every non-GET/HEAD/OPTIONS HTTP request on every host, except the login hosts, Core Identity `/signin-oidc` and `/_blazor/negotiate`; Blazor's HTTP fallback transports are blocked;
  - closes any other WebSocket.

  Verified live: with the guard on, clicking the "Pending Requests" tab was dropped (the tab stayed unselected) while the page still loaded and read the queue. Without the guard, the same click switched the tab.
- **Pending Approvals markers (live):** the tab is `[role=tab][name="Pending Approvals"]` (BlazorFluentUI Pivot). Its count is `.ms-Pivot-count`, rendered as ` (N)`; the parser strips the parentheses. The empty state is the text `No pending approvals`. Config `pendingMarker` = selected tab's count, `total` = the tab's count, `empty` = `text="No pending approvals"`.
- **Org Explorer per-person link** (the format "Copy profile link" produces, read from the Org Explorer bundle and verified by opening Jean Ghanem's and Paulo Costa's charts):
  `https://outlook.office.com/host/1f8c20f5-d70f-4f8e-93e1-31d8fce0c8c9/096f3341-6ebc-45ac-b97f-e28aecd40b66/{id}`, where `{id}` is the **Entra object ID** from WorkIQ. Fallback when the ID is unknown: `https://aka.ms/orgexplorer` plus the UPN to search. The Teams deep link `teams.microsoft.com/l/entity/<app>/<id>` ignores the person, so don't use it.
- Known IDs: Jean Ghanem `8e7e2778-7c25-45ef-851a-6a1a4be39cd6` (VP Engineering, reports to Maneesh Sah). Paulo Costa `271e93bc-a84e-4640-bb52-9026fe004282` (reports to Jean Ghanem; his directs are mostly "(NETAPP INC)" `b-` accounts).
- **WorkIQ** is used only through structured tools (`fetch`, `do_action`), so it costs no model tokens. `agency mcp workiq` must be authenticated. Graph `$filter` combined with `$orderby` on `/me/messages` fails with `InefficientFilter`; use `/me/mailFolders/inbox/messages` with `$orderby` instead.
- **Email rendering:** verified in Outlook on the web (light and dark). The report uses no CSS variables, pseudo-elements or flex, so classic Outlook's Word engine renders it too. Subjects: `[Action needed] …` if any red, `… N pending (…) - YYYY-MM-DD` otherwise, `[Run failed] …` on failure.
- **MSApprovals integration:** Core Identity shows a banner saying Groups/Entitlements approvals are integrated with **MSApprovals**. Approval notification emails come from `msaemail@microsoft.com` and link to `https://msapprovals.microsoft.com/73/<requestId>` (tenant 73 = CoreIdentity). MSApprovals' read-only API `GET https://api.msapprovals.microsoft.com/api/v1/summary` returns the user's pending items across tenants (`[]` when none). Its sign-in uses POST `/.auth/login/aad/callback`.
- Scheduled task `Core Identity Access Review` is installed: daily 08:00 local, runs `node src/run.js` as the user, interactive logon, `StartWhenAvailable`. A manual trigger succeeded with LastResult 0.

## Current status (end of session 1, 2026-12-18)

Done and working live: collection of the Pending Approvals count and empty state, read-only guard, WorkIQ org chain, review rules, HTML report, direct Org Explorer links, daily email, scheduled task. 5/5 tests pass. Real runs on 2026-12-18 reported 0 pending (correct; MSApprovals also showed none).

### Open items (next steps)

1. **Map row and field selectors.** `portal.rows` and `portal.fields` (`id`, `url`, `upn`, `group`, `justification`, `attestation`) in `review.config.json` are **placeholders** that couldn't be verified while the queue was empty. The first run with a real pending approval fails safely: the report says "Run failed", and the run saves `%LOCALAPPDATA%\CoreIdentityAccessReviewer\portal-snapshot.html`. Map the real selectors from that snapshot. Likely a BlazorFluentUI DetailsList (`.ms-DetailsRow`). Also decide whether `details` (a per-request detail page) is needed, and whether an explicit Kusto terms acknowledgement exists. If it doesn't, leave `attestation` unmapped so it's reported as "Not verified".
2. **Pagination:** `next`/`nextName` are unverified (the example config still has placeholder `next` selectors; the live config has none). Verify once enough requests exist.
3. **`fteTypes`:** confirm the real WorkIQ `employeeType` value for FTEs in this tenant (currently `employee`, `fte`, `full time employee`).
4. **MSApprovals cross-check:** offered; the owner said **no for now**. Idea: also read `api/v1/summary` (GET only) and warn if MSApprovals has CoreIdentity (tenant 73) items that Core Identity doesn't show. Raise it again only if a mismatch is seen.
5. Nothing is committed yet: branch `main` has no commits; remote `origin` is `https://github.com/Welasco/AccessReviewerAgent.git`. Ask before committing or pushing.

## Working conventions

- Node.js 22+ ESM, no build step, single dependency `playwright` (it uses the installed Edge via `channel: 'msedge'`). Tests use `node:test` + `node:assert/strict`, all in `test/reviewer.test.js`. Add focused cases there.
- HTML must stay email-safe: inline styles and tables only. Escape all data with `esc()`. Keep the CSP meta tag.
- The collector must fail loudly, never report "0 pending" without confirming the empty state or the count.
- On Windows, write files without a BOM when possible; `run.js` strips a UTF-8 BOM from `review.config.json`.
- Update `README.md` (user docs), this file (agent context) and `docs/SESSION-HISTORY.md` (append a new dated session section) whenever behaviour or decisions change.
