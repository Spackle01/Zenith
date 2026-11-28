'use strict';
require('./tmpclean.cjs');

const { app } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-design-studio-'));
app.setPath('userData', path.join(tmp, 'userData'));
process.env.ZENITH_IDLE_MS = '2500';
process.env.ZENITH_GOAL_GATE = '0';
app.on('window-all-closed', () => {});

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { console.log('  ok   ', name); passed++; }
  else { console.error('  FAIL ', name, detail || ''); failed++; }
}

app.whenReady().then(async () => {
  const { start, heard } = require('./mock-provider.cjs');
  const mock = await start();
  const providers = require('../app/providers.cjs');
  const catalog = require('../app/catalog.cjs');
  providers.chatTarget = () => ({ url: mock.url, key: 'test' });
  const m = (provider, id, level) => ({ key: provider + '/' + id, group: 'api', provider, providerName: provider, id, name: id, level, note: 'mock', billing: 'test', efforts: null });
  catalog.roster = async () => [m('mockA', 'good-h', 'high')];
  catalog.effortsOf = async () => null;

  const studios = require('../app/studios/registry.cjs');
  const chat = require('../app/chat.cjs');
  const harness = require('../app/harness/index.cjs');
  const ds = studios.get('design');
  // a design turn runs in its own harness session (as chat.cjs makes it), so its skills are read there
  const designCtx = () => harness.createSessionContext({ studio: 'design', root: ws });
  const ws = path.join(tmp, 'ws');
  fs.mkdirSync(ws, { recursive: true });
  chat.configure({ root: () => ws });
  const LEAD = { group: 'api', provider: 'mockA', id: 'lead-1', name: 'Lead' };

  const runTurn = (messages, session, extra) => new Promise((resolve) => {
    const events = [];
    const wc = { isDestroyed: () => false, send: (_c, ev) => { events.push(ev); if (ev.type === 'done' || ev.type === 'error') resolve(events); } };
    chat.send(wc, { model: LEAD, messages, session, access: 'turbo', effort: 'medium', ...(extra || {}) });
  });

  // 1. Studios Registry structure
  const list = studios.rendererList();
  check('registry exposes 6 studios in order including real Design Studio and placeholder Content Studio',
    list.map((s) => s.id).join(',') === 'base,design,skillcreator,trader,content,automation'
      && list.find((s) => s.id === 'design').placeholder === false
      && list.find((s) => s.id === 'content').placeholder === true,
    list.map((s) => [s.id, s.placeholder]));

  check('Design Studio capabilities disable subagents, brain, incognito, orb and enable boards',
    ds.capabilities.subagents === false
      && ds.capabilities.brain === false
      && ds.capabilities.incognito === false
      && ds.capabilities.stageOrb === false
      && ds.capabilities.componentsBoard === true
      && ds.capabilities.previewBoard === true,
    ds.capabilities);

  // 2. OpenDesign Brand Engine + Validate + Preview + Components
  const ext = await ds.tools.call('design_brand_extract', {
    name: 'Nordic Slate',
    accent: '#2563eb',
    scheme: 'dark',
    fonts: ['Space Grotesk', 'DM Sans'],
  }, { root: ws });

  check('design_brand_extract writes DESIGN.md, variables.css, tokens.json, kit.html cleanly',
    ext.ok && ext.writtenFiles.length === 4 && fs.existsSync(path.join(ws, 'design', 'nordic-slate', 'DESIGN.md')) && fs.existsSync(path.join(ws, 'design', 'nordic-slate', 'kit.html')),
    ext);

  const valMd = await ds.tools.call('design_validate', { path: 'design/nordic-slate/DESIGN.md', kind: 'design-md' }, { root: ws });
  const valHtml = await ds.tools.call('design_validate', { path: 'design/nordic-slate/kit.html', kind: 'html' }, { root: ws });
  check('design_validate passes all 8 OpenDesign rule sections and HTML syntax / data-od-id / EDITMODE checks',
    valMd.ok && valMd.missingSections.length === 0 && valMd.bytes >= 800 && valHtml.ok && valHtml.odIds.length >= 5 && valHtml.hasTweaks,
    { valMd, valHtml });

  const insp = await ds.tools.call('design_preview', { action: 'inspect', path: 'design/nordic-slate/kit.html' }, { root: ws });
  const twk = await ds.tools.call('design_preview', { action: 'tweak', path: 'design/nordic-slate/kit.html', tweaks: { accent: '#ef4444', radius: 14 } }, { root: ws });
  check('design_preview inspects [data-od-id] elements and patches /*EDITMODE*/ JSON safely',
    insp.ok && insp.targets.length >= 5 && twk.ok && twk.tweaks.accent === '#ef4444' && twk.tweaks.radius === 14,
    { insp, twk });

  // 3. Components Board lifecycle
  const savedComp = await ds.tools.call('design_component', {
    action: 'save',
    name: 'Pill Action Button',
    category: 'buttons',
    description: 'Zero-outline monochrome pill button',
    html: '<button data-od-id="pill-cta" style="border:0;border-radius:999px;padding:10px 18px;background:#fff;color:#000">Launch</button>',
  }, { root: ws });
  const compList = await ds.tools.call('design_component', { action: 'list' }, { root: ws });
  const rmComp = await ds.tools.call('design_component', { action: 'remove', id: savedComp.component.id }, { root: ws });
  check('design_component saves to workspace+library, lists on board, and removes cleanly',
    savedComp.ok && compList.components.some((c) => c.name === 'Pill Action Button') && rmComp.ok,
    { savedComp, count: compList.components.length, rmComp });

  // 4. Harness & chat.cjs studio routing verification (Base vs Design)
  mock.brain = () => ({ text: 'Studio turn ok' });
  await runTurn([{ role: 'user', content: 'hi from base, show my managers' }], 's-base', { studio: 'base', work: 'subagents', brain: true });
  const baseReq = mock.log[0];
  await runTurn([{ role: 'user', content: 'build a pricing card' }], 's-design', { studio: 'design', work: 'subagents', brain: true, incognito: true });
  const designReq = mock.log[1];

  const baseToolNames = new Set(baseReq.tools || []);
  const designToolNames = new Set(designReq.tools || []);

  check('Base Studio keeps subagent/brain/manager tools',
    baseToolNames.has('team_start') && baseToolNames.has('manager_list') && baseToolNames.has('brain_read'),
    [...baseToolNames].slice(0, 15));

  check('Design Studio blocks subagent/brain/manager tools even if requested, while exposing normal + OpenDesign tools',
    !designToolNames.has('team_start')
      && !designToolNames.has('subagent_wait')
      && !designToolNames.has('brain_read')
      && !designToolNames.has('manager_list')
      && designToolNames.has('read')
      && designToolNames.has('write')
      && designToolNames.has('shell')
      && designToolNames.has('web_search')
      && designToolNames.has('design_brand_extract')
      && designToolNames.has('design_validate')
      && designToolNames.has('design_component')
      && designToolNames.has('design_preview')
      && designToolNames.has('get_skill'),
    [...designToolNames]);

  check('Design Studio uses dedicated OpenDesign + Claude Design system prompt',
    designReq.sys.includes('Zenith Design Studio') && designReq.sys.includes('data-od-id') && !designReq.sys.includes('You are the lead of a team in Zenith'),
    designReq.sys.slice(0, 300));

  // Verify Design Studio skill lookup works independently of Base
  const dsSkillRes = await designCtx().call('main', 'get_skill', { id: 'design-system-architect' });
  check('get_skill reads Design Studio dedicated skills when studio="design"',
    dsSkillRes && dsSkillRes.id === 'design-system-architect' && dsSkillRes.body.includes('DESIGN.md'),
    dsSkillRes);

  // 5. Custom designs.save & designs.update persistence for Your Design Systems editor
  const designs = require('../app/designs.cjs');
  const savedDs = await designs.save({
    name: 'Test Atelier',
    style: 'Minimal',
    description: 'Clean test design system',
    colors: ['#0c0c0d', '#f5f5f5'],
    fonts: ['DM Sans'],
    guide: 'Ground #0c0c0d, ink #f5f5f5, 8px spacing, zero outlines, crisp typography.',
    html: '<!doctype html><html><body style="background:#0c0c0d;color:#f5f5f5"><h1>Test</h1></body></html>',
  });
  const updDs = savedDs.ok ? designs.update(savedDs.design.id, {
    name: 'Test Atelier v2',
    style: 'Brutalist',
    description: 'Updated description',
    colors: ['#111111', '#ffffff', '#2563eb'],
    fonts: ['Space Grotesk'],
    guide: 'Ground #111111, ink #ffffff, accent #2563eb, crisp layout.',
  }) : { ok: false };
  check('designs.update modifies custom design metadata cleanly for Your Design Systems',
    savedDs.ok && updDs.ok && updDs.design.name === 'Test Atelier v2' && updDs.design.colors.length === 3,
    { savedDs: savedDs.ok, updDs });

  // 6. Pro Scaffolds (OpenSlide / frontend-slides, OpenMotion, Hallmark Website, Print Document) + Validators
  const slidesScaff = await ds.tools.call('design_scaffold', { template: 'slides', path: 'decks/q4-deck.html', title: 'Q4 Product Thesis' }, { root: ws });
  const animScaff = await ds.tools.call('design_scaffold', { template: 'animation', path: 'motion/hero-seq.html', title: 'Launch Beat', aspect: '9:16', duration: 6 }, { root: ws });
  const webScaff = await ds.tools.call('design_scaffold', { template: 'website', path: 'web/home.html', title: 'Monolith AI' }, { root: ws });
  const docScaff = await ds.tools.call('design_scaffold', { template: 'document', path: 'docs/brief.html', title: 'Architecture Brief' }, { root: ws });

  const valSlides = await ds.tools.call('design_validate', { path: 'decks/q4-deck.html', kind: 'slides' }, { root: ws });
  const valAnim = await ds.tools.call('design_validate', { path: 'motion/hero-seq.html', kind: 'animation' }, { root: ws });
  const valDoc = await ds.tools.call('design_validate', { path: 'docs/brief.html', kind: 'document' }, { root: ws });

  check('design_scaffold and design_validate support OpenSlide 1920x1080, OpenMotion seekable runtime, Website, and Print Document',
    slidesScaff.ok && animScaff.ok && webScaff.ok && docScaff.ok
      && valSlides.ok && valSlides.kind === 'slides'
      && valAnim.ok && valAnim.kind === 'animation'
      && valDoc.ok && valDoc.kind === 'document',
    { slidesScaff, animScaff, valSlides, valAnim, valDoc });

  // 7. Auto-folder ensure creates folder ONLY when none is set, and preserves user-chosen folder
  const projects = require('../app/projects.cjs');
  const autoDir = path.join(tmp, 'auto-projects');
  fs.mkdirSync(autoDir, { recursive: true });
  projects.configure({
    file: () => path.join(tmp, 'projects.json'),
    legacy: () => null,
    base: () => autoDir,
    notify: () => {},
  });
  const e1 = projects.ensure('Obsidian Lab');
  const e2 = projects.ensure('Should Keep Obsidian');
  const userDir = path.join(tmp, 'my-own-folder');
  fs.mkdirSync(userDir, { recursive: true });
  projects.add(userDir, 'Custom Chosen');
  const e3 = projects.ensure('Should Preserve Chosen');

  check('projects.ensure auto-creates folder when none set and preserves already-chosen user folder',
    e1.ok && e1.created === true && fs.existsSync(e1.project.path)
      && e2.ok && e2.created === false && e2.project.id === e1.project.id
      && e3.ok && e3.created === false && e3.project.path === userDir,
    { e1, e2, e3 });

  // 8. Design format selection (slides / animation / website / document) routes pro skills & prompt directive
  await runTurn([{ role: 'user', content: 'make a pitch deck' }], 's-slides', { studio: 'design', designFormat: 'slides' });
  const slidesReq = mock.log[mock.log.length - 1];
  const slideSkill = await designCtx().call('main', 'get_skill', { id: 'slides-pro' });
  const motionSkill = await designCtx().call('main', 'get_skill', { id: 'motion-pro' });
  check('designFormat routes pro anti-slop directives & OpenSlide/Remotion motion skills cleanly',
    slidesReq.sys.includes('Selected Output Mode: SLIDES')
      && slideSkill && slideSkill.body.includes('1920')
      && motionSkill && motionSkill.body.includes('Remotion') && motionSkill.body.includes('interpolate()'),
    { hasSlideDirective: slidesReq.sys.includes('SLIDES'), slideSkill: Boolean(slideSkill), motionSkill: Boolean(motionSkill) });

  // 9. OpenDesign Anti-AI-Slop rules (skills + mechanical validator checks) & Built-in Dose theme
  const antiSlopSkill = await designCtx().call('main', 'get_skill', { id: 'anti-ai-slop' });
  const craftGatesSkill = await designCtx().call('main', 'get_skill', { id: 'design-craft-gates' });
  const slopRes = ds.validate.validateHtmlArtifact(`<!doctype html><html><head><style>
    .hero { background: linear-gradient(135deg, #6366f1, #06b6d4); }
    .kpi { border-radius: 12px; border-left: 4px solid #6366f1; transition: all 0.2s; }
  </style></head><body><h1>🚀 Ship 10x faster with Acme Corp</h1></body></html>`);

  const allDesigns = designs.list();
  const doseEntry = (allDesigns.systems || []).find((d) => d.id === 'dose');
  const doseDoc = designs.get('dose');

  check('OpenDesign anti-ai-slop rules flag cardinal sins in validator and register craft skills',
    antiSlopSkill && antiSlopSkill.body.includes('#6366f1')
      && craftGatesSkill && craftGatesSkill.body.includes('4.5:1')
      && slopRes.slopFlags.includes('ai-default-indigo')
      && slopRes.slopFlags.includes('trust-gradient')
      && slopRes.slopFlags.includes('emoji-icon')
      && slopRes.slopFlags.includes('left-border-card')
      && slopRes.slopFlags.includes('filler-copy')
      && slopRes.slopFlags.includes('transition-all'),
    { slopFlags: slopRes.slopFlags, antiSlop: Boolean(antiSlopSkill), craft: Boolean(craftGatesSkill) });

  check('Dose design system is registered in base library with markdown guide and cover art',
    Boolean(doseEntry)
      && doseEntry.name === 'Dose'
      && doseEntry.colors.includes('#0c7c59')
      && doseEntry.fonts.includes('Schibsted Grotesk')
      && Boolean(doseDoc && doseDoc.ok && doseDoc.text && doseDoc.text.includes('warm cream paper'))
      && fs.existsSync(path.join(__dirname, '..', 'app', 'renderer', 'designs', 'systems', 'dose.jpg'))
      && fs.existsSync(path.join(__dirname, '..', 'app', 'renderer', 'designs', 'thumbs', 'dose.jpg')),
    { doseEntry, doseDocOk: Boolean(doseDoc && doseDoc.ok) });

  // 10. Scrollable slides, choreographed motion design engine + film-in-code skill, and native PDF generation + preview scan
  const slideHtml = fs.readFileSync(path.join(ws, 'decks', 'q4-deck.html'), 'utf8');
  const animHtml = fs.readFileSync(path.join(ws, 'motion', 'hero-seq.html'), 'utf8');
  const filmSkill = await designCtx().call('main', 'get_skill', { id: 'film-in-code' });
  const exportedPdf = await ds.tools.call('design_export_pdf', { path: 'docs/brief.pdf', htmlPath: 'docs/brief.html' }, { root: ws });
  const scannedAfterPdf = ds.tools.scanWorkspacePreviews(ws);

  check('slides support vertical scroll, animations include motion choreography, and design_export_pdf writes real PDFs natively',
    slideHtml.includes('deck-scroll')
      && slideHtml.includes('overflow-y: auto')
      && animHtml.includes('springOut')
      && animHtml.includes('strokeDashoffset')
      && Boolean(filmSkill && filmSkill.id === 'film-in-code')
      && exportedPdf.ok && exportedPdf.isPdf && exportedPdf.bytes > 500
      && fs.existsSync(path.join(ws, 'docs', 'brief.pdf'))
      && scannedAfterPdf.pdfFiles.some((f) => f.path === 'docs/brief.pdf'),
    { exportedPdf, pdfFiles: scannedAfterPdf.pdfFiles, hasFilmSkill: Boolean(filmSkill) });

  // 11. Kinetic Poster UI skill + dynamic interactive kit.html & website poster scaffold
  const posterSkill = await designCtx().call('main', 'get_skill', { id: 'kinetic-poster-ui' });
  const kitHtml = fs.readFileSync(path.join(ws, 'design', 'nordic-slate', 'kit.html'), 'utf8');
  const webHtml = fs.readFileSync(path.join(ws, 'web', 'home.html'), 'utf8');
  const kitVal = ds.validate.validateHtmlArtifact(kitHtml);
  const webVal = ds.validate.validateHtmlArtifact(webHtml);
  // the 0.0.41-a scaffolds are plain starter bands (no poster stage or waves); the poster craft lives in the skill
  check('kinetic-poster-ui skill loaded and kit.html + website scaffolds include live sliders, specimen panels, a hero band, and zero slop flags',
    Boolean(posterSkill && posterSkill.id === 'kinetic-poster-ui')
      && kitHtml.includes('kitSpecimen') && kitHtml.includes('slWeight') && kitHtml.includes('slTrack')
      && webHtml.includes('data-od-id="site-hero"') && webHtml.includes('siteHeadline') && webHtml.includes('site-primary-cta')
      && kitVal.ok && kitVal.slopFlags.length === 0
      && webVal.ok && webVal.slopFlags.length === 0,
    { posterSkill: Boolean(posterSkill), kitVal, webVal });

  // 12. Component preview workspace token injection (fixes 3-tier tokens & strips #f2f2f2 stub)
  const tokDir = path.join(ws, 'design', 'green-black-check');
  fs.mkdirSync(tokDir, { recursive: true });
  fs.writeFileSync(path.join(tokDir, 'variables.css'), ':root{--bg:#09090b;--accent:#22c55e;--button-primary-bg:#22c55e;--button-primary-fg:#09090b}\n', 'utf8');
  const readTok = ds.components.readWorkspaceTokensCss(ws);
  const fullCompHtml = `<!doctype html><html><head><style>\n:root { --bg:#0d0d0f; --surface:#15161a; --fg:#f2f2f2; --muted:#9a9ca4; --border:rgba(255,255,255,.12); --accent:#f2f2f2; }\n.btn{background:var(--button-primary-bg);color:var(--button-primary-fg)}\n</style></head><body><button class="btn">Create</button></body></html>`;
  const wrappedFull = ds.components.wrapComponentPreview({ id: 'btn-check', name: 'Btn Check', html: fullCompHtml, css: '' }, ws);
  const wrappedFrag = ds.components.wrapComponentPreview({ id: 'frag-check', name: 'Frag Check', html: '<button class="btn">Go</button>', css: '.btn{background:var(--button-primary-bg)}' }, ws);
  check('component preview injects workspace variables.css tokens and removes generic #f2f2f2 stub',
    readTok.includes('--accent:#22c55e')
      && wrappedFull.includes('data-zenith-tokens="1"')
      && wrappedFull.includes('--button-primary-bg:#22c55e')
      && !wrappedFull.includes('--accent:#f2f2f2')
      && wrappedFrag.includes('data-zenith-tokens="1"')
      && wrappedFrag.includes('--accent:#22c55e'),
    { readTokLen: readTok.length, hasStub: wrappedFull.includes('--accent:#f2f2f2') });

  // 13. Strict workspace component isolation & designs workspacePath link
  const wsB = path.join(tmp, 'ws-second');
  fs.mkdirSync(wsB, { recursive: true });
  const compA = await ds.tools.call('design_component', {
    action: 'save',
    name: 'Alpha Primary Button',
    category: 'buttons',
    html: '<button data-od-id="a-btn">Alpha</button>',
  }, { root: ws });
  const compB = await ds.tools.call('design_component', {
    action: 'save',
    name: 'Beta Neon Pill',
    category: 'buttons',
    html: '<button data-od-id="b-btn">Beta</button>',
  }, { root: wsB });
  const listA = ds.components.list(ws).components.map((c) => c.name);
  const listB = ds.components.list(wsB).components.map((c) => c.name);
  const listNone = ds.components.list(null).components;
  const savedWithWs = await designs.save({
    name: 'Beta Neon System',
    style: 'Editorial',
    description: 'Scoped custom design system',
    colors: ['#0a0a0a', '#22c55e'],
    fonts: ['Inter'],
    guide: 'Background #0a0a0a, ink #ffffff, signal #22c55e, 8px spacing grid.',
    html: '<!doctype html><html><body style="background:#0a0a0a;color:#fff"><h1>Beta</h1></body></html>',
    workspacePath: wsB,
  });
  check('components are strictly isolated per design system workspace and designs.save stores workspacePath',
    compA.ok && compB.ok
      && listA.includes('Alpha Primary Button') && !listA.includes('Beta Neon Pill')
      && listB.includes('Beta Neon Pill') && !listB.includes('Alpha Primary Button')
      && listNone.length === 0
      && Boolean(savedWithWs.ok && savedWithWs.design && savedWithWs.design.workspacePath === wsB),
    { listA, listB, listNoneLen: listNone.length, savedWs: savedWithWs.design && savedWithWs.design.workspacePath });

  // 14. Finished design system archives full bundle in app storage & survives deleting the project folder
  const wsArchive = path.join(tmp, 'ws-archive-temp');
  await ds.tools.call('design_brand_extract', {
    name: 'Cobalt Obsidian',
    accent: '#22c55e',
    scheme: 'dark',
    fonts: ['Space Grotesk', 'Inter'],
  }, { root: wsArchive });
  await ds.tools.call('design_component', {
    action: 'save',
    name: 'Cobalt Action Btn',
    category: 'buttons',
    html: '<button data-od-id="c-btn">Cobalt</button>',
  }, { root: wsArchive });
  const synced = await designs.syncFromWorkspace(wsArchive);
  const syncedId = synced && (synced.id || (synced.design && synced.design.id));
  // Delete the temporary project folder completely from disk!
  fs.rmSync(wsArchive, { recursive: true, force: true });
  const survivedBundle = syncedId ? designs.bundlePathOf(syncedId) : '';
  const survivedKitExists = Boolean(survivedBundle && fs.existsSync(path.join(survivedBundle, 'design', 'cobalt-obsidian', 'kit.html')));
  const survivedCompExists = Boolean(survivedBundle && fs.existsSync(path.join(survivedBundle, 'components', 'cobalt-action-btn.html')));
  const survivedList = ds.components.list(survivedBundle).components.map((c) => c.name);
  const wsRestore = path.join(tmp, 'ws-restored-target');
  fs.mkdirSync(wsRestore, { recursive: true });
  const restoredUse = designs.use('Cobalt Obsidian', wsRestore);
  const rmBundle = syncedId ? designs.remove(syncedId) : { ok: false };
  check('finished design system saves full bundle in app storage, survives project deletion, opens components cleanly, and deletes only via designs.remove',
    Boolean(synced && synced.ok && syncedId && survivedBundle && !fs.existsSync(wsArchive))
      && survivedKitExists
      && survivedCompExists
      && survivedList.includes('Cobalt Action Btn')
      && Boolean(restoredUse && restoredUse.ok && fs.existsSync(path.join(wsRestore, 'design', syncedId, 'kit.html')))
      && Boolean(rmBundle && rmBundle.ok && !designs.bundlePathOf(syncedId)),
    { syncedId, survivedBundle, survivedKitExists, survivedCompExists, survivedList, restoredUse, rmBundle });

  harness.setStudio('base');
  console.log(`\nDesign Studio: ${passed} passed, ${failed} failed`);
  app.exit(failed > 0 ? 1 : 0);
});
