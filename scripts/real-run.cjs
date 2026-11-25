'use strict';

// Run one request through the real lead on YOUR keys and YOUR folder, and print what it did: the goal it set, the plan check, the team or the portions,
// the tools the lead used, and the files that appeared. It is how to check, on your own computer and your own data, that the AI stays on what you asked.
//
//   npm run real-run -- --workspace "D:\data\my-dataset" --prompt "tag every picture in here, give each agent a portion" [--model opencode-go/deepseek-v4.1-flash] [--seconds 600] [--stub-vision]
//
// It reads your keys from the app's own folder (%APPDATA%\Zenith: Local State, providers.json, clis.json, subagents.json, instructions.md) and copies them to a
// scratch folder that is deleted at the end; nothing of your settings or chats is changed. The agents DO work in --workspace: files they write appear there.
// --stub-vision: pictures are not described by a real vision model (no subscription turn per picture). Only for checking what the lead and the team DO (goal, plan,
//   portions): an agent has nothing to go on then and, as it should, skips every picture with its reason instead of making a caption up.
// --model: a key such as claude-code/haiku, codex/gpt-6.2-sol, agy/gemini-4-neon or opencode-go/deepseek-v4.1-flash (default: the first model of your roster);
//          the lead and every agent it starts run on that one model, so nothing else is used.

const { app } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const arg = (name, dflt) => { const i = process.argv.indexOf('--' + name); return i >= 0 ? (process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : true) : dflt; };
const WORKSPACE = arg('workspace'), PROMPT = arg('prompt'), SECONDS = Number(arg('seconds', 600)), MODEL = arg('model'), STUB = Boolean(arg('stub-vision', false));
if (!WORKSPACE || !PROMPT || WORKSPACE === true || PROMPT === true) {
  console.log('usage: npm run real-run -- --workspace <folder> --prompt "<what you would ask>" [--model <key>] [--seconds 600] [--stub-vision]');
  process.exit(2);
}
const ws = path.resolve(String(WORKSPACE));
if (!fs.existsSync(ws) || !fs.statSync(ws).isDirectory()) { console.log('The workspace folder does not exist: ' + ws); process.exit(2); }

const REAL = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Zenith');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-run-'));
const ud = path.join(tmp, 'userData'); fs.mkdirSync(ud, { recursive: true });
for (const f of ['Local State', 'providers.json', 'clis.json', 'subagents.json', 'instructions.md']) { try { fs.copyFileSync(path.join(REAL, f), path.join(ud, f)); } catch (e) { /* not there: fine */ } }
app.setPath('userData', ud);
process.env.ZENITH_PROJECTS_DIR = path.join(tmp, 'projects');
app.on('window-all-closed', () => {});

const listing = (dir) => { const out = new Set(); (function walk(d) { let es = []; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; } for (const e of es) { const p = path.join(d, e.name); if (e.isDirectory()) { if (!/^(node_modules|\.git)$/.test(e.name)) walk(p); } else out.add(path.relative(dir, p).split(path.sep).join('/')); } })(dir); return out; };

