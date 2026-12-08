'use strict';
require('./tmpclean.cjs');

// The Design Studio's own harness, as a design turn uses it: which tools it offers (and which it keeps back),
// what each of its tools does on a real workspace, that every scaffold and skill name its prompt and tool
// descriptions mention resolves, and the design systems and project folders it works with. It renders in
// Electron (preview, done and the PDF export run a headless page), so it runs under Electron.

const { app } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-design-studio-'));
app.setPath('userData', path.join(tmp, 'userData'));
app.on('window-all-closed', () => {});

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { console.log('  ok   ', name); passed++; }
  else { console.error('  FAIL ', name, detail === undefined ? '' : detail); failed++; }
}
// one broken check must not stop the rest, nor leave Electron running
async function section(title, fn) {
  console.log('\n' + title);
  try { await fn(); } catch (e) { check(title + ' (threw)', false, (e && e.stack) || e); }
}
const parse = (out) => (typeof out === 'string' ? JSON.parse(out) : out);

app.whenReady().then(async () => {
  try {
    const studios = require('../app/studios/registry.cjs');
    const harness = require('../app/harness/index.cjs');
    const workspace = require('../app/studios/design/workspace.cjs');
    const prompt = require('../app/studios/design/prompt.cjs');
    const ds = studios.get('design');
    const ws = path.join(tmp, 'ws');
    fs.mkdirSync(ws, { recursive: true });
    const call = (name, args, loaded) => ds.tools.call('a1', name, args || {}, null, { root: ws, loaded });
    const names = (defs) => defs.map((d) => d.name);

    await section('A. the studio and what it offers', async () => {
      const entry = studios.rendererList().find((s) => s.id === 'design');
      check('the registry lists the Design Studio as a real studio', Boolean(entry) && entry.placeholder === false && entry.name === 'Design Studio', entry);
      const c = ds.capabilities;
      check('it works alone: no subagents, brain, incognito, orb, managers or browser; its own boards on',
        !c.subagents && !c.brain && !c.incognito && !c.stageOrb && !c.managers && !c.browser && c.componentsBoard && c.previewBoard && c.design, c);

      const ctx = harness.createSessionContext({ studio: 'design', root: ws });
      const main = names(ctx.defsFor('main', {})), plan = names(ctx.defsFor('main', { plan: true }));
      check('a design turn gets its design tools: inspect_workspace, scaffold, skill, preview, tweaks, done',
        ['inspect_workspace', 'scaffold', 'skill', 'preview', 'tweaks', 'done'].every((n) => main.includes(n)), main);
      check('no team, brain, present or goal_set in the Design Studio',
        !main.some((n) => /^(subagent_|team_|brain_|board_)/.test(n) || n === 'present' || n === 'goal_set'), main);
      check('plan mode only looks: no scaffold, preview, done or export, and no file writes',
        ['inspect_workspace', 'skill', 'tweaks'].every((n) => plan.includes(n)) && !plan.some((n) => ['scaffold', 'preview', 'done', 'export_artifact', 'write', 'edit', 'apply_patch', 'shell'].includes(n)), plan);
      check('workers get nothing here (the studio has none)', ds.defsFor('worker', {}, {}).length === 0);
      check('inspect_workspace, skill and tweaks only look (they may run side by side)',
        ds.isLooking('inspect_workspace') && ds.isLooking('skill') && ds.isLooking('tweaks') && !ds.isLooking('scaffold') && !ds.isLooking('done'));
      check('a design turn runs its looks and the read-only base tools side by side, never a write or a build',
        ['inspect_workspace', 'skill', 'tweaks', 'read', 'grep', 'glob'].every((n) => ctx.parallel(n, { path: 'index.html', pattern: 'x' }) === true) &&
        ['write', 'edit', 'scaffold', 'preview', 'done', 'shell'].every((n) => ctx.parallel(n, { path: 'index.html' }) === false));
    });

    await section('B. every name the model is told about resolves', async () => {
      const manifest = workspace.loadScaffoldManifest();
      const resolves = (kind) => {
        const low = kind.toLowerCase();
        return Object.entries(manifest).some(([k, e]) => k.toLowerCase() === low || (e.aliases || []).some((a) => String(a).toLowerCase() === low));
      };
      const scaffoldDef = ds.tools.defs.find((d) => d.name === 'scaffold');
      const fromDesc = [...scaffoldDef.parameters.properties.kind.description.matchAll(/"([a-z0-9-]+)"/g)].map((m) => m[1]);
      const modes = ['slides', 'website', 'document', 'animation'].map((format) => prompt.systemPrompt({ format }, null, {})).join('\n');
      const fromModes = [...modes.matchAll(/[Ss]caffold `([a-z0-9-]+)`/g)].map((m) => m[1]);
      const unknown = [...fromDesc, ...fromModes].filter((k) => !resolves(k));
      check('every scaffold kind in the tool description and the mode notes exists (' + (fromDesc.length + fromModes.length) + ' names)',
        fromDesc.length >= 5 && fromModes.length >= 2 && unknown.length === 0, unknown);

      const skillDef = ds.tools.defs.find((d) => d.name === 'skill');
      const skillNames = [...skillDef.description.matchAll(/"([a-z0-9:-]+)"/g), ...modes.matchAll(/skill\(\{ name: "([a-z0-9:-]+)" \}\)/g)].map((m) => m[1]);
      const missing = skillNames.filter((n) => workspace.loadSkillByName(n).status === 'not-found');
      check('every skill the tool description and the mode notes name loads (' + skillNames.length + ' names)', skillNames.length >= 8 && missing.length === 0, missing);

      const listed = prompt.buildResourceManifest();
      check('the resource list in the prompt names the scaffolds, method skills and brand references',
        /saas-sidebar-shell/.test(listed) && /design-system-baton/.test(listed) && /Brand DESIGN\.md references/.test(listed), listed.slice(0, 300));
    });

    await section('C. inspect_workspace, scaffold, skill and tweaks on a real folder', async () => {
      check('an empty folder is inspected without error', /Entry candidates: none/.test(await call('inspect_workspace')));

      const deck = await call('scaffold', { kind: 'slide-16-9', destPath: 'deck.html' });
      check('scaffold copies a starter by its short name and keeps its extension', /Scaffolded slide-16-9-deck -> deck\.html/.test(deck) && fs.existsSync(path.join(ws, 'deck.html')), deck);
      const shell = await call('scaffold', { kind: 'saas-sidebar-shell', destPath: 'App.html' });
      check('a JSX starter asked for as .html is written as .jsx', /-> App\.jsx/.test(shell) && fs.existsSync(path.join(ws, 'App.jsx')), shell);
      const unknown = await call('scaffold', { kind: 'no-such-thing', destPath: 'x.jsx' });
      check('an unknown kind is refused with the kinds there are', unknown && /Unknown scaffold kind/.test(unknown.error) && /iphone-frame/.test(unknown.error), unknown);
      const outside = await call('scaffold', { kind: 'hero', destPath: '../escape.jsx' });
      check('a destination outside the workspace is refused', outside && outside.error && !fs.existsSync(path.join(tmp, 'escape.jsx')), outside);

      const seen = new Set();
      const first = await call('skill', { name: 'pitch-deck' }, seen), again = await call('skill', { name: 'pitch-deck' }, seen);
      check('skill returns the guide once per turn, then points back to it', typeof first === 'string' && first.length > 500 && /already loaded/.test(again), String(again).slice(0, 120));
      const brand = await call('skill', { name: 'brand:stripe' }, new Set());
      check('a brand reference loads as its DESIGN.md', typeof brand === 'string' && brand.length > 200, String(brand).slice(0, 120));
      const noSkill = await call('skill', { name: 'not-a-skill' }, new Set());
      check('an unknown skill is an error, not an empty guide', noSkill && typeof noSkill.error === 'string', noSkill);

      fs.writeFileSync(path.join(ws, 'tweak.jsx'), 'const TWEAKS = /*EDITMODE-BEGIN*/{"accent": "#2563eb", "radius": 12}/*EDITMODE-END*/;\nfunction App() { return <div/>; }\n');
      const tw = parse(await call('tweaks', { path: 'tweak.jsx' }));
      check('tweaks reads the EDITMODE block of a file', tw.blocks.length === 1 && tw.blocks[0].tokens.accent === '#2563eb' && tw.blocks[0].tokens.radius === 12, tw);
      fs.writeFileSync(path.join(ws, 'broken.jsx'), 'const T = /*EDITMODE-BEGIN*/{"a": 1}\n');
      const twBad = parse(await call('tweaks', { path: 'broken.jsx' }));
      check('a block without its end marker is reported as invalid', twBad.invalid.length === 1, twBad);

      const after = await call('inspect_workspace');
      check('inspect_workspace then lists the entries and sources', /Entry candidates: .*App\.jsx/.test(after) && /deck\.html/.test(after), after);
    });

    await section('D. done: what it refuses and what it passes', async () => {
      fs.writeFileSync(path.join(ws, 'Bad.jsx'), "import React from 'react';\nfunction App() { return <main>Hi</main>; }\n");
      const bad = parse(await call('done', { path: 'Bad.jsx' }));
      check('JSX with an ES import and no mount call has errors, each named',
        bad.status === 'has_errors' && bad.errors.some((e) => /import/.test(e.message)) && bad.errors.some((e) => /createRoot/.test(e.message)), bad.errors);
      fs.writeFileSync(path.join(ws, 'page.html'), '<!doctype html><html><head><title>t</title></head><body><main><h1>Hello</h1><img src="x.png"><a href="#">go</a></main></body></html>');
      const lint = parse(await call('done', { path: 'page.html' }));
      check('HTML without alt text, with a dead href="#" and a missing picture has errors',
        lint.status === 'has_errors' && lint.errors.some((e) => /alt/.test(e.message)) && lint.errors.some((e) => /href="#"/.test(e.message)), lint.errors);
      fs.writeFileSync(path.join(ws, 'good.html'), '<!doctype html><html><head><meta charset="utf-8"><title>Good</title><style>body{font:16px system-ui;margin:0;padding:32px;background:#fafaf7;color:#1b1b18}</style></head><body><main><h1>Seahorses</h1><p>Male seahorses carry the young.</p><button type="button">More</button></main></body></html>');
      const good = parse(await call('done', { path: 'good.html' }));
      check('a clean page passes, with the note to stop and sum up', good.status === 'ok' && /STOP/.test(good.note), good);
      const none = parse(await call('done', { path: 'nothing.html' }));
      check('a missing file is an error, not a pass', none.status === 'has_errors' && /not found/.test(none.errors[0].message), none);
    });

    await section('E. preview renders the page and runs its steps', async () => {
      fs.writeFileSync(path.join(ws, 'form.html'), '<!doctype html><html><head><meta charset="utf-8"><title>Form</title></head><body><main><h1 id="t">Sign up</h1><input id="mail" aria-label="Mail"><button id="go" type="button" onclick="document.getElementById(\'t\').textContent=\'Thanks\'">Send</button></main></body></html>');
      const res = parse(await call('preview', {
        path: 'form.html', viewport: { width: 800, height: 600 },
        steps: [{ action: 'fill', selector: '#mail', value: 'a@b.c' }, { action: 'click', selector: '#go' }, { action: 'assert', selector: '#t', text: 'Thanks' }],
      }));
      check('preview renders at the asked size with no console or asset errors', res.ok === true && res.metrics.width === 800 && res.metrics.nodes > 3 && res.consoleErrors.length === 0, res.summary);
      check('its steps run in order and the assertion holds', Array.isArray(res.steps) && res.steps.length === 3 && res.steps.every((s) => s.ok === true), res.steps);
      const wrong = parse(await call('preview', { path: 'form.html', steps: [{ action: 'assert', selector: '#t', text: 'Never shown' }] }));
      check('an assertion that does not hold is reported as failed', Array.isArray(wrong.steps) && wrong.steps[0] && wrong.steps[0].ok === false, wrong.steps);
      fs.writeFileSync(path.join(ws, 'throws.html'), '<!doctype html><html><body><script>throw new Error("boom")</script><p>x</p></body></html>');
      const thr = parse(await call('preview', { path: 'throws.html' }));
      check('a page that throws is not ok, and the error is shown', thr.ok === false && thr.consoleErrors.some((e) => /boom/.test(JSON.stringify(e))), thr.summary);
    });

    await section('F. UI kit and export', async () => {
      const kit = parse(await call('decompose_to_ui_kit', {
        slug: 'Sea Kit', indexHtml: '<!doctype html><html><body><button class="btn">Go</button></body></html>',
        components: [{ name: 'Button', filename: 'Button.tsx', source: 'export function Button() { return null; }', propsSummary: 'label' }],
        tokens: [{ name: 'accent', value: '#2563eb', category: 'color' }, { name: 'space-2', value: '8px', category: 'spacing' }],
      }));
      const kitDir = path.join(ws, 'ui_kits', 'sea-kit');
      check('decompose_to_ui_kit writes index, components, tokens, manifest and README under a clean slug',
        kit.ok && kit.slug === 'sea-kit' && ['index.html', 'components/Button.tsx', 'tokens.css', 'manifest.json', 'README.md'].every((f) => fs.existsSync(path.join(kitDir, f)))
          && /--accent: #2563eb;/.test(fs.readFileSync(path.join(kitDir, 'tokens.css'), 'utf8')), kit);
      const html = parse(await call('export_artifact', { path: 'good.html', format: 'html' }));
      check('export_artifact writes a standalone HTML file into exports/', html.ok && html.path === 'exports/good.html' && fs.existsSync(path.join(ws, html.path)), html);
      const pdf = parse(await call('export_artifact', { path: 'good.html', format: 'pdf', outPath: 'out/good.pdf' }));
      check('and a real PDF', pdf.ok && pdf.bytes > 500 && fs.readFileSync(path.join(ws, 'out', 'good.pdf')).subarray(0, 4).toString() === '%PDF', pdf);
      const escape = await call('export_artifact', { path: 'good.html', format: 'html', outPath: '../x.html' });
      check('an export outside the workspace is refused', escape && escape.error, escape);
    });

    await section('G. the prompt follows the workspace and the mode', async () => {
      const ctxWith = { root: () => ws };
      const before = prompt.systemPrompt({}, null, ctxWith);
      await call('scaffold', { kind: 'design-system', destPath: 'DESIGN.md' });
      const withDm = prompt.systemPrompt({}, null, ctxWith);
      check('a DESIGN.md in the workspace becomes the project authority in the prompt', !/Active Workspace DESIGN\.md/.test(before) && /Active Workspace DESIGN\.md/.test(withDm));
      const slides = prompt.systemPrompt({ format: 'slides' }, null, {}), plain = prompt.systemPrompt({}, null, {});
      check('a mode adds its note, and only then', /Selected Mode: SLIDES/.test(slides) && !/Selected Mode/.test(plain));
      const plan = prompt.systemPrompt({ plan: true }, null, {});
      check('plan mode leaves out the resource list and the build sections', /read-only planning/.test(plan) && !/Concrete scaffolds/.test(plan));
      const note = ds.requestNote({}, { root: ws }), emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-empty-'));
      check('each request carries the design view of the workspace, so the first round needs no inspect_workspace, unless the history carries the same view already',
        /^# The design workspace now/.test(note) && /Entry candidates:/.test(note) && /DESIGN\.md:/.test(note) &&
        ds.requestNote({}, { root: emptyDir }) === '' && ds.requestNote({}, {}) === '' &&
        ds.requestNote({}, { root: ws, seen: (t) => t === note }) === '' && ds.requestNote({}, { root: ws, seen: () => false }) === note &&
        !/Prefer `inspect_workspace` first/.test(plain) && /carries the design workspace summary/.test(plain), note.slice(0, 300));
    });

    await section('H. design systems and project folders', async () => {
      const designs = require('../app/designs.cjs');
      const saved = await designs.save({
        name: 'Test Atelier', style: 'Minimal', description: 'Clean test design system', colors: ['#0c0c0d', '#f5f5f5'], fonts: ['DM Sans'],
        guide: 'Ground #0c0c0d, ink #f5f5f5, 8px spacing.', html: '<!doctype html><html><body><h1>Test</h1></body></html>',
      });
      const upd = saved.ok ? designs.update(saved.design.id, { name: 'Test Atelier v2', colors: ['#111111', '#ffffff', '#2563eb'] }) : { ok: false };
      check('a saved design system can be renamed and recoloured', saved.ok && upd.ok && upd.design.name === 'Test Atelier v2' && upd.design.colors.length === 3, { saved: saved.ok, upd });
      const rm = saved.ok ? designs.remove(saved.design.id) : { ok: false };
      const after = designs.list(), all = [...(after.custom || []), ...(after.systems || []), ...(after.templates || [])];
      check('and removed', rm.ok && saved.ok && !all.some((d) => d && d.id === saved.design.id) && all.length > 0, rm);

      const projects = require('../app/projects.cjs');
      const autoDir = path.join(tmp, 'auto-projects');
      fs.mkdirSync(autoDir, { recursive: true });
      projects.configure({ file: () => path.join(tmp, 'projects.json'), legacy: () => null, base: () => autoDir, notify: () => {} });
      const e1 = projects.ensure('Obsidian Lab'), e2 = projects.ensure('Another');
      const userDir = path.join(tmp, 'my-own-folder');
      fs.mkdirSync(userDir, { recursive: true });
      projects.add(userDir, 'Custom Chosen');
      const e3 = projects.ensure('Should keep the chosen one');
      check('a turn without a folder gets one made; a folder already chosen is kept',
        e1.ok && e1.created === true && fs.existsSync(e1.project.path) && e2.ok && e2.created === false && e2.project.id === e1.project.id
          && e3.ok && e3.created === false && e3.project.path === userDir, { e1, e2, e3 });
    });
  } catch (e) {
    check('the suite ran to its end', false, (e && e.stack) || e);
  }
  console.log(`\nDesign Studio: ${passed} passed, ${failed} failed`);
  app.exit(failed > 0 ? 1 : 0);
});
