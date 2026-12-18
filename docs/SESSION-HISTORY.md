# Session history

A chronological record of what the owner asked for, what was decided, and what was verified. Newest session last. **Append a new dated section** for every working session. `AGENTS.md` holds the current consolidated state.

---

## Session 1 — 2026-12-18 (Copilot CLI, session `434ab4e9-a004-4a46-bd2e-10c10620f8a0`)

### Request 1: build the reviewer (original prompt)

The owner asked for an agent that reads all Core Identity **Pending Approvals** daily and produces an HTML report. It must be deterministic to avoid spending tokens; Playwright MCP or an API were suggested. Highlighting rules covered ANF-Kusto-Reader (terms, WorkIQ org chart, `v-` red, Jean Ghanem's org green, other FTEs including CSS/ACE yellow) and ANF-BillingData-Reader (Paulo Costa plus a `b-` account means yellow with the justification visible; everything else red). Every request needs a direct Org Explorer link. **Full verbatim text: `prompt/prompt.md`.**

What was built (an initial draft existed, then was fixed and verified live in this session):
- A Node.js + Playwright collector (Edge persistent profile), WorkIQ via `agency mcp workiq` (`fetch` tool → Graph users/manager chain), a rules engine, an HTML report and a Windows scheduled task.
- **Billing rule fix:** the draft only checked the manager. It now requires *direct manager = Paulo Costa **and** a `b-` UPN* for yellow, and notes NetApp affiliation.
- **Org Explorer link:** there is no public documentation for a per-person link. The owner pasted their copied link (`outlook.cloud.microsoft/host/1f8c20f5…/096f3341…?deeplink=mail/…`); the second GUID turned out to be the app entity, not a person. Reading Org Explorer's own JavaScript showed that "Copy profile link" builds `https://outlook.office.com/host/1f8c20f5-d70f-4f8e-93e1-31d8fce0c8c9/096f3341-6ebc-45ac-b97f-e28aecd40b66/<aadObjectId>`. This was verified by opening Jean Ghanem's and Paulo Costa's charts. It is configured as `orgLinkTemplate` with `{id}`.
- **Sign-in:** the owner allowed opening Edge with their account (the Entra-joined PC signs in automatically). It reached Core Identity; the Pending Approvals queue was **empty (0)**.
- **Core Identity is Blazor Server.** The draft's guard blocked the `/_blazor` WebSocket and the `/signin-oidc` POST, so the page could never load in scheduled runs. Both were fixed. Live markers were mapped: the Pivot tab count ` (N)` and the "No pending approvals" text. The count parser accepts parentheses.
- The page timeout was raised from 20 s to 60 s after one intermittent preflight failure. The run now prints the cause of failures, and saves `portal-snapshot.html` when collection fails, for selector mapping.
- The scheduled task **"Core Identity Access Review"** was installed for 08:00 daily. A triggered run succeeded (LastResult 0).
- **Not verifiable yet:** the row and field selectors, because the queue was empty. The first real request makes the run fail safely and saves a snapshot.

### Request 2: "to make sure, this is not approving or rejecting any request and must never do."

- An honest finding: allowing the Blazor circuit also meant **all UI clicks (Approve/Reject included) could travel over that WebSocket**, so only code discipline prevented approvals.
- **Hardened:** page→server frames containing `BeginInvokeDotNetFromJS` (every UI event) are now dropped, except a single, 5-second click allowance used only for the collector's exact-name `Next`/`Next page` pagination. All non-read HTTP is aborted on every host (MSApprovals included), except sign-in and `/_blazor/negotiate`. HTTP fallback transports are blocked.
- **Live proof:** an unguarded click on the "Pending Requests" tab switched it (`aria-selected=true`). With the guard on, the same click was dropped (`false`), and the queue still loaded.
- A test was added for `allowFrame`/`allowHttp`. The README has a "Read-only guarantee" section. The interactive `setup:portal` window has no guard (by design; the owner controls it).
- **Standing rule: never approve, reject or modify anything.**

### Request 3: "…how AI is attached to it… was it even required to have AI at all…?"

Answer given:
- **No model runs at runtime.** Playwright reads the page. WorkIQ is used only through its structured `fetch` (Graph) tool, so no tokens are spent. The rules are fixed code. The report is a template.
- AI was used **at build time**: discovering the undocumented Core Identity and Org Explorer behaviour, translating the policy into rules, and writing tests and the guard.
- Optional future AI uses, only on new request IDs: judging the plausibility of business justifications, finding location hints for `v-` accounts (still red regardless), and repairing selectors when the portal changes. **None implemented**; the owner accepted the deterministic design.

### Request 4: "…have this report be sent to me by email every day? With the same experience… in the email body?"

- Implemented `mailSelf()` in `src/workiq.js`: WorkIQ `do_action` → `/me/sendMail`, recipient resolved from `/me` (self only), `saveToSentItems: false`. No model, no new auth.
- `src/report.js` was rewritten to **email-safe HTML** (inline styles and tables; no CSS variables, pseudo-elements or flex), so the browser file and the email body are identical.
- Config `"email": true`. Subjects: `[Action needed]` (any red), the normal summary, or `[Run failed]`. If email delivery fails, the run is marked failed and the local report is still saved.
- **Verified:** a sample email with red, yellow and green cards was sent and rendered in Outlook on the web (colours, badges, org-chart boxes, links; dark mode adapts). A real `npm run review` emailed the 0-pending report.
- **Discovery:** the inbox had "CoreIdentity – Request# 72800848 is pending your approval" from `msaemail@microsoft.com`, linking to `https://msapprovals.microsoft.com/73/72800848`. Core Identity approvals are integrated with **MSApprovals**. A read-only probe found MSApprovals `GET api.msapprovals.microsoft.com/api/v1/summary` returned `[]`, so the request had already been handled and "0 pending" was correct.
- Offered an **MSApprovals cross-check** (GET `summary`, warn if CoreIdentity tenant-73 items are missing from Core Identity's tab). **The owner declined for now** ("no").

### Request 5: "save everything we discussed in this session and save in the repo so next time… you would understand from where we stopped…"

- Created `AGENTS.md` (loaded automatically by Copilot CLI) with the rules, architecture, verified facts, status and open items.
- Created this file. The original request was already saved in `prompt/prompt.md`.
- Nothing has been committed yet (`main` has no commits). Ask the owner before committing or pushing.

### Where we stopped

Everything works live, except the per-request row and field selectors, which can only be mapped once a real pending approval exists. See "Open items" in `AGENTS.md`.
