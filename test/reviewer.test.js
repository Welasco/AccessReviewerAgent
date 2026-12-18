import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { allowFrame, allowHttp, collectPending } from '../src/portal.js';
import { renderReport, validateOrgLink } from '../src/report.js';
import { review } from '../src/review.js';
import { directory } from '../src/workiq.js';

const request = {
  key: '17', group: 'ANF-Kusto-Reader', upn: 'tester@example.com',
  attested: true, justification: 'Test request', queueUrl: 'https://coreidentity.microsoft.com/',
};
const fte = { employeeType: 'FTE', country: 'United States', id: 'opaque-id' };
const jean = { userPrincipalName: 'JEANGHANEM@microsoft.com' };
const paulo = { userPrincipalName: 'pmarques@microsoft.com' };

test('Kusto only gives green to a verified FTE under Jean with acknowledgement and no country conflict', () => {
  const org = { person: fte, managers: [{ userPrincipalName: 'lead@example.com' }, jean] };
  assert.equal(review(request, org).tier, 'green');
  assert.equal(review(request, { ...org, managers: [] }).tier, 'yellow');
  assert.equal(review(request, { ...org, person: { ...fte, employeeType: '' } }).tier, 'yellow');
  assert.equal(review({ ...request, attested: false }, org).tier, 'yellow');
  assert.equal(review(request, { ...org, person: { ...fte, country: 'ZZ' } }).tier, 'yellow');
  assert.equal(review(request, { ...org, person: { ...fte, country: 'Russian Federation' } }).tier, 'red');
  const vendor = { ...request, upn: 'V-tester@example.com' };
  assert.equal(review(vendor, org).tier, 'red');
  assert.match(review(vendor, { ...org, person: null }).reasons.join(' '), /US work location could not be established/);
});

