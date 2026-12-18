import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';

const origin = 'https://coreidentity.microsoft.com';
const timeout = 60_000;

class PortalError extends Error {
  name = 'PortalError';
}

export function portalUrl(input, base = origin) {
  const url = new URL(input, base);
  if (url.origin !== origin || url.username || url.password) {
    throw new PortalError('Expected a Core Identity URL. Sign in again with npm run setup:portal if the session expired.');
  }
  return url.href;
}

const loginHosts = new Set(['login.microsoftonline.com', 'login.microsoft.com', 'login.windows.net']);
const allowances = new WeakMap();
const guarded = new WeakSet();

// Read-only guard for Core Identity (Blazor Server). Every UI action — including Approve/Reject — is sent
// page→server over the /_blazor WebSocket as BeginInvokeDotNetFromJS. Those frames are dropped unless the
// collector has granted a single, short-lived allowance for its own exact-name "Next" pagination click.
export function allowFrame(frame, allowance, now = Date.now()) {
  const text = typeof frame === 'string' ? frame : Buffer.from(frame).toString('latin1');
  if (!text.includes('BeginInvokeDotNetFromJS')) return true;
  if (allowance && allowance.count > 0 && now < allowance.until && text.includes('"eventName":"click"')) {
    allowance.count -= 1;
    return true;
  }
  return false;
}

export function allowHttp(method, url) {
  const { hostname, pathname } = new URL(url);
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return true;
  if (loginHosts.has(hostname)) return true;
  return hostname === 'coreidentity.microsoft.com' && method === 'POST' &&
    (pathname === '/_blazor/negotiate' || pathname === '/signin-oidc');
}

async function allowOneClick(page, action) {
  if (!guarded.has(page.context())) return action();
  const allowance = { count: 1, until: Date.now() + 5_000 };
  allowances.set(page.context(), allowance);
  try {
    await action();
    while (allowance.count > 0 && Date.now() < allowance.until) await sleep(50);
  } finally {
    allowance.count = 0;
  }
}

export async function openPortal(profile, { channel = 'msedge', setup = false } = {}) {
  const context = await chromium.launchPersistentContext(profile, {
    channel, headless: !setup, serviceWorkers: 'block',
  });
  if (!setup) {
    guarded.add(context);
    await context.route('**/*', (route) =>
      allowHttp(route.request().method(), route.request().url()) ? route.continue() : route.abort());
    await context.routeWebSocket(/.*/, (socket) => {
      const { hostname, pathname } = new URL(socket.url());
      if (hostname !== 'coreidentity.microsoft.com' || pathname !== '/_blazor') return socket.close();
      const server = socket.connectToServer();
      socket.onMessage((frame) => {
        if (allowFrame(frame, allowances.get(context))) server.send(frame);
      });
    });
  }
  return context;
}

function validate({ pendingUrl, pendingMarker, rows, empty, total, end, next, nextName }) {
  portalUrl(pendingUrl);
  if (!pendingMarker || !rows || !empty || (!total && !end) || Boolean(next) !== Boolean(nextName)) {
    throw new PortalError('Configure the pending marker, rows, empty marker, total or end marker, and next selector/name if paginated.');
  }
  if (nextName && !/^next(?: page)?$/i.test(nextName)) {
    throw new PortalError('Pagination control must be labeled Next or Next page.');
  }
}

async function field(root, spec) {
  if (!spec) return '';
  const locator = root.locator(typeof spec === 'string' ? spec : spec.selector);
  if (await locator.count() === 0) return '';
  return ((typeof spec === 'object' && spec.attribute
    ? await locator.getAttribute(spec.attribute, { timeout })
    : await locator.innerText({ timeout })) ?? '').trim();
}

async function pageRows(page, config) {
  await page.locator(config.pendingMarker).waitFor({ timeout });
  portalUrl(page.url());
  return page.locator(config.rows).all();
}

export async function collectPending(page, config) {
  validate(config);
  await page.goto(portalUrl(config.pendingUrl), { waitUntil: 'domcontentloaded', timeout });
  portalUrl(page.url());
  const requests = new Map();
  const expected = async () => {
    if (!config.total) return null;
    const raw = (await field(page, config.total)).replace(/^\((.*)\)$/, '$1').trim();
    if (!/^\d{1,3}(?:,\d{3})+$|^\d+$/.test(raw)) throw new PortalError('Pending count is not a standalone number.');
    const count = Number(raw.replaceAll(',', ''));
    if (!Number.isSafeInteger(count)) throw new PortalError('Pending count is out of range.');
    return count;
  };
  await page.locator(config.pendingMarker).waitFor({ timeout });
  const count = await expected();
  let rows = await pageRows(page, config);
  if (!rows.length) {
    if ((count === null || count === 0) && await page.locator(config.empty).isVisible()) return [];
    throw new PortalError('No rows and no confirmed empty pending queue.');
  }

  for (;;) {
    for (const row of rows) {
      const { id, url, ...values } = Object.fromEntries(await Promise.all(
        Object.entries(config.fields).map(async ([name, spec]) => [name, await field(row, spec)])));
      const requestUrl = url ? portalUrl(url, page.url()) : '';
      const key = id || requestUrl;
      if (!key || requests.has(key)) throw new PortalError('Pending rows must have unique, stable request IDs or links.');
      requests.set(key, { ...values, key, requestUrl });
    }

    if (await expected() !== count || (count !== null && requests.size > count)) {
      throw new PortalError('Pending count changed or did not match the collected rows.');
    }
    const next = config.next && page.locator(config.next);
    const canAdvance = next && await next.isVisible() && await next.isEnabled();
    const atEnd = config.end && await page.locator(config.end).isVisible();
    if (count === requests.size || atEnd) {
      if (canAdvance || (count !== null && count !== requests.size)) {
        throw new PortalError('Pagination and pending count disagree.');
      }
      break;
    }
    if (!canAdvance || requests.size >= 10_000) throw new PortalError('Did not reach the confirmed end of the pending queue.');

    const { id, url } = config.fields;
    const firstKey = await field(rows[0], id) || await field(rows[0], url);
    const namedNext = page.getByRole('button', { name: config.nextName, exact: true })
      .or(page.getByRole('link', { name: config.nextName, exact: true }));
    await allowOneClick(page, () => next.and(namedNext).click({ timeout }));
    const deadline = Date.now() + timeout;
    for (;;) {
      rows = await pageRows(page, config);
      if (rows.length) {
        const newKey = await field(rows[0], id) || await field(rows[0], url);
        if (newKey && newKey !== firstKey) break;
      }
      if (Date.now() >= deadline) throw new PortalError('Next page did not return a new set of pending rows.');
      await sleep(200);
    }
  }

  for (const request of requests.values()) {
    if (config.details) {
      if (!request.requestUrl) throw new PortalError('A pending row is missing its configured detail link.');
      await page.goto(request.requestUrl, { waitUntil: 'domcontentloaded', timeout });
      portalUrl(page.url());
      await page.locator(config.details.ready).waitFor({ timeout });
      for (const [name, spec] of Object.entries(config.details.fields)) {
        request[name] = await field(page, spec) || request[name];
      }
    }
    if (!request.group || !request.upn) throw new PortalError('A pending request is missing its group or requester identity.');
    request.queueUrl = portalUrl(config.pendingUrl);
    request.attested = Boolean(config.attestationValue && request.attestation === config.attestationValue);
  }
  return [...requests.values()];
}
