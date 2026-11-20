'use strict';

// Keys and tokens in text. The window uses it to hide a key the user pasted into a message (a click shows it), and the main process to keep
// keys out of the run log. It is one file that loads both ways: a global (ZSECRETS) in the window, a module in the main process.
// The patterns are the ones with a known shape (a provider's prefix, a private key block, a connection string with a password) and
// assignments of a value to a name that says it is a secret (API_KEY=..., "password: ..."): plain text that only looks like a code is left alone.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api; else root.ZSECRETS = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const MAX_TEXT = 400000;
  // group: which part of the match is the secret (0 = all of it).
  const RULES = [
    { kind: 'private key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, group: 0 },
    { kind: 'API key', re: /\bsk-(?:[A-Za-z0-9]+-)*[A-Za-z0-9_-]{20,}/g, group: 0 },
    { kind: 'GitHub token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/g, group: 0 },
    { kind: 'AWS key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, group: 0 },
    { kind: 'Google key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g, group: 0 },
    { kind: 'Slack token', re: /\bxox[abeprs]-[A-Za-z0-9-]{10,}/g, group: 0 },
    { kind: 'Stripe key', re: /\b[sr]k_(?:live|test)_[0-9A-Za-z]{16,}\b/g, group: 0 },
    { kind: 'JSON web token', re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, group: 0 },
    { kind: 'bearer token', re: /\bBearer\s+([A-Za-z0-9._~+/=-]{20,})/g, group: 1 },
    { kind: 'password in an address', re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:([^\s@/]{3,})@/gi, group: 1 },
    { kind: 'secret', re: /(?:^|[\s,;{(])["']?[A-Za-z0-9_.-]*(?:api[_-]?key|secret|token|passw(?:or)?d|pwd)[A-Za-z0-9_.-]*["']?\s*[:=]\s*(["']?)([^\s"'`,;]{8,})\1/gi, group: 2 },
  ];

  // [{ start, end, kind }] sorted, without overlaps; where two rules find the same place the earlier rule's kind stays.
  function find(text) {
    const s = String(text == null ? '' : text).slice(0, MAX_TEXT);
    if (s.length < 8) return [];
    const hits = [];
    for (const rule of RULES) {
      rule.re.lastIndex = 0;
      let m;
      while ((m = rule.re.exec(s))) {
        if (m[0] === '') { rule.re.lastIndex++; continue; }
        const part = rule.group ? m[rule.group] : m[0];
        if (!part) continue;
        const start = m.index + (rule.group ? m[0].lastIndexOf(part) : 0);
        hits.push({ start, end: start + part.length, kind: rule.kind });
      }
    }
    hits.sort((a, b) => a.start - b.start || b.end - a.end);
    const out = [];
    for (const h of hits) {
      const last = out[out.length - 1];
      if (last && h.start < last.end) { if (h.end > last.end) last.end = h.end; continue; }
      out.push({ ...h });
    }
    return out;
  }

  // What stands in the place of a secret: its first characters (a prefix like sk- tells which key it is), dots, its last two.
  function hide(secret) {
    const v = String(secret);
    if (/^-----BEGIN /.test(v)) return '••• private key •••';
    return v.length >= 14 ? v.slice(0, 4) + '••••••' + v.slice(-2) : '•'.repeat(Math.min(v.length, 10));
  }

  function mask(text) {
    const s = String(text == null ? '' : text);
    const hits = find(s);
    if (!hits.length) return s;
    let out = '', at = 0;
    for (const h of hits) { out += s.slice(at, h.start) + hide(s.slice(h.start, h.end)); at = h.end; }
    return out + s.slice(at);
  }

  return { find, hide, mask };
});