test('Billing needs Paulo as direct manager and displays the captured business justification safely', () => {
  const billing = { ...request, group: 'ANF-BillingData-Reader', upn: 'b-one@example.com', justification: '<script>test</script>' };
  const org = { person: fte, managers: [paulo] };
  const row = review(billing, org);
  assert.equal(row.tier, 'yellow');
  assert.equal(review(billing, { ...org, managers: [jean, paulo] }).tier, 'red');
  assert.equal(review({ ...billing, upn: 'someone@example.com' }, org).tier, 'red');
  assert.match(row.reasons.join(' '), /NetApp affiliation not shown/);
  assert.match(review(billing, { ...org, person: { ...fte, displayName: 'B One (NETAPP INC)' } }).reasons.join(' '), /Directory shows NetApp/);
  assert.match(review({ ...billing, justification: '' }, org).reasons.join(' '), /justification is missing/);
  const template = 'https://outlook.office.com/host/1f8c20f5-d70f-4f8e-93e1-31d8fce0c8c9/096f3341-6ebc-45ac-b97f-e28aecd40b66/{id}';
  validateOrgLink(template);
  assert.throws(() => validateOrgLink('https://outlook.office.com.evil.example/{id}'));
  const html = renderReport({ rows: [row], orgLinkTemplate: template });
  assert.match(html, /Business justification[\s\S]*&lt;script&gt;test&lt;\/script&gt;/);
  assert.match(html, /096f3341-6ebc-45ac-b97f-e28aecd40b66\/opaque-id"/);
  assert.match(html, /Reporting chain[\s\S]*pmarques@microsoft.com[\s\S]*b-one@example.com/);
  assert.doesNotMatch(html, /<script>/);
  assert.doesNotMatch(renderReport({ error: 'sign-in required' }), /0 pending/);
});

test('WorkIQ uses exact UPNs, walks the hierarchy and deduplicates shared manager reads', async () => {
  const calls = new Map();
  const find = directory(async ([path]) => {
    const key = decodeURIComponent(path.split('?')[0]);
    calls.set(key, (calls.get(key) ?? 0) + 1);
    if (key === '/users/lead/manager') return [{ statusCode: 404 }];
    if (key.endsWith('/manager')) {
      return [{ statusCode: 200, data: { id: 'lead', userPrincipalName: 'lead@example.com' } }];
    }
    const upn = key.slice('/users/'.length);
    return [{ statusCode: 200, data: { id: upn, userPrincipalName: upn.startsWith('alias') ? 'wrong@example.com' : upn } }];
  });
  assert.equal((await find('Tester@example.com')).managers[0].id, 'lead');
  assert.equal((await find('another@example.com')).managers[0].id, 'lead');
  await find('tester@example.com');
  assert.equal(calls.get('/users/lead/manager'), 1);
  assert.equal(calls.get('/users/tester@example.com'), 1);
  assert.equal((await find('alias@example.com')).person, null);
});

test('Edge collector reads both pending pages and detail fields, but rejects a truncated or unconfirmed queue', async (t) => {
  const config = JSON.parse(await readFile(new URL('../review.config.example.json', import.meta.url), 'utf8')).portal;
  config.details = {
    ready: '#ready', fields: { justification: '#justification', attestation: '#acknowledgement' },
  };
  const browser = await chromium.launch({ channel: 'msedge' });
  t.after(() => browser.close());
  const page = await browser.newPage();
  let mode = 'complete';
  await page.route('https://coreidentity.microsoft.com/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.startsWith('/details/')) {
      return route.fulfill({ contentType: 'text/html', body: '<div id="ready"><p id="justification">Need lookup</p><p id="acknowledgement">Acknowledged</p></div>' });
    }
    const second = path === '/second';
    const id = second ? 2 : 1;
    const empty = mode.startsWith('empty');
    const rows = empty ? '' : `<div data-pending-row><a data-request-link href="/details/${id}">Details</a>
<span data-request-id="${id}"></span><span data-requester-upn>user${id}@example.com</span>
<span data-resource-name>ANF-Kusto-Reader</span></div>`;
    return route.fulfill({ contentType: 'text/html', body: `<div>
<button role="tab" name="Pending Approvals" aria-selected="true"><span class="ms-Pivot-text">Pending Approvals</span><span class="ms-Pivot-count"> (${empty ? 0 : 2})</span></button>${rows}
${mode === 'empty-confirmed' ? '<div>No pending approvals</div>' : ''}
${!second && mode === 'complete' ? '<a data-pending-next href="/second">Next page</a>' : ''}</div>` });
  });
  const results = await collectPending(page, config);
  assert.deepEqual(results.map(({ key, justification, attested }) => [key, justification, attested]),
    [['1', 'Need lookup', true], ['2', 'Need lookup', true]]);
  mode = 'truncated';
  await assert.rejects(collectPending(page, config), /confirmed end/);
  mode = 'empty';
  await assert.rejects(collectPending(page, config), /no confirmed empty/);
  mode = 'empty-confirmed';
  assert.deepEqual(await collectPending(page, config), []);
});

test('Read-only guard drops every Core Identity UI action except one granted Next click, and blocks writes', () => {
  const click = Buffer.from('\x93BeginInvokeDotNetFromJS\xa11DispatchEventAsync[{"eventHandlerId":71,"eventName":"click"}]', 'latin1');
  const render = Buffer.from('\x95OnRenderCompleted', 'latin1');
  assert.equal(allowFrame(click, undefined), false);
  assert.equal(allowFrame(render, undefined), true);
  const allowance = { count: 1, until: 2_000 };
  assert.equal(allowFrame(click, allowance, 1_000), true);
  assert.equal(allowFrame(click, allowance, 1_000), false);
  assert.equal(allowFrame(click, { count: 1, until: 2_000 }, 3_000), false);
  assert.equal(allowHttp('POST', 'https://coreidentity.microsoft.com/_blazor/negotiate?negotiateVersion=1'), true);
  assert.equal(allowHttp('POST', 'https://coreidentity.microsoft.com/_blazor?id=abc'), false);
  assert.equal(allowHttp('POST', 'https://coreidentity.microsoft.com/api/approvals/1/approve'), false);
  assert.equal(allowHttp('POST', 'https://msapprovals.microsoft.com/api/approve'), false);
  assert.equal(allowHttp('GET', 'https://coreidentity.microsoft.com/'), true);
});