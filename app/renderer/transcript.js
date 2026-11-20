'use strict';

// A conversation as Markdown, for /copy: who said what, the files an answer's turn changed, the files a message came with.
// Pure text in, text out, so it loads as a global in the window (ZTRANSCRIPT) and as a module in tests.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api; else root.ZTRANSCRIPT = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const MINUS = '−';
  const fileLine = (f) => '- `' + String(f.path || '').replace(/`/g, "'") + '` ' + (f.status === 'added' ? '(new' : f.status === 'deleted' ? '(deleted' : '(changed')
    + (f.add || f.del ? ', +' + (f.add || 0) + ' ' + MINUS + (f.del || 0) : '') + ')';

  // messages: [{ role: 'user' | 'assistant', content, attachments? }]; extras.changed: the cards of changed files ({ after, files, more });
  // extras.mask(text): applied to every message (the keys a user pasted are not copied out).
  function toMarkdown(messages, extras = {}) {
    const mask = typeof extras.mask === 'function' ? extras.mask : (s) => s;
    const cards = Array.isArray(extras.changed) ? extras.changed : [];
    const out = ['# Conversation', ''];
    (Array.isArray(messages) ? messages : []).forEach((m, i) => {
      if (!m || (m.role !== 'user' && m.role !== 'assistant')) return;
      out.push(m.role === 'user' ? '## You' : '## Zen', '', mask(String(m.content || '')).trim(), '');
      const names = (Array.isArray(m.attachments) ? m.attachments : []).map((a) => (typeof a === 'string' ? a : a && a.name)).filter(Boolean);
      if (names.length) out.push('_Attached: ' + names.join(', ') + '_', '');
      for (const card of cards) {
        if (Number(card.after) !== i || !Array.isArray(card.files) || !card.files.length) continue;
        out.push('_Files this turn changed:_', '', ...card.files.map(fileLine));
        if (card.more) out.push('- … and ' + card.more + ' more');
        out.push('');
      }
    });
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
  }

  return { toMarkdown };
});
