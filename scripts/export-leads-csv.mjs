#!/usr/bin/env node
/**
 * export-leads-csv.mjs - pull website opt-in submissions from FormBold and append
 * them to the agency CRM CSV (default /home/box/agency/crm/leads.csv) with source
 * "website-optin". Run it by hand on the box; it is NOT a GitHub Action and the
 * CSV must never be committed (it holds lead data).
 *
 *   FORMBOLD_API_TOKEN=... FORMBOLD_FORM_ID=... node scripts/export-leads-csv.mjs
 *   node scripts/export-leads-csv.mjs --dry-run            # show counts, write nothing
 *   node scripts/export-leads-csv.mjs --csv ./leads.csv    # another file
 *   node scripts/export-leads-csv.mjs --since-days 14      # only recent submissions
 *   node scripts/export-leads-csv.mjs --env-file /path/to/private.env
 *
 * The token and form id are read from the environment, or from --env-file
 * (KEY=VALUE lines). Never paste them into chat or commit them.
 *
 * - Columns match the existing leads.csv header (id,created_at,name,handle_or_email,
 *   source,website_url,niche,stage,offer,price,next_action,next_action_date,notes,
 *   email_draft_status,owner_bot). The header is read from the file and must match.
 * - Row id is "WO-<formbold submission id>". Dedupe is by submission id: a row is
 *   skipped if its id, or "Submission ID: formbold:<id>" in any notes cell, is already present.
 * - Spam, honeypot hits and invalid email/website rows are skipped (same rules as
 *   scripts/sync-leads.mjs). Output contains counts and submission ids only, no personal data.
 */
import { readFile, appendFile, access } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { ADAPTERS, toLead, nicheFor } from './sync-leads.mjs';

export const HEADER = [
  'id', 'created_at', 'name', 'handle_or_email', 'source', 'website_url', 'niche', 'stage', 'offer',
  'price', 'next_action', 'next_action_date', 'notes', 'email_draft_status', 'owner_bot',
];
export const SOURCE = 'website-optin';
const DEFAULT_CSV = '/home/box/agency/crm/leads.csv';

/* ---------- CSV (RFC 4180) ---------- */

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// Quote when needed, and defuse spreadsheet formulas (=, +, -, @ at the start of a value).
export function csvCell(value) {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export const csvLine = (cells) => cells.map(csvCell).join(',');

/* ---------- mapping ---------- */

const chicagoDate = (date) => {
  const d = date || new Date();
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  return parts; // YYYY-MM-DD
};

export function rowFor(lead) {
  const tracking = [['utm_source', lead.utmSource], ['utm_medium', lead.utmMedium], ['utm_campaign', lead.utmCampaign], ['referrer', lead.referrer], ['landing', lead.landingPath]]
    .filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join(', ');
  const notes = [
    `Submission ID: ${lead.id}`,
    lead.businessType && `Business type: ${lead.businessType}`,
    lead.recommendFor && `Wants AI to recommend them for: ${lead.recommendFor}`,
    tracking && `Tracking: ${tracking}`,
    'Website opt-in page (free mini audit request)',
  ].filter(Boolean).join(' | ');
  const record = {
    id: `WO-${lead.id.replace(/^formbold:/, '')}`,
    created_at: chicagoDate(lead.createdAt),
    name: lead.name || '',
    handle_or_email: lead.email,
    source: SOURCE,
    website_url: lead.website,
    niche: nicheFor(lead.businessType),
    stage: 'New',
    offer: 'Free Audit',
    price: '0',
    next_action: 'Intake: confirm email + website, queue mini audit (48 business hours)',
    next_action_date: '',
    notes,
    email_draft_status: 'n/a',
    owner_bot: 'Client Relationships',
  };
  return HEADER.map((key) => record[key]);
}

export function existingIds(rows) {
  const ids = new Set();
  const [header, ...body] = rows;
  const idCol = header.indexOf('id');
  const notesCol = header.indexOf('notes');
  for (const row of body) {
    if (idCol >= 0 && row[idCol]) ids.add(row[idCol]);
    for (const match of String(row[notesCol] || '').matchAll(/Submission ID: (\S+)/g)) ids.add(match[1].replace(/[.,;|]+$/, ''));
  }
  return ids;
}

/* ---------- main ---------- */

function parseArgs(argv) {
  const args = { csv: DEFAULT_CSV, dryRun: false, sinceDays: 0, envFile: '' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') args.dryRun = true;
    else if (a === '--csv') args.csv = argv[++i];
    else if (a === '--since-days') args.sinceDays = Number(argv[++i]) || 0;
    else if (a === '--env-file') args.envFile = argv[++i];
    else throw new Error(`Unknown argument ${a}`);
  }
  return args;
}

async function loadEnvFile(path) {
  const text = await readFile(path, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.envFile) await loadEnvFile(args.envFile);

  const sourceName = (process.env.LEAD_SOURCE || 'formbold').trim();
  const adapter = ADAPTERS[sourceName];
  if (!adapter) throw new Error(`Unknown LEAD_SOURCE "${sourceName}".`);
  const source = await adapter({ strict: true });
  if (source.missing?.length) throw new Error(`Missing config: ${source.missing.join(', ')} (environment or --env-file).`);

  await access(args.csv).catch(() => { throw new Error(`CSV not found: ${args.csv}`); });
  const text = await readFile(args.csv, 'utf8');
  const rows = parseCsv(text);
  if (!rows.length || rows[0].join(',') !== HEADER.join(',')) {
    throw new Error('CSV header does not match the expected leads.csv columns. Nothing written.');
  }
  const seen = existingIds(rows);

  const cutoff = args.sinceDays ? Date.now() - args.sinceDays * 86400000 : 0;
  const counts = { fetched: source.submissions.length, added: 0, duplicate: 0, skipped: 0 };
  const lines = [];
  const submissions = [...source.submissions].sort((a, b) => (a.createdAt?.getTime() || 0) - (b.createdAt?.getTime() || 0));
  for (const submission of submissions) {
    if (cutoff && submission.createdAt && submission.createdAt.getTime() < cutoff) { counts.skipped++; continue; }
    const { lead, skip } = toLead(submission);
    if (skip) { counts.skipped++; console.log(`skip ${submission.id}: ${skip}`); continue; }
    const rowId = `WO-${lead.id.replace(/^formbold:/, '')}`;
    if (seen.has(lead.id) || seen.has(rowId)) { counts.duplicate++; continue; }
    seen.add(lead.id);
    lines.push(csvLine(rowFor(lead)));
    counts.added++;
    console.log(`${args.dryRun ? 'dry-run: would add' : 'add'} ${rowId}`);
  }

  if (lines.length && !args.dryRun) {
    const prefix = text.endsWith('\n') ? '' : '\n';
    await appendFile(args.csv, `${prefix}${lines.join('\n')}\n`);
  }
  console.log(`Done${args.dryRun ? ' (dry run)' : ''}: ${JSON.stringify(counts)}`);
  return counts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`error: ${error.message}`);
    process.exit(1);
  });
}
