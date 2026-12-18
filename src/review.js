import { normalize } from './workiq.js';

const jean = 'jeanghanem@microsoft.com';
const paulo = 'pmarques@microsoft.com';
export const terms = 'I acknowledge I am not working in these countries (China, Cuba, Iran, North Korea, Russia, Venezuela) I also acknowledge I am not a vendor (v-account) working outside of the United States';
const blocked = new Set(['CN', 'CU', 'IR', 'KP', 'RU', 'VE']);
const regionNames = new Intl.DisplayNames('en', { type: 'region', fallback: 'none' });
const regions = new Map([
  ['us', 'US'], ['usa', 'US'], ['u.s.', 'US'], ['united states of america', 'US'],
  ['russian federation', 'RU'], ['islamic republic of iran', 'IR'],
  ["democratic people's republic of korea", 'KP'], ['dprk', 'KP'],
  ['bolivarian republic of venezuela', 'VE'],
]);
for (const a of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
  for (const b of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    const code = a + b;
    const name = regionNames.of(code);
    if (name && !['ZZ', 'EU', 'UN', 'QO', 'EZ'].includes(code)) {
      regions.set(normalize(name), code);
      regions.set(normalize(code), code);
    }
  }
}

export function review(request, org, fteTypes = ['employee', 'fte', 'full time employee']) {
  const group = normalize(request.group);
  const reasons = org.issue ? [org.issue] : [];
  let tier = 'yellow';
  if (group === 'anf-kusto-reader') {
    const vendor = normalize(request.upn).startsWith('v-');
    const fte = fteTypes.map(normalize).filter(Boolean).includes(normalize(org.person?.employeeType));
    const country = regions.get(normalize(org.person?.country));
    const underJean = org.managers.some((manager) => normalize(manager.userPrincipalName) === jean);
    if (vendor) reasons.push('Vendor (v-account): double-check work location before considering access.');
    if (!country) reasons.push(vendor
      ? 'US work location could not be established; directory country is missing or unrecognized.'
      : 'Directory country is missing or unrecognized; verify work location.');
    if (blocked.has(country)) reasons.push('Directory country matches a restricted country in the terms.');
    if (vendor && country && country !== 'US') reasons.push('Directory country indicates a vendor outside the United States.');
    if (request.attested !== true) reasons.push('No affirmative acknowledgement of the terms was captured from Core Identity.');
    if (!vendor && !fte) reasons.push('FTE status is not confirmed.');
    if (!vendor && fte && !underJean) reasons.push(org.issue
      ? 'Reporting to Jean Ghanem was not verified.'
      : "FTE outside Jean Ghanem's reporting chain (including CSS/ACE).");
    if (vendor || blocked.has(country)) tier = 'red';
    else if (fte && underJean && country && request.attested === true && !org.issue) {
      tier = 'green';
      reasons.push("Confirmed FTE in Jean Ghanem's chain, with recorded acknowledgement and no directory country conflict.");
    }
  } else if (group === 'anf-billingdata-reader') {
    const direct = normalize(org.managers[0]?.userPrincipalName) === paulo;
    const bAccount = normalize(request.upn).startsWith('b-');
    const netapp = /\bnetapp\b/i.test(`${org.person?.companyName ?? ''} ${org.person?.department ?? ''} ${org.person?.displayName ?? ''}`);
    tier = direct && bAccount ? 'yellow' : 'red';
    reasons.push(direct ? 'Direct WorkIQ manager is Paulo Costa.' : 'WorkIQ did not verify Paulo Costa as the direct manager.');
    reasons.push(bAccount ? 'Requester uses a b- account.' : 'Requester is not a b- account.');
    if (direct && bAccount) {
      reasons.push(netapp ? 'Directory shows NetApp; review the business justification.'
        : 'NetApp affiliation not shown in the directory; confirm it and review the business justification.');
    }
    if (!request.justification?.trim()) reasons.push('Business justification is missing from the collected request.');
  } else {
    reasons.push('No group-specific rules configured; review manually.');
  }
  return { request, org, tier, reasons };
}
