# Core Identity Access Reviewer

> Working on this with an AI agent? Project context, decisions and open items are in [AGENTS.md](AGENTS.md) (loaded automatically by Copilot CLI). The full history is in [docs/SESSION-HISTORY.md](docs/SESSION-HISTORY.md).

Read-only daily triage for your Core Identity **Pending Approvals** queue. Node.js collects the queue with Playwright, calls WorkIQ's structured `fetch` tool over Agency MCP, and writes a local HTML report. No model is called, no approvals or denials are submitted, and directory lookups are reused within each run but refreshed on the next run.

## One-time setup on Windows

1. Use Node.js 22+, Microsoft Edge, and an authenticated [Agency](https://aka.ms/agency) CLI with WorkIQ access. Run `npm ci`.
2. Run `npm run setup:portal`. In the dedicated Edge window, complete your normal Microsoft sign-in and open **Pending Approvals**, then press Enter in the terminal to save the profile. Use the same Windows account for setup and scheduling. Repeat sign-in if Microsoft expires the session.
3. Copy `review.config.example.json` to `review.config.json`. The sample selectors are **illustrative, not the live portal contract**. Use Edge DevTools on the authenticated queue to configure the actual `pendingUrl` and selectors. Run `npm run review` and compare the reported count, request IDs, and details with the live queue before scheduling.
4. From PowerShell, run `.\scripts\install-daily-task.ps1 -At 08:00`. It runs a live preflight before registering a daily task at the machine's local time. That task runs as the signed-in user without storing a password; the machine must be available and the user signed in. If the run misses its scheduled time, Windows can start it later when available.

Open `%LOCALAPPDATA%\CoreIdentityAccessReviewer\latest.html`. Each run replaces the previous report; if queue collection fails, the file says so rather than showing an empty queue. WorkIQ errors are flagged on affected requests and return a nonzero exit code. The Edge profile and HTML report contain authenticated state or internal review data; keep both local to your Windows account.

### Mapping the queue

- `pendingMarker` must match **only the loaded Pending Approvals view**, not a generic heading visible during loading or on other tabs. `rows` should match only request rows. `empty` must match an explicit visible empty-state message.
- Set `total` to a standalone number (optionally with comma separators) for **all** pending approvals, not the current page. Alternatively set `end` to a visible explicit end-of-pagination marker. For a disabled **Next** button that stays visible on the final page, `end` can select that disabled control. Set `next` and `nextName` for an enabled, accessible **Next** or **Next page** control. Keep the Pending Approvals view unfiltered. Missing or contradictory pagination evidence fails the run.
- Each row needs a stable `id` or a distinct same-origin `url`. Use an actual review link for `url` if available. The final request must have its exact requester UPN and resource group. Field selectors may read text, or use `{"selector":"…","attribute":"…"}`. If fields are only on the request detail page, add `details` inside `portal`, with `ready` selecting the loaded detail view and `fields` mapping the detail values. The collector opens only same-origin links and blocks non-read HTTP methods to Core Identity in scheduled mode.
- Map `attestation` only to an explicit portal acknowledgement of the **ANF-Kusto-Reader** terms, and set `attestationValue` to its exact positive display/attribute value. Do not map the terms prompt itself or search for the quote in justification text. If Core Identity exposes no explicit acknowledgement, omit that mapping: it will be reported as unverified. Set top-level `fteTypes` to the verified WorkIQ `employeeType` values for FTEs in your tenant; missing employment type never counts as FTE.
- `orgLinkTemplate` links each requester directly to their Org Explorer chart in Outlook: `https://outlook.office.com/host/1f8c20f5-d70f-4f8e-93e1-31d8fce0c8c9/096f3341-6ebc-45ac-b97f-e28aecd40b66/{id}`, where `{id}` is the requester's Entra object ID from WorkIQ. This is the format Org Explorer's **Copy profile link** produces; it was verified to open the correct person. If WorkIQ cannot resolve the object ID, the report links to `https://aka.ms/orgexplorer` and shows the exact UPN to search. The WorkIQ manager chain is always shown inline.
- **Read-only guarantee.** The reviewer never approves, rejects, or changes any request. The code contains no approve or reject action, and scheduled runs also enforce this at the browser level. Core Identity is a Blazor Server app, so every button press (Approve and Reject included) travels over its `/_blazor` WebSocket as a `BeginInvokeDotNetFromJS` message. The guard drops all of those messages. The one exception is a single click allowance, valid for 5 seconds, which the collector grants only for its own pagination control, and only when that control's accessible name is exactly `Next` or `Next page`. Every non-read HTTP request is aborted on every host, including MSApprovals, except sign-in (`login.microsoftonline.com`, Core Identity `/signin-oidc`) and the Blazor `/_blazor/negotiate` handshake. Blazor's HTTP fallback transports are blocked, so a run without WebSocket fails rather than bypassing the guard. Live check: a click on a Core Identity tab was dropped by the guard while the queue still loaded. The guard does not apply to `npm run setup:portal`, the interactive window you use to sign in.
- Live markers verified against the portal: `pendingMarker` / `total` use the **Pending Approvals** tab count (`[role=tab][name="Pending Approvals"] .ms-Pivot-count`, rendered as ` (N)`), and `empty` is the "No pending approvals" message. Row and field selectors could not be verified while the queue was empty. The first run with real pending approvals fails safely (it never reports an empty queue) and saves `%LOCALAPPDATA%\CoreIdentityAccessReviewer\portal-snapshot.html`; map `rows` and `fields` from it once.

## Daily email

With `"email": true` in `review.config.json`, each run also emails the report to the signed-in account's own mailbox (resolved from `/me`; there is no configurable recipient). It is sent with WorkIQ's `/me/sendMail` action over the same Agency MCP connection used for directory lookups. No model is involved and it costs no tokens. The email body is the same HTML as `latest.html`: inline styles and table layout only, so classic Outlook, Outlook on the web and browsers render the same colour-coded cards, org chart and links. Subjects:

- `[Action needed] Core Identity access review - N pending (…) - YYYY-MM-DD` when any request is red
- `Core Identity access review - N pending (…) - YYYY-MM-DD` otherwise
- `[Run failed] Core Identity access review - YYYY-MM-DD` when the queue could not be verified

If sending fails, the run logs `Email delivery failed` and exits nonzero; the local report is still written.

## Review rules

| Group | Red: high attention | Yellow: manual review | Green: lower-risk review |
|---|---|---|---|
| `ANF-Kusto-Reader` | Any `v-` account, or directory country matches China, Cuba, Iran, North Korea, Russia, or Venezuela. Vendors with unknown or non-US directory country get a separate warning. | Everyone not red or green, including FTEs outside Jean Ghanem's chain (CSS, ACE, and others) or requests missing confirming evidence. | Confirmed FTE in Jean Ghanem's management chain with an explicit acknowledgement and a recognized, nonrestricted directory country. Directory country is not proof of where someone is currently working. |
| `ANF-BillingData-Reader` | Paulo Costa is not verified as the direct manager, or the requester is not a `b-` account. | Paulo Costa is the verified direct manager **and** the requester is a `b-` account. NetApp affiliation from the directory is noted, and the business justification is displayed for review. | Never. |
| Other pending requests | — | No group-specific rules; shown for manual review. | Never. |

`npm test` covers the policy decisions, WorkIQ hierarchy handling, safe HTML rendering, and the Edge collector using synthetic paginated pages. It needs Edge but no live portal access.
