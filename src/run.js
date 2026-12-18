import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { randomUUID } from 'node:crypto';
import { collectPending, openPortal, portalUrl } from './portal.js';
import { renderReport, summarize, validateOrgLink } from './report.js';
import { review } from './review.js';
import { directory, openWorkIQ } from './workiq.js';

const state = join(process.env.LOCALAPPDATA || homedir(), 'CoreIdentityAccessReviewer');
const profile = join(state, 'edge-profile');
const report = join(state, 'latest.html');
const configPath = new URL('../review.config.json', import.meta.url);

async function save(html) {
  const tmp = join(state, `report-${randomUUID()}.tmp`);
  try {
    await writeFile(tmp, html, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    await rename(tmp, report);
  } finally {
    await rm(tmp, { force: true });
  }
}

async function setup() {
  if (!stdin.isTTY) throw new Error('Run portal setup in an interactive terminal.');
  const context = await openPortal(profile, { setup: true });
  const input = createInterface({ input: stdin, output: stdout });
  try {
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto('https://coreidentity.microsoft.com', { waitUntil: 'domcontentloaded' });
    await input.question('Sign in to Core Identity in Edge and open Pending Approvals. Then return here and press Enter. ');
    console.log(`Core Identity page: ${portalUrl(page.url()).split(/[?#]/)[0]}`);
  } finally {
    input.close();
    await context.close();
  }
}

async function email(subject, html) {
  let workiq;
  try {
    workiq = await openWorkIQ();
    console.log(`Emailed report to ${await workiq.mailSelf(subject, html)}`);
  } catch (error) {
    console.error(`Email delivery failed: ${error.message}`);
    process.exitCode = 1;
  } finally {
    workiq?.close();
  }
}

async function daily() {
  let context;
  let sendEmail = false;
  let stage = 'configuration';
  try {
    const config = JSON.parse((await readFile(configPath, 'utf8')).replace(/^\uFEFF/, ''));
    if (config.email !== undefined && typeof config.email !== 'boolean') throw new Error('email must be true or false.');
    sendEmail = config.email === true;
    validateOrgLink(config.orgLinkTemplate);
    if (config.fteTypes !== undefined && (!Array.isArray(config.fteTypes) ||
        config.fteTypes.some((type) => typeof type !== 'string' || !type.trim()))) {
      throw new Error('Invalid FTE types.');
    }

    stage = 'portal';
    context = await openPortal(profile);
    const requests = await collectPending(context.pages()[0] ?? await context.newPage(), config.portal);
    await context.close();
    context = null;

    const rows = [];
    if (requests.length) {
      let workiq;
      try {
        workiq = await openWorkIQ().catch(() => null);
        const findOrg = directory((paths) => workiq ? workiq.fetch(paths) : Promise.reject(new Error('WorkIQ unavailable.')));
        for (const request of requests) rows.push(review(request, await findOrg(request.upn), config.fteTypes));
      } finally {
        workiq?.close();
      }
    }
    stage = 'report';
    const html = renderReport({ rows, orgLinkTemplate: config.orgLinkTemplate });
    await save(html);
    console.log(`Report: ${report} (${rows.length} pending)`);
    if (sendEmail) {
      const flag = rows.some((row) => row.tier === 'red') ? '[Action needed] ' : '';
      await email(`${flag}Core Identity access review - ${rows.length} pending (${summarize(rows)}) - ${new Date().toLocaleDateString('en-CA')}`, html);
    }
    if (rows.some(({ org }) => org.failed)) {
      console.error('Some WorkIQ lookups failed. See the report for affected requests.');
      process.exitCode = 1;
    }
  } catch (error) {
    if (stage === 'portal') {
      // Saves the live queue markup so row/field selectors can be mapped once real requests appear.
      const html = await context?.pages()[0]?.content().catch(() => null);
      if (html) await writeFile(join(state, 'portal-snapshot.html'), html, { encoding: 'utf8', mode: 0o600 }).catch(() => {});
    }
    const message = {
      configuration: 'Check review.config.json against review.config.example.json.',
      portal: error.name === 'PortalError' ? error.message :
        'Core Identity could not be collected. Check the Edge profile sign-in and pending queue selectors.',
      report: 'The report could not be generated or saved.',
    }[stage];
    const html = renderReport({ error: message });
    await save(html);
    if (sendEmail) await email(`[Run failed] Core Identity access review - ${new Date().toLocaleDateString('en-CA')}`, html);
    console.error(`${message} Failure report: ${report}`);
    console.error(`Cause: ${String(error?.message ?? error).split('\n')[0]}`);
    process.exitCode = 1;
  } finally {
    await context?.close();
  }
}

try {
  await mkdir(state, { recursive: true, mode: 0o700 });
  if (process.argv[2] === '--setup') await setup();
  else if (process.argv.length === 2) await daily();
  else throw new Error('Unknown command.');
} catch {
  console.error('The reviewer could not start or save its report. Check the local state directory, Edge availability, and terminal.');
  process.exitCode = 1;
}
