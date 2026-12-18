import { terms } from './review.js';
import { normalize } from './workiq.js';

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const labels = { red: 'High attention', yellow: 'Manual review', green: 'Lower-risk review' };
const priority = { red: 0, yellow: 1, green: 2 };
const orgHosts = new Set([
  'teams.microsoft.com', 'outlook.office.com', 'outlook.office365.com', 'outlook.cloud.microsoft',
  'www.microsoft365.com', 'm365.cloud.microsoft',
]);

const fallbackOrgLink = 'https://aka.ms/orgexplorer';

export function orgLink(template, person, upn) {
  if (template && (!template.includes('{id}') || person?.id)) {
    const url = new URL(template.replaceAll('{id}', encodeURIComponent(person?.id ?? ''))
      .replaceAll('{upn}', encodeURIComponent(upn)));
    if (url.protocol === 'https:' && orgHosts.has(url.hostname) && !url.port && !url.username && !url.password) {
      return { href: url.href, label: 'Open requester in Org Explorer' };
    }
  }
  return { href: fallbackOrgLink, label: `Open Org Explorer (search ${upn})` };
}

export function validateOrgLink(template) {
  if (template && (!/\{(?:id|upn)\}/.test(template) ||
      orgLink(template, { id: '00000000-0000-0000-0000-000000000001' }, 'test@example.com').href === fallbackOrgLink)) {
    throw new Error('Org Explorer template must be a verified HTTPS Microsoft link containing {id} or {upn}.');
  }
}

// Email-safe markup: inline styles and tables only, so Outlook (Word engine), Outlook on the web and browsers
// render the same report. No CSS variables, pseudo-elements, flex or external resources.
const tones = {
  red: { tone: '#b32720', pale: '#ffe2de' },
  yellow: { tone: '#916000', pale: '#fff0ba' },
  green: { tone: '#237243', pale: '#dff5e7' },
};
const font = "font-family:'Segoe UI',Arial,sans-serif;color:#172131;font-size:14px;line-height:1.5";
const badge = (tier, text) =>
  `<span style="background:${tones[tier].pale};color:${tones[tier].tone};font-weight:bold;padding:2px 8px;border-radius:4px">${esc(text)}</span>`;
const linkStyle = 'color:#0b5cad';
const label = (text) => `<p style="margin:10px 0 2px;font-weight:bold">${text}</p>`;

function card({ request, org, tier, reasons }, template) {
  const person = org.person;
  const link = orgLink(template, person, request.upn);
  const chart = [...org.managers].reverse().concat({ ...person, userPrincipalName: person?.userPrincipalName || request.upn });
  const chartRows = chart.map((member, index) => `${index ? '<tr><td style="padding:2px 0 2px 14px;color:#5a6472">&#8595;</td></tr>' : ''}
<tr><td><table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #b4bcc8;border-radius:4px;${index === chart.length - 1 ? `background:${tones[tier].pale};` : ''}"><tr><td style="padding:6px 12px;${font}">
<strong>${esc(member.displayName || member.userPrincipalName)}</strong>${member.displayName ? ` &middot; ${esc(member.userPrincipalName)}` : ''}${member.jobTitle ? `<br>${esc(member.jobTitle)}` : ''}${member.department ? ` &middot; ${esc(member.department)}` : ''}
</td></tr></table></td></tr>`).join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px;border:1px solid #b4bcc8;border-left:6px solid ${tones[tier].tone};border-radius:6px">
<tr><td style="padding:14px 16px;${font}">
<h2 style="margin:0 0 6px;font-size:18px">${esc(request.group)} &nbsp;${badge(tier, labels[tier])}</h2>
<p style="margin:0 0 6px"><strong>${esc(person?.displayName || request.upn)}</strong> &middot; ${esc(request.upn)} &middot; Request ${esc(request.key)}</p>
<p style="margin:0 0 6px"><a style="${linkStyle}" href="${esc(request.requestUrl || request.queueUrl)}">${request.requestUrl ? 'Review this request in Core Identity' : 'Open Core Identity pending queue'}</a> &middot; <a style="${linkStyle}" href="${esc(link.href)}">${esc(link.label)}</a></p>
<ul style="margin:6px 0;padding-left:20px">${reasons.map((reason) => `<li>${esc(reason)}</li>`).join('')}</ul>
${label('Business justification')}<div style="white-space:pre-wrap;word-break:break-word;margin-left:14px">${esc(request.justification || 'Not captured')}</div>
${label('WorkIQ profile')}<div style="margin-left:14px">Organization: ${esc(person?.department || 'Unknown')} &middot; Company: ${esc(person?.companyName || 'Unknown')} &middot; Employment type: ${esc(person?.employeeType || 'Unknown')} &middot; Directory country: ${esc(person?.country || 'Unknown')}</div>
${label('Direct manager')}<div style="margin-left:14px">${esc(org.managers[0]?.displayName || org.managers[0]?.userPrincipalName || 'Not available')}</div>
${normalize(request.group) === 'anf-kusto-reader' ? `${label('Core Identity terms acknowledgement')}<div style="margin-left:14px">${request.attested ? 'Recorded' : 'Not verified'}<div style="margin:4px 0;padding:6px 10px;border-left:3px solid #b4bcc8;color:#3b4554">${esc(terms)}</div></div>` : ''}
${label('WorkIQ reporting chain <span style="font-weight:normal;color:#5a6472">(manager &#8594; report)</span>')}
<table role="presentation" aria-label="Reporting chain" cellpadding="0" cellspacing="0" border="0" style="margin-left:14px">${chartRows}</table>
</td></tr></table>`;
}

export function summarize(rows) {
  return Object.entries(labels).map(([tier, text]) =>
    `${rows.filter((row) => row.tier === tier).length} ${text.toLowerCase()}`).join(' · ');
}

export function renderReport({ rows = [], now = new Date(), error = '', orgLinkTemplate }) {
  const sorted = [...rows].sort((a, b) => priority[a.tier] - priority[b.tier] ||
    (a.request.key < b.request.key ? -1 : Number(a.request.key > b.request.key)));
  const notice = (html) => `<p style="margin:12px 0;padding:8px 12px;background:${tones.red.pale};color:#7a1a15;border-radius:4px">${html}</p>`;
  const warning = rows.some(({ org }) => org.failed)
    ? notice('WorkIQ enrichment was incomplete. Affected requests require manual verification.') : '';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Core Identity pending access review</title></head>
<body style="margin:0;padding:0;background:#ffffff">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" style="padding:16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:900px"><tr><td style="${font}">
<h1 style="margin:0 0 8px;font-size:24px">Core Identity pending access review</h1>
<p style="margin:0 0 4px">Run time: ${esc(now.toISOString())}</p>
<p style="margin:0 0 12px;color:#3b4554">Read-only triage. No request was approved or denied. Directory country is not proof of current work location; verify when in doubt.</p>
${error ? notice(`<strong>Run failed. Pending approvals were not verified.</strong> ${esc(error)}`) :
`<p style="margin:0 0 12px"><strong>${rows.length} pending ${rows.length === 1 ? 'request' : 'requests'}</strong> &middot; ${summarize(sorted)}</p>
${warning}${sorted.map((row) => card(row, orgLinkTemplate)).join('\n')}`}
</td></tr></table>
</td></tr></table>
</body></html>`;
}