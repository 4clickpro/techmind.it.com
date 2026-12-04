// Run: node scripts/test-sync-leads.mjs   (no dependencies, no network)
import assert from 'node:assert/strict';
import { toLead, leadToNotionProperties, leadNotes, nicheFor } from './sync-leads.mjs';

const when = new Date('2026-12-04T18:00:00Z');
const plain = (rich) => rich.map((p) => p.text.content).join('');

// Old /aeo-agency/ form: behaviour unchanged.
let { lead } = toLead({ id: 'formbold:1', createdAt: when, fields: { email: 'a@example.com', website_url: 'example.com', _gotcha: '' } });
let props = leadToNotionProperties(lead);
assert.equal(plain(props.Notes.rich_text), 'Submitted via the website free-audit form. Submitted: Dec 4, 2026, 12:00 PM CST (2026-12-04T18:00:00.000Z). Submission ID: formbold:1');
assert.equal(props['Contact Name'], undefined);
assert.equal(props.Niche, undefined);
assert.equal(props.Source.select.name, 'Website form');

// Opt-in page submission.
({ lead } = toLead({ id: 'formbold:2', createdAt: when, fields: {
  name: 'Jane Doe', email: 'jane@example.com', website_url: 'https://www.example.com/', business_type: 'Online store',
  recommend_for: 'organic\ncoffee\n beans', source: 'website-optin', utm_source: 'reddit', utm_medium: 'post', utm_campaign: 'aeo1',
  referrer: 'https://www.reddit.com/r/x', landing_path: '/free-audit/', _gotcha: '' } }));
props = leadToNotionProperties(lead);
assert.equal(plain(props['Contact Name'].rich_text), 'Jane Doe');
assert.equal(props.Niche.select.name, 'E-commerce');
const notes = plain(props.Notes.rich_text);
assert.match(notes, /Submission ID: formbold:2\./);
assert.match(notes, /Source: website-optin\./);
assert.match(notes, /utm_source=reddit, utm_medium=post, utm_campaign=aeo1, referrer=https:\/\/www\.reddit\.com\/r\/x, landing=\/free-audit\//);
assert.match(notes, /Business type: Online store\./);
assert.match(notes, /recommend them for: organic coffee beans$/);
assert.equal(lead.dedupeKey, 'jane@example.com|example.com');

// Long answers cannot push the submission id out of the 2000-char Notion field.
({ lead } = toLead({ id: 'formbold:3', createdAt: when, fields: { name: 'n'.repeat(500), email: 'b@example.com', website: 'example.com', recommend_for: 'r'.repeat(5000), utm_source: 'u'.repeat(900), referrer: 'x'.repeat(900) } }));
const long = leadNotes(lead);
assert.ok(long.length < 2000, `notes length ${long.length}`);
assert.match(long, /Submission ID: formbold:3\./);

// Spam handling is unchanged.
assert.equal(toLead({ id: 'x', fields: { email: 'a@example.com', website_url: 'example.com', _gotcha: 'bot' } }).skip, 'honeypot');
assert.equal(toLead({ id: 'x', fields: { email: 'nope', website_url: 'example.com' } }).skip, 'invalid email');
assert.equal(toLead({ id: 'x', fields: { email: 'a@example.com', website_url: 'localhost' } }).skip, 'invalid website');

// Niche mapping.
for (const [label, niche] of [['Local or service business', 'Other'], ['B2B company or consultant', 'Professional Services'], ['Online store', 'E-commerce'], ['Software product', 'B2B SaaS'], ['Agency', 'Agency'], ['Other', 'Other'], ['', '']]) {
  assert.equal(nicheFor(label), niche, label);
}
console.log('sync-leads tests passed');
