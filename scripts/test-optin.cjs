// Run: node scripts/test-optin.cjs   (no dependencies)
const assert = require('node:assert/strict');
const o = require('../free-audit/optin.js');

// attribution
let a = o.attribution('?utm_source=reddit&utm_medium=post&utm_campaign=aeo1', 'https://www.reddit.com/r/x/comments/1?token=abc#c', '/free-audit/');
assert.deepEqual(a, { utm_source: 'reddit', utm_medium: 'post', utm_campaign: 'aeo1', referrer: 'https://www.reddit.com/r/x/comments/1', landing_path: '/free-audit/' });
a = o.attribution('', '', '/free-audit/');
assert.equal(a.utm_source, 'website-optin');
assert.equal(a.utm_medium, '');
assert.equal(a.referrer, '');
assert.equal(o.attribution('?utm_source=call', '', '/free-audit/').utm_source, 'call');
assert.equal(o.attribution('?utm_source=x', '', '/free-audit/').utm_source, 'x');
assert.equal(o.attribution('?utm_source=%3Cscript%3Ealert(1)%3C/script%3E', '', '/free-audit/').utm_source, 'scriptalert(1)/script');
assert.equal(o.attribution('?utm_source=' + 'a'.repeat(500), '', '/').utm_source.length, 100);
assert.equal(o.attribution('?utm_source=%20%20', '', '/').utm_source, 'website-optin');
assert.equal(o.cleanReferrer('not a url'), '');

// website normalisation
assert.equal(o.normalizeWebsite('example.com'), 'https://example.com/');
assert.equal(o.normalizeWebsite(' http://Example.com/a '), 'http://example.com/a');
assert.equal(o.normalizeWebsite('localhost'), null);
assert.equal(o.normalizeWebsite('javascript:alert(1)'), null);
assert.equal(o.normalizeWebsite(''), null);

// payload
const p = o.payload({ name: ' Jane  ', email: ' j@example.com ', website_url: 'https://example.com/', business_type: 'Agency', recommend_for: 'x'.repeat(900), utm_source: 'x', utm_medium: '', utm_campaign: '', referrer: '', landing_path: '/free-audit/' });
assert.equal(p.name, 'Jane');
assert.equal(p.email, 'j@example.com');
assert.equal(p.source, 'website-optin');
assert.equal(p.recommend_for.length, 500);
assert.equal(p._gotcha, '');
assert.deepEqual(Object.keys(p).sort(), ['_gotcha', 'business_type', 'email', 'landing_path', 'name', 'recommend_for', 'referrer', 'source', 'utm_campaign', 'utm_medium', 'utm_source', 'website_url']);
console.log('optin helper tests passed');
