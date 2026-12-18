import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

export async function openWorkIQ() {
  const child = spawn('agency', ['mcp', 'workiq'], {
    stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true,
  });
  const pending = new Map();
  let id = 0;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    for (const reject of pending.values()) reject();
    child.kill();
  };
  child.on('error', close);
  child.on('exit', close);
  child.stdin.on('error', close);
  const readers = new Map();
  createInterface({ input: child.stdout }).on('line', (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    readers.get(message.id)?.(message);
  });
  function call(method, params) {
    return new Promise((resolve, reject) => {
      const requestId = ++id;
      const fail = () => finish(() => reject(new Error('WorkIQ MCP request failed or timed out.')));
      const timer = setTimeout(close, 30_000);
      function finish(callback) {
        clearTimeout(timer);
        pending.delete(requestId);
        readers.delete(requestId);
        callback();
      }
      if (closed) return fail();
      pending.set(requestId, fail);
      readers.set(requestId, (message) => message.error ? fail() : finish(() => resolve(message.result)));
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params })}\n`);
    });
  }
  try {
    const result = await call('initialize', {
      protocolVersion: '2024-11-05', capabilities: {},
      clientInfo: { name: 'access-reviewer', version: '0.1.0' },
    });
    if (result?.protocolVersion !== '2024-11-05' || closed) throw new Error('WorkIQ protocol unavailable.');
    child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    return {
      close,
      async fetch(paths) {
        const result = await call('tools/call', { name: 'fetch', arguments: { entityUrls: paths } });
        if (result?.isError) throw new Error('WorkIQ fetch failed.');
        const payload = result?.structuredContent ??
          JSON.parse(result?.content?.find((part) => part.type === 'text')?.text ?? 'null');
        if (payload?.results?.length !== paths.length) throw new Error('Unexpected WorkIQ response.');
        return payload.results;
      },
      // Sends only to the signed-in user's own mailbox (resolved from /me), never to an arbitrary address.
      async mailSelf(subject, html) {
        const [me] = await this.fetch(['/me?$select=mail,userPrincipalName']);
        const address = me?.statusCode === 200 && (me.data?.mail || me.data?.userPrincipalName);
        if (!address) throw new Error('WorkIQ could not resolve your mailbox.');
        const result = await call('tools/call', {
          name: 'do_action',
          arguments: {
            actionUrl: '/me/sendMail',
            jsonBody: {
              message: {
                subject,
                body: { contentType: 'HTML', content: html },
                toRecipients: [{ emailAddress: { address } }],
              },
              saveToSentItems: false,
            },
          },
        });
        if (!result || result.isError) throw new Error('WorkIQ sendMail failed.');
        return address;
      },
    };
  } catch (error) {
    close();
    throw error;
  }
}

const profileFields = 'id,userPrincipalName,displayName,jobTitle,department,companyName,employeeType,country';
const managerFields = 'id,userPrincipalName,displayName,jobTitle,department';
export const normalize = (value) => typeof value === 'string' ? value.trim().toLowerCase() : '';

export function directory(fetch) {
  const profiles = new Map();
  const managers = new Map();

  function cached(cache, key, path) {
    if (!cache.has(key)) {
      cache.set(key, (async () => {
        const [result] = await fetch([path]);
        if (result.statusCode === 404) return null;
        if (result.statusCode !== 200 || !result.data?.id) throw new Error('Directory record unavailable.');
        return result.data;
      })());
    }
    return cache.get(key);
  }

  return async (upn) => {
    const key = normalize(upn);
    const org = { person: null, managers: [], issue: '', failed: false };
    if (!/^[^\s@/\\?#]+@[^\s@/\\?#]+\.[^\s@/\\?#]+$/.test(key)) {
      return { ...org, issue: 'Core Identity did not provide a usable requester UPN.' };
    }
    try {
      org.person = await cached(profiles, key, `/users/${encodeURIComponent(key)}?$select=${profileFields}`);
      if (normalize(org.person?.userPrincipalName) !== key) {
        return { ...org, person: null, issue: 'WorkIQ did not find an exact directory match.' };
      }

      let id = org.person.id;
      const seen = new Set([normalize(id)]);
      for (let depth = 0; depth < 25; depth++) {
        const manager = await cached(managers, normalize(id), `/users/${encodeURIComponent(id)}/manager?$select=${managerFields}`);
        if (!manager) return org;
        if (!manager.userPrincipalName || seen.has(normalize(manager.id))) break;
        org.managers.push(manager);
        id = manager.id;
        seen.add(normalize(id));
      }
      org.issue = 'WorkIQ returned an incomplete or cyclic manager chain.';
    } catch {
      org.issue = 'WorkIQ could not finish this directory lookup.';
      org.failed = true;
    }
    return org;
  };
}