app.whenReady().then(async () => {
  const APP = path.join(__dirname, '..', 'app') + path.sep;
  const catalog = require(APP + 'catalog.cjs'), chat = require(APP + 'chat.cjs'), swarm = require(APP + 'swarm.cjs'), vision = require(APP + 'vision.cjs');
  chat.configure({ root: () => ws });
  const roster = await catalog.roster();
  const m = MODEL && MODEL !== true ? (roster.find((x) => x.key === MODEL) || (await catalog.models()).find((x) => x.key === MODEL)) : roster[0];
  if (!m) { console.log('No such model' + (MODEL ? ' (' + MODEL + ')' : ' in your roster') + '. Connected: ' + (await catalog.models()).map((x) => x.key).join(', ')); app.exit(2); return; }
  catalog.roster = async () => [m];
  if (STUB) vision.describeEach = async (imgs) => imgs.map((i) => ({ name: i.name, text: 'A picture (' + i.name + '); this run does not describe pictures.' }));
  const before = listing(ws);
  console.log('Lead and agents: ' + m.key + '\nWorkspace: ' + ws + ' (' + before.size + ' files)\nRequest: ' + PROMPT + '\n');
  const t0 = Date.now();
  let ended = false, text = '';
  const sink = { isDestroyed: () => false, send: (_c, ev) => {
    if (ev.type === 'step') console.log('[' + Math.round((Date.now() - t0) / 1000) + 's] ' + String(ev.text).slice(0, 150));
    if (ev.type === 'delta') text += ev.text;
    if (ev.type === 'done' || ev.type === 'error') ended = true;
  } };
  chat.send(sink, { model: { group: m.group, provider: m.provider, id: m.id, name: m.name }, messages: [{ role: 'user', content: String(PROMPT) }], session: 'real-run', access: 'turbo', effort: 'medium' });
  while (Date.now() - t0 < SECONDS * 1000 && !ended) await new Promise((r) => setTimeout(r, 1000));
  const secs = Math.round((Date.now() - t0) / 1000);
  // what the lead did, from the run log of this run
  let rows = [];
  try { rows = fs.readFileSync(path.join(ud, 'logs', 'swarm.log'), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean); } catch (e) { rows = []; }
  console.log('\n=== ' + (ended ? 'finished' : 'stopped after ' + secs + ' s, still running') + ' (' + secs + ' s) ===');
  for (const r of rows.filter((x) => x.type === 'goal.set')) console.log('goal (' + (r.by || 'goal_set') + '): ' + r.goal + (r.success && r.success.length ? '\n   checks: ' + r.success.join(' ; ') : ''));
  for (const r of rows.filter((x) => x.type === 'plan.check')) console.log('plan check (' + r.ms + ' ms): ' + (r.extra.length ? 'asked about ' + r.extra.map((x) => x.name + ' (' + x.why + ')').join(', ') : 'fine') + '  of ' + r.managers.join(', '));
  for (const r of rows.filter((x) => x.type === 'goal.drift')) console.log('asked about: ' + JSON.stringify(r.managers || { replaced: r.replaced, by: r.by }));
  for (const r of rows.filter((x) => x.type === 'team.start')) console.log('team: ' + r.managers.map((x) => x.name + (x.preset ? ' [' + x.preset + ']' : '')).join(', '));
  for (const r of rows.filter((x) => x.type === 'portions.start')) console.log('portions: ' + r.items + ' items in ' + r.portions + ' portions of at most ' + r.per + ', ' + r.parallel + ' at once');
  for (const r of rows.filter((x) => x.type === 'portions.end')) console.log('portions end: ' + r.done + ' of ' + r.total + ' have their output, ' + r.workers + ' workers in ' + r.rounds + ' round(s)' + (r.report ? '\n   ' + r.report : ''));
  const used = {}; rows.filter((x) => x.type === 'tool' && x.by === 'main').forEach((x) => { used[x.name] = (used[x.name] || 0) + 1; });
  console.log('lead tools: ' + JSON.stringify(used) + '   agents started: ' + rows.filter((x) => x.type === 'agent.start').length + '   failed: ' + rows.filter((x) => x.type === 'agent.failed').length);
  // What the run cost and where it waited: requests, tokens, the share the provider's cache served, and the time requests stood in the queue for a slot.
  try {
    const u = swarm.usage(), st = swarm.scheduler(), q = u.queue || {};
    const calls = rows.filter((x) => x.type === 'tool').length, ends = rows.filter((x) => /^agent\.(done|failed|stopped|blocked)$/.test(x.type));
    console.log('requests: ' + u.requests + '   tokens read ' + u.in + ' (' + (u.cachedPct == null ? 'cache unknown' : u.cachedPct + '% from the provider cache') + '), written ' + u.out + '   tool calls: ' + calls);
    console.log('queue: ' + (q.requests || 0) + ' requests, ' + (q.slow || 0) + ' waited over 1 s, longest ' + ((q.max || 0) / 1000).toFixed(1) + ' s, ' + Math.round((q.ms || 0) / 1000) + ' s of waiting in all   peak at once: ' + st.peak + '   caps: ' + (st.providers || []).map((p) => p.provider + ' ' + p.cap + '/' + p.base).join(', '));
    if (ends.length) console.log('agents: ' + ends.map((x) => (x.name || x.id) + ' ' + (x.secs || 0) + 's/' + (x.calls || 0) + ' calls').join(' · '));
    const waits = rows.filter((x) => x.type === 'queue.wait');
    if (waits.length) console.log('requests held over 2 s: ' + waits.length + ' (' + waits.slice(0, 8).map((x) => x.by + ' ' + Math.round(x.ms / 1000) + 's').join(', ') + ')');
  } catch (e) { /* the figures are a bonus */ }
  const after = listing(ws), added = [...after].filter((f) => !before.has(f));
  const byEnding = {}; added.forEach((f) => { const k = (path.extname(f) || '(no ending)').toLowerCase(); byEnding[k] = (byEnding[k] || 0) + 1; });
  console.log('new files: ' + added.length + ' ' + JSON.stringify(byEnding) + (added.length <= 12 ? '\n   ' + added.join('\n   ') : ''));
  if (text.trim()) console.log('\nThe lead said:\n' + text.trim().slice(0, 1500));
  try { fs.copyFileSync(path.join(ud, 'logs', 'swarm.log'), path.join(os.tmpdir(), 'zenith-real-run.log')); console.log('\nFull run log: ' + path.join(os.tmpdir(), 'zenith-real-run.log')); } catch (e) { /* none */ }
  try { chat.cancelAll(); } catch (e) { /* nothing to stop */ }
  swarm.reset();
  setTimeout(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* the scratch folder is the system's to clean */ } app.exit(0); }, 3000);
});
