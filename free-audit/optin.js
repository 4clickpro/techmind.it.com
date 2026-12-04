/*
 * Free AI Visibility mini audit opt-in page (progressive enhancement).
 *
 * - Fills the hidden attribution fields (utm_source, utm_medium, utm_campaign,
 *   referrer, landing_path) from the URL, e.g. ?utm_source=x / reddit / call.
 *   With no utm_source the value is "website-optin".
 * - Upgrades <form id="optin-form"> to a JSON fetch() POST to the form's `action`
 *   (FormBold). On success the form is hidden and the thank-you state and the
 *   next-step offers are shown on the same page.
 * - No dependencies, no cookies, no storage. The endpoint lives only in the
 *   form's `action`; while it still contains the FORM_ID placeholder the script
 *   refuses to send, so a lead can never be silently lost to a dead endpoint.
 *
 * The helper functions are exported for tests (node) and used in the browser.
 */
(function (root) {
  'use strict';

  var DEFAULT_SOURCE = 'website-optin';
  var FALLBACK_EMAIL = 'd5jygddg@mail.grokbot.com';

  function clean(value, max) {
    // Keep attribution values short and plain: drop control chars and angle brackets.
    return String(value == null ? '' : value)
      .replace(/[\u0000-\u001f\u007f<>]/g, '')
      .trim()
      .slice(0, max || 100);
  }

  function normalizeWebsite(raw) {
    var value = String(raw || '').trim();
    if (!value) return null;
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = 'https://' + value;
    try {
      var url = new URL(value);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
      if (url.hostname.indexOf('.') === -1) return null;
      return url.href;
    } catch (e) {
      return null;
    }
  }

  // Referrer without its query string or fragment (no tokens or search terms are stored).
  function cleanReferrer(ref) {
    if (!ref) return '';
    try {
      var url = new URL(ref);
      return clean(url.origin + url.pathname, 200);
    } catch (e) {
      return '';
    }
  }

  function attribution(search, referrer, pathname) {
    var params = new URLSearchParams(search || '');
    return {
      utm_source: clean(params.get('utm_source'), 100) || DEFAULT_SOURCE,
      utm_medium: clean(params.get('utm_medium'), 100),
      utm_campaign: clean(params.get('utm_campaign'), 100),
      referrer: cleanReferrer(referrer),
      landing_path: clean(pathname || '/free-audit/', 200)
    };
  }

  function payload(values) {
    return {
      name: clean(values.name, 100),
      email: String(values.email || '').trim(),
      website_url: values.website_url,
      business_type: clean(values.business_type, 100),
      recommend_for: clean(values.recommend_for, 500),
      source: DEFAULT_SOURCE,
      utm_source: values.utm_source,
      utm_medium: values.utm_medium,
      utm_campaign: values.utm_campaign,
      referrer: values.referrer,
      landing_path: values.landing_path,
      _gotcha: ''
    };
  }

  var api = {
    clean: clean,
    normalizeWebsite: normalizeWebsite,
    cleanReferrer: cleanReferrer,
    attribution: attribution,
    payload: payload,
    DEFAULT_SOURCE: DEFAULT_SOURCE
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  /* ---------- browser wiring ---------- */
  var doc = root && root.document;
  if (!doc) return;

  function init() {
    var form = doc.getElementById('optin-form');
    if (!form) return;

    var field = function (name) { return form.elements[name]; };
    var attr = attribution(root.location.search, doc.referrer, root.location.pathname);
    Object.keys(attr).forEach(function (key) {
      if (field(key)) field(key).value = attr[key];
    });

    if (!('fetch' in root) || !('FormData' in root)) return; // plain POST still works

    var nameInput = field('name');
    var emailInput = field('email');
    var websiteInput = field('website_url');
    var typeInput = field('business_type');
    var honeypot = field('_gotcha');
    var button = form.querySelector('button[type="submit"]');
    var error = doc.getElementById('optin-error');
    var wrap = doc.getElementById('optin-form-wrap');
    var thanks = doc.getElementById('optin-thanks');
    var thanksName = doc.getElementById('optin-thanks-name');
    var next = doc.getElementById('optin-next');
    var idleLabel = button ? button.textContent : '';
    var inputs = [nameInput, emailInput, websiteInput, typeInput];

    function clearError() {
      error.textContent = '';
      error.className = 'text-sm';
      inputs.forEach(function (input) { input.removeAttribute('aria-invalid'); });
    }

    function fail(text, input) {
      error.textContent = text;
      error.className = 'text-sm text-red-300';
      if (input) {
        input.setAttribute('aria-invalid', 'true');
        input.focus();
      }
    }

    function setBusy(busy) {
      form.setAttribute('aria-busy', busy ? 'true' : 'false');
      if (button) {
        button.disabled = busy;
        button.textContent = busy ? 'Sending\u2026' : idleLabel;
      }
    }

    function showThanks(firstName) {
      if (firstName) thanksName.textContent = ', ' + firstName;
      wrap.hidden = true;
      thanks.hidden = false;
      next.hidden = false;
      thanks.focus();
    }

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      clearError();

      var name = clean(nameInput.value, 100);
      if (!name) return fail('Please enter your name.', nameInput);
      var email = String(emailInput.value || '').trim();
      if (!email || !emailInput.checkValidity()) return fail('Please enter a valid email address.', emailInput);
      var website = normalizeWebsite(websiteInput.value);
      if (!website) return fail('Please enter your business website, for example example.com.', websiteInput);
      if (!typeInput.value) return fail('Please choose your business type.', typeInput);

      var firstName = name.split(/\s+/)[0].slice(0, 40);

      // Honeypot: a person never fills this in. Pretend success, send nothing.
      if (honeypot && honeypot.value) return showThanks(firstName);

      var endpoint = form.getAttribute('action') || '';
      if (!endpoint || endpoint.indexOf('FORM_ID') !== -1) {
        return fail('This form is not connected yet. Please email ' + FALLBACK_EMAIL + ' with your website address.');
      }

      var body = payload({
        name: name,
        email: email,
        website_url: website,
        business_type: typeInput.value,
        recommend_for: field('recommend_for').value,
        utm_source: field('utm_source').value,
        utm_medium: field('utm_medium').value,
        utm_campaign: field('utm_campaign').value,
        referrer: field('referrer').value,
        landing_path: field('landing_path').value
      });

      setBusy(true);
      var controller = 'AbortController' in root ? new AbortController() : null;
      var timer = controller ? setTimeout(function () { controller.abort(); }, 15000) : null;

      fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
        signal: controller ? controller.signal : undefined
      })
        .then(function (response) {
          if (!response.ok) throw new Error('status ' + response.status);
          showThanks(firstName);
        })
        .catch(function () {
          fail('Sorry, that did not go through. Please try again, or email ' + FALLBACK_EMAIL + ' with your website address.');
        })
        .then(function () {
          if (timer) clearTimeout(timer);
          setBusy(false);
        });
    });
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init);
  else init();
})(typeof window !== 'undefined' ? window : undefined);
