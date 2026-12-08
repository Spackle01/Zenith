'use strict';
require('./tmpclean.cjs');                       // removes the temp folders this test makes when it ends

// End-to-end tests of the harness, run under Electron:  npm test
// The real chat pipeline, engine, swarm and tools run against a scripted model (mock-provider.cjs) in a
// temporary workspace and a temporary userData folder, so nothing here touches the user's data, a model
// or the network.

const { app } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-test-'));
app.setPath('userData', path.join(tmp, 'userData'));
process.env.ZENITH_IDLE_MS = '2500';
process.env.ZENITH_RETRIES = '100,200,300';
process.env.ZENITH_CLI_IDLE_MS = '1500';
process.env.ZENITH_PLAN_CHECK = '0';        // no model judges the plans of the scripted leads; section A10 turns it on
process.env.ZENITH_GOAL_GATE = '0';         // the scripted leads of most sections write without setting a goal first; section A9 turns the gate on
process.env.ZENITH_VISION_IDLE_MS = '400';  // how long the hidden window that draws svg/gif/webp pictures stays after its last use
process.env.ZENITH_HAND_MS = '100';         // how long the swarm lets a hand-made change to a thread or the plan settle before it tells the team
app.on('window-all-closed', () => {});

let passed = 0, failed = 0;
const check = (name, ok, detail) => {
  if (ok) { passed++; console.log('  ok    ' + name); }
  else { failed++; console.log('  FAIL  ' + name + (detail ? '\n        ' + String(detail).replace(/\s+/g, ' ').slice(0, 800) : '')); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const c = (name, args) => ({ name, args });
const json = (s) => { try { return JSON.parse(s); } catch (e) { return null; } };

app.whenReady().then(async () => {
  const { start, heard, first } = require('./mock-provider.cjs');
  const mock = await start();
  const providers = require('../app/providers.cjs');
  const catalog = require('../app/catalog.cjs');
  providers.chatTarget = () => ({ url: mock.url, key: 'test' });
  const model = (provider, id, level) => ({ key: provider + '/' + id, group: 'api', provider, providerName: provider, id, name: id, level, note: 'mock', billing: 'test', efforts: null });
  const roster = [model('mockA', 'good-h', 'high'), model('mockB', 'good-h2', 'high'), model('mockA', 'good-1', 'medium'), model('mockB', 'good-2', 'medium'), model('mockB', 'bad-1', 'low'), model('mockA', 'good-3', 'low')];
  catalog.roster = async () => roster;
  catalog.effortsOf = async () => null;
  const chat = require('../app/chat.cjs');
  const swarm = require('../app/swarm.cjs');
  const engine = require('../app/engine.cjs');
  const harness = require('../app/harness/index.cjs');
  const library = require('../app/harness/library.cjs');
  const ws = path.join(tmp, 'ws');
  fs.mkdirSync(ws, { recursive: true });
  chat.configure({ root: () => ws });
  const LEAD = { group: 'api', provider: 'mockA', id: 'lead-1', name: 'Lead' };
  const file = (rel) => { try { return fs.readFileSync(path.join(ws, rel), 'utf8'); } catch (e) { return null; } };
  const toolTexts = (who) => [...new Set(mock.log.filter((e) => e.who === who).flatMap((e) => e.messages.filter((m) => m.role === 'tool').map((m) => m.content)))];
  const sysOf = (who) => { const e = mock.log.find((x) => x.who === who); return e ? e.sys : ''; };
  const firstAt = (who) => { const e = mock.log.find((x) => x.who === who); return e ? e.t : 0; };
  const idOf = (name) => { const a = swarm.list().find((x) => x.name === name); return a ? a.id : ''; };
  const statuses = () => JSON.stringify(swarm.list().map((a) => [a.id, a.name, a.status]));

  // One user turn through the real chat pipeline; resolves with its events when it is over.
  const turn = (messages, session, extra) => new Promise((resolve) => {
    const events = [];
    const contents = { isDestroyed: () => false, send: (_ch, ev) => { events.push(ev); if (ev.type === 'done' || ev.type === 'error') resolve(events); } };
    chat.send(contents, { model: LEAD, messages, session, access: 'turbo', effort: 'medium', ...(extra || {}) });
  });
  const errorOf = (events) => { const e = events.find((x) => x.type === 'error'); return e ? e.text : ''; };
  const waitLoop = (r, done) => { const w = json(r.last); return w && w.all_finished === true ? { text: done } : { calls: [c('subagent_wait', { timeout: 30 })] }; };

  /* ---------- 0. the library ---------- */
  console.log('\n0. presets and skills');
  const presets = library.presets(), skills = library.skills();
  check('the presets load (' + presets.map((p) => p.id).join(', ') + ')', presets.length === 12 && !library.preset('research-god') && ['idea', 'research', 'design', 'writing', 'motion-designer', 'build3d', 'logic', 'backend', 'composition', 'efficiency', 'tidy', 'kritik'].every((id) => library.preset(id)));
  const raw = (f) => fs.readFileSync(path.join(__dirname, '..', 'app', 'harness', 'presets', f), 'utf8');
  const missing = fs.readdirSync(path.join(__dirname, '..', 'app', 'harness', 'presets')).flatMap((f) => (/^skills:\s*(.*)$/m.exec(raw(f)) || ['', ''])[1].split(',').map((x) => x.trim()).filter((x) => x && !library.skill(x)).map((x) => f + ':' + x));
  const missingW = fs.readdirSync(path.join(__dirname, '..', 'app', 'harness', 'presets')).flatMap((f) => (/^worker_skills:\s*(.*)$/m.exec(raw(f)) || ['', ''])[1].split(',').map((x) => x.trim()).filter((x) => x && !library.skill(x)).map((x) => f + ':worker:' + x));
  check('every skill and worker_skill a preset names exists (' + skills.length + ' skills)', skills.length >= 60 && !missing.length && !missingW.length, [...missing, ...missingW].join(', '));
  check('each preset says when to use it and what it does, with >= 3 curated skills', presets.every((p) => p.use.length > 40 && p.body.length > 200 && p.skills.length >= 3), presets.filter((p) => !(p.use.length > 40 && p.body.length > 200 && p.skills.length >= 3)).map((p) => p.id + ':' + p.skills.length).join(','));
  const extDir = path.join(tmp, 'userData', 'extensions', 'skills');
  fs.mkdirSync(extDir, { recursive: true });
  fs.writeFileSync(path.join(extDir, 'house-style.md'), '---\nid: house-style\ntitle: House style\nuse: The colours of this house.\n---\nAlways use teal.\n');
  library.reload();
  check('a skill file of the user is picked up and marked as an extension', (library.skill('house-style') || {}).source === 'extension' && /house-style \[extension\]/.test(library.skillList()));

  /* ---------- A. kick-off, material first: idea + research + design -> composition -> kritik ---------- */
  console.log('\nA. kick-off: material first, then composition, then kritik');
  const REQUEST = 'make me a 10 slide presentation of seahorses';
  const PLAN = 'A ten-slide deck about seahorses, index.html opened from disk. content/ research, src/theme.css design, index.html and src/ composition.';
  mock.brain = (r) => {
    if (r.who === 'lead') {
      if (r.step === 0) return { calls: [c('team_start', { plan: PLAN, managers: [
        { preset: 'idea', name: 'Idea', task: 'Find the concept.', done_when: ['the concept is on the board'] },
        { preset: 'research', name: 'Facts', task: 'Collect the facts.', done_when: ['content/research.md exists'], files: ['content/'], model: 'mockB/bad-1' },
        { preset: 'design', name: 'Look', task: 'Design the deck.', done_when: ['src/theme.css exists'], files: ['src/theme.css'] },
        { preset: 'composition', name: 'Deck', task: 'Build the deck.', done_when: ['index.html opens'], files: ['index.html', 'src/'], needs: ['Idea', 'research', 'look'], skills: ['motion'] },
        { preset: 'kritik', name: 'Check', task: 'Test the deck.', done_when: ['a verdict is given'] },
      ] })] };
      return waitLoop(r, 'The deck is ready.');
    }
    switch (r.name) {
      case 'Idea': return r.step === 0 ? { delay: 150, calls: [c('board_post', { topic: 'concept', text: 'CONCEPT: a dive log in ten entries.' })] } : { text: 'Concept posted: a dive log.' };
      case 'Facts':
        if (r.model === 'bad-1') return { status: 402, message: 'Insufficient Balance' };
        return r.step === 0 ? { delay: 500, calls: [c('write', { path: 'content/research.md', content: '1. Males carry the young.\n' })] } : { text: 'Facts are in content/research.md. FACT-A: males carry the young.' };
      case 'Look': return r.step === 0 ? { delay: 800, calls: [c('write', { path: 'src/theme.css', content: ':root { --ink: #123; }\n' })] } : { text: 'Theme is in src/theme.css. TOKEN-A: --ink.' };
      case 'Deck':
        if (r.step === 0) return { calls: [
          c('write', { path: 'index.html', content: '<!doctype html><title>Deck</title>\n' }),
          c('subagent_spawn', { name: 'Slides A', task: 'Build slides 1 to 5.', done_when: ['src/slides-a.js exists'], files: ['src/slides-a.js'], skills: ['slide-decks', 'motion'] }),
          c('subagent_spawn', { name: 'Slides B', task: 'Build slides 6 to 10.', done_when: ['src/slides-b.js exists'], files: ['src/slides-b.js'] }),
        ] };
        if (/slide 3 overflows/.test(r.last)) return { calls: [c('write', { path: 'src/fix.js', content: '// fixed\n' })] };
        if (/^Created src\/fix\.js/.test(r.last)) return { text: 'Fixed slide 3.' };
        return waitLoop(r, 'Deck done: index.html with ten slides.');
      case 'Slides A': return r.step === 0 ? { delay: 300, calls: [c('write', { path: 'src/slides-a.js', content: '// 1-5\n' })] } : { text: 'Slides 1 to 5 are in src/slides-a.js.' };
      case 'Slides B': return r.step === 0 ? { delay: 500, calls: [c('write', { path: 'src/slides-b.js', content: '// 6-10\n' })] } : { text: 'Slides 6 to 10 are in src/slides-b.js.' };
      case 'Check':
        if (/has finished what you sent back/.test(r.last)) return { text: 'Verdict: fit to hand over. Slide 3 fixed and checked again.' };
        if (r.step === 0) return { calls: [c('team_message', { to: 'Deck', text: 'Rank 2: slide 3 overflows its stage by 40 px.' })] };
        return { text: 'Sent one defect back; waiting for the fix.' };
      default: return { text: 'unexpected agent ' + r.who + ' ' + r.name };
    }
  };
  let t0 = Date.now();
  const evA = await turn([{ role: 'user', content: REQUEST }], 'session-a');
  const tookA = Date.now() - t0;
  const [idea, facts, look, deck, chk] = ['Idea', 'Facts', 'Look', 'Deck', 'Check'].map(idOf);
  const leadReqs = mock.log.filter((e) => e.who === 'lead');
  const kick = json(toolTexts('lead')[0]);
  check('the turn ends without an error', !errorOf(evA), errorOf(evA));
  check('one call starts the team: three at work at once, two queued behind what they need', kick && kick.managers.length === 5 && kick.managers.slice(0, 3).every((m) => m.status === 'working') && /starts when/.test(kick.managers[3].status) && /starts when/.test(kick.managers[4].status), JSON.stringify(kick));
  check('the tools that address agents come with the team: not before the first agent, from the round after team_start',
    !['subagent_wait', 'subagent_status', 'subagent_stop', 'blueprint_write'].some((n) => leadReqs[0].tools.includes(n)) && leadReqs[0].tools.includes('team_start') && leadReqs[0].tools.includes('board_post')
      && ['subagent_wait', 'subagent_status', 'subagent_stop', 'blueprint_write'].every((n) => leadReqs[1].tools.includes(n)), JSON.stringify([leadReqs[0].tools, leadReqs[1] && leadReqs[1].tools]));
  check('the lead builds nothing itself: kick-off, then only waiting',leadReqs.length >= 3 && leadReqs.every((e) => (e.reply.calls || []).every((x) => x.name === 'team_start' || x.name === 'subagent_wait')), JSON.stringify(leadReqs.map((e) => (e.reply.calls || []).map((x) => x.name))));
  check('idea, research and design started together', Math.max(firstAt(idea), firstAt(facts), firstAt(look)) - Math.min(firstAt(idea), firstAt(facts), firstAt(look)) < 250, [firstAt(idea), firstAt(facts), firstAt(look)].join(','));
  const deckBrief = first(mock.log, deck);
  check('composition starts by itself when all three are ready, with their results as hand-over', /# Hand-over from those you waited for/.test(deckBrief) && /Concept posted/.test(deckBrief) && /FACT-A/.test(deckBrief) && /TOKEN-A/.test(deckBrief), deckBrief.slice(0, 900));
  check('its brief carries the plan, the board and the request', deckBrief.includes(PLAN) && /CONCEPT: a dive log/.test(deckBrief) && deckBrief.includes(REQUEST), deckBrief.slice(-600));
  const deckReqs = mock.log.filter((e) => e.who === deck && e.attempt === 1);
  // tools come first in what a provider caches: a list that grows when the first worker starts would send the manager's brief again uncached
  check('a manager has the tools for its workers from the start, and its tool list stays the same when its first worker starts',
    deckReqs.length >= 2 && ['subagent_spawn', 'subagent_wait', 'subagent_status', 'subagent_stop', 'subagent_message', 'subagent_result'].every((n) => deckReqs[0].tools.includes(n))
      && deckReqs[1].tools.join() === deckReqs[0].tools.join(), JSON.stringify(deckReqs.slice(0, 2).map((e) => e.tools)));
  const deckSys = sysOf(deck);
  check('a manager works by its preset and skills, plus the one the lead added', /the Composition Manager/.test(deckSys) && /You answer for the whole fitting together/.test(deckSys) && /## Skill: Structure and contract/.test(deckSys) && /## Skill: Slide decks/.test(deckSys) && /## Skill: Motion/.test(deckSys), deckSys.slice(0, 500));
  check('and is told which skills it can pass on', /Skills you can pass:/.test(deckSys) && /- visual-qa:/.test(deckSys) && /your standard set: clean-code/.test(deckSys), deckSys.slice(deckSys.indexOf('# Your workers'), deckSys.indexOf('# Your workers') + 500));
  const wa = sysOf(deck + '.w1'), wb = sysOf(deck + '.w2');
  check('a worker gets the skills its manager passed on', /You are a worker on a team/.test(wa) && /## Skill: Slide decks/.test(wa) && /## Skill: Motion/.test(wa) && !/## Skill: Structure and contract/.test(wa), wa.slice(0, 400));
  check('without a choice a worker gets the manager\'s standard set', /## Skill: Clean code/.test(wb) && !/## Skill: Slide decks/.test(wb), wb.slice(0, 400));
  check('a worker\'s brief carries the plan and the board too', first(mock.log, deck + '.w1').includes(PLAN) && /CONCEPT: a dive log/.test(first(mock.log, deck + '.w1')));
  check('a board post reaches those at work by itself', /Board #1 m1 “Idea” \[concept\]/.test(heard(mock.log, look)) && /Board #1/.test(heard(mock.log, 'lead')), heard(mock.log, look).slice(-400));
  const factsSys = sysOf(facts);
  check('research for a build carries the fact-finding skills; the deep method only names how to load it', /## Skill: Web research/.test(factsSys) && /## Skill: Fact sheet/.test(factsSys) && !/## Skill: Deep invention/.test(factsSys) && !/## Skill: Comparative benchmark/.test(factsSys) && /load them with get_skill/.test(factsSys), factsSys.slice(0, 400));
  const factModels = [...new Set(mock.log.filter((e) => e.who === facts).map((e) => e.model))];
  check('a failing model is replaced by Zenith itself', factModels[0] === 'bad-1' && factModels.length === 2, factModels.join(','));
  const chkBrief = first(mock.log, chk);
  check('kritik comes last by itself and starts on the finished result', firstAt(chk) > firstAt(deck) && /Deck done: index\.html with ten slides/.test(chkBrief) && /## Skill: Test and verify/.test(sysOf(chk)), chkBrief.slice(0, 600));
  check('kritik sends a defect back: the finished owner is brought back and fixes it', /Message from m5 “Check” \(Kritik Manager\):\s*Rank 2: slide 3 overflows/.test(heard(mock.log, deck)) && file('src/fix.js') === '// fixed\n', heard(mock.log, deck).slice(-500));
  check('and is told when the fix is in, then gives its verdict', /has finished what you sent back \(done\)/.test(heard(mock.log, chk)) && /Fixed slide 3/.test(heard(mock.log, chk)) && (swarm.list().find((a) => a.id === chk) || {}).report.startsWith('Verdict: fit'), heard(mock.log, chk).slice(-400));
  check('everyone ended done', swarm.list().length === 7 && swarm.list().every((a) => a.status === 'done'), statuses());
  check('the work ran side by side (' + mock.maxInFlight + ' requests at once, ' + tookA + ' ms)', mock.maxInFlight >= 3 && tookA < 6000, tookA);
  check('the final answer reaches the chat', evA.filter((e) => e.type === 'delta').map((e) => e.text).join('').includes('The deck is ready.'));

  /* ---------- A2. the specialists: a film is carried by the motion designer, deep investigation by unified research ---------- */
  console.log('\nA2. specialists: motion-designer and research');
  swarm.reset(); mock.reset();
  mock.brain = (r) => {
    if (r.who === 'lead') {
      if (r.step === 0) return { calls: [c('team_start', { plan: 'A 15 s film and the research behind it.', managers: [
        { preset: 'motion-designer', name: 'Film', task: 'Make the film.', done_when: ['film/final.mp4 exists'] },
        { preset: 'research', name: 'Investigation', task: 'Find out how.', done_when: ['docs/investigation.md exists'] },
      ] })] };
      return waitLoop(r, 'Both are done.');
    }
    return r.step === 0 ? { calls: [c('write', { path: r.name === 'Film' ? 'film/brief.md' : 'docs/investigation.md', content: 'x\n' })] } : { text: r.name + ' is finished.' };
  };
  const evA2 = await turn([{ role: 'user', content: 'make a 15 second showreel and find out how best to score it' }], 'session-a2');
  const [film, inv] = ['Film', 'Investigation'].map(idOf);
  const filmSys = sysOf(film), invSys = sysOf(inv), leadSys = sysOf('lead');
  check('both specialists start from their presets, together, and finish', !errorOf(evA2) && swarm.list().length === 2 && swarm.list().every((a) => a.status === 'done') && Math.abs(firstAt(film) - firstAt(inv)) < 250, errorOf(evA2) + statuses());
  check('the motion designer works by its role and carries the whole film skill', /the Motion Designer Manager/.test(filmSys) && /You direct a film from the brief to the finished MP4/.test(filmSys) && /## Skill: Motion Designer \(all in one\)/.test(filmSys) &&
    /motion director and creative technologist/.test(filmSys) && /<deliverables>[\s\S]*what a human should still check by eye and ear\.\s*<\/deliverables>/.test(filmSys), filmSys.slice(0, 400));
  check('combined research works by both fact-finding and deep-invention skills', /the Research Manager/.test(invSys) && /You own research at both gears/.test(invSys) && /## Skill: Deep invention \(Research God\)/.test(invSys) && /## Skill: Web research/.test(invSys) &&
    /Evidence ledger|evidence ledger/.test(invSys) && /the output gives the user something actionable and reproducible\./.test(invSys), invSys.slice(0, 400));
  check('each is given the time its kind of work takes, including unified research ceiling', /about 30 minutes/.test(first(mock.log, film)) && /about 10 minutes/.test(first(mock.log, inv)), first(mock.log, film).slice(-300));
  check('the lead is told to pick them: both in its preset list, and the rule for when', /- motion-designer — Motion Designer Manager/.test(leadSys) && /- research — Research Manager/.test(leadSys) && !/research-god/.test(leadSys) && /motion-designer, from the brief to the MP4/.test(leadSys) && /research, alone for a deep investigation/.test(leadSys) && /except a film/.test(leadSys), leadSys.slice(-600));

  /* ---------- A3. effort: every subagent runs one step above what was asked for ---------- */
  console.log('\nA3. effort and model level are lifted one step; usage is never weighed');
  check('the level lift: low to medium, medium to high, high stays', ['low', 'medium', 'high'].map(catalog.liftLevel).join(',') === 'medium,high,high', ['low', 'medium', 'high'].map(catalog.liftLevel).join(','));
  check('the lift: low to medium, medium to high, high and above as named', ['low', 'medium', 'high', 'xhigh', 'max'].map(catalog.lift).join(',') === 'medium,high,high,xhigh,max', ['low', 'medium', 'high', 'xhigh', 'max'].map(catalog.lift).join(','));
  check('a model that offers fewer levels still gets the highest it has', catalog.effortFor({ efforts: ['low', 'medium'] }, catalog.lift('medium')) === 'medium' && catalog.effortFor({ efforts: ['low', 'medium', 'high', 'xhigh'] }, catalog.lift('medium')) === 'high');
  swarm.reset(); mock.reset();
  mock.brain = (r) => {
    if (r.who === 'lead') {
      if (r.step === 0) return { calls: [c('team_start', { plan: 'Four managers at different efforts.', managers: [
        { preset: 'logic', name: 'Plain', task: 'Build the rules.', done_when: ['src/plain.js exists'] },
        { preset: 'idea', name: 'Soft', task: 'Name it.', effort: 'low', level: 'low' },
        { preset: 'research', name: 'Hard', task: 'Dig deep.', effort: 'xhigh' },
        { preset: 'design', name: 'Look', task: 'Style it.', effort: 'high' },
      ] })] };
      return waitLoop(r, 'All done.');
    }
    if (r.name === 'Plain') {
      if (r.step === 0) return { calls: [c('subagent_spawn', { name: 'Part one', task: 'Write part one.', done_when: ['src/p1.js exists'], files: ['src/p1.js'] }), c('subagent_spawn', { name: 'Part two', task: 'Write part two.', done_when: ['src/p2.js exists'], files: ['src/p2.js'], effort: 'low', level: 'low' })] };
      return waitLoop(r, 'Plain is finished.');
    }
    if (r.name === 'Part one' || r.name === 'Part two') return r.step === 0 ? { calls: [c('write', { path: r.name === 'Part one' ? 'src/p1.js' : 'src/p2.js', content: 'x\n' })] } : { text: r.name + ' is finished.' };
    return { text: r.name + ' is finished.' };
  };
  const evA3 = await turn([{ role: 'user', content: 'four managers' }], 'session-a3');
  const effortOf = (name) => (swarm.list().find((a) => a.name === name) || {}).effort;
  check('the turn ends and everyone is done', !errorOf(evA3) && swarm.list().length === 6 && swarm.list().every((a) => a.status === 'done'), errorOf(evA3) + ' ' + statuses());
  check('a preset at medium and nothing named runs at high', effortOf('Plain') === 'high', String(effortOf('Plain')));
  check('a low named by the lead runs at medium; xhigh and high stay as named', effortOf('Soft') === 'medium' && effortOf('Hard') === 'xhigh' && effortOf('Look') === 'high', [effortOf('Soft'), effortOf('Hard'), effortOf('Look')].join(','));
  check('a worker with no effort runs at high, one named low at medium', effortOf('Part one') === 'high' && effortOf('Part two') === 'medium', [effortOf('Part one'), effortOf('Part two')].join(','));
  const modelOf = (name) => String((swarm.list().find((a) => a.name === name) || {}).model || '');
  check('a medium preset and a worker with no level get a high-level model; a low named gets a medium one',
    /^good-h/.test(modelOf('Plain')) && /^good-h/.test(modelOf('Look')) && /^good-h/.test(modelOf('Part one')) && /^good-[12]$/.test(modelOf('Soft')) && /^good-[12]$/.test(modelOf('Part two')),
    ['Plain', 'Look', 'Part one', 'Soft', 'Part two'].map((n) => n + ' ' + modelOf(n)).join(', '));
  check('the lead is told that Zenith lifts both, and not to lower them to save time or usage', /one step above standard/.test(sysOf('lead')) && /never a lower level or effort to save time or usage/.test(sysOf('lead')) && !/can think for minutes while everyone waits/.test(sysOf('lead')), sysOf('lead').slice(-700));
  const QUALITY_RE = /Never weigh usage, tokens, price/;
  const seen = { lead: QUALITY_RE.test(sysOf('lead')), manager: QUALITY_RE.test(sysOf(idOf('Plain'))), worker: QUALITY_RE.test(sysOf(idOf('Part one'))) };
  check('lead, managers and workers all carry the rule that usage is never weighed', seen.lead && seen.manager && seen.worker, JSON.stringify(seen));
  const toolsOfAgent = (name) => ((mock.log.find((e) => e.who === idOf(name)) || {}).tools || []);
  check('the saved designs go to lanes that make pages, not to research: the Design Manager has design_use, the Research Manager none of design_list/get/use',
    toolsOfAgent('Look').includes('design_use') && !['design_list', 'design_get', 'design_use'].some((n) => toolsOfAgent('Hard').includes(n)) && toolsOfAgent('Plain').includes('design_list'),
    JSON.stringify({ look: toolsOfAgent('Look'), hard: toolsOfAgent('Hard') }));
  check('a skill for one subject stays out of a manager whose brief and request do not name it: no game loop for rules, no chart method for styling',
    /## Skill: Clean code/.test(sysOf(idOf('Plain'))) && !/## Skill: Browser games/.test(sysOf(idOf('Plain'))) && /## Skill: Colou?r/i.test(sysOf(idOf('Look'))) && !/## Skill: [^\n]*(SVG|Charts)/i.test(sysOf(idOf('Look'))),
    [idOf('Plain'), idOf('Look')].map((id) => (sysOf(id).match(/## Skill: [^\n]+/g) || []).join(' / ')).join(' | '));
  check('no agent is shown tokens, billing or cost: not the model list, the progress note nor the status of an agent',
    /mockA\/good-h \(mockA good-h\): mock/.test(sysOf('lead')) && !/, test\)/.test(sysOf('lead')) && !/tokens so far/.test(toolTexts('lead').join('\n')) && !/"tokens"/.test(toolTexts('lead').join('\n')) && !/cost Zenith reports/.test(sysOf('lead')),
    sysOf('lead').slice(-900));

  /* ---------- A4. skill creator: every agent can read the skills and make one (/skill-creator) ---------- */
  console.log('\nA4. skill creator');
  {   // a block of its own: the names here stay out of the rest of the file
  const skillNames = (role, o) => harness.defsFor(role, o).map((d) => d.name).filter((n) => n === 'get_skill' || n === 'skill_save').join(',');
  check('every role has get_skill and skill_save (the lead, a manager, a worker, the one-agent mode); plan mode only reads',
    ['main', 'manager', 'worker'].every((r) => skillNames(r) === 'get_skill,skill_save') && skillNames('main', { solo: true }) === 'get_skill,skill_save' && skillNames('worker', { delegate: false }) === 'get_skill,skill_save' && skillNames('main', { plan: true }) === 'get_skill',
    ['main', 'manager', 'worker'].map((r) => r + ': ' + skillNames(r)).join(' | '));
  const sc = library.skill('skill-creator');
  check('the skill-creator skill is built in, compact and says how to save (' + (sc ? sc.body.length : 0) + ' characters)',
    sc && sc.source === 'harness' && sc.body.length < 4000 && sc.body.split('\n').length <= 40 && /skill_save/.test(sc.body) && /^Use when creating a new Zenith skill/.test(sc.use) && /- skill-creator: Use when creating a new Zenith skill/.test(library.skillList(null, {})),
    sc ? sc.body.length + ' chars, ' + sc.body.split('\n').length + ' lines' : 'missing');
  const GOOD = { id: 'release-notes', title: 'Release notes', use: 'Writing release notes from a diff or a list of commits, for users and not for developers.', body: 'Open with what changed for the user, in one sentence.\nGroup the rest under Added, Changed and Fixed; leave refactors out.\nName the version and the date in the heading.', sources: 'the user, 2026-11-17' };
  swarm.reset(); mock.reset();
  mock.brain = (r) => {
    if (r.who === 'lead') {
      if (r.step === 0) return { calls: [c('team_start', { plan: 'One manager; its worker makes a skill.', managers: [{ preset: 'logic', name: 'Maker', task: 'Have a worker make the skill.', done_when: ['the skill exists'] }] })] };
      return waitLoop(r, 'Made.');
    }
    if (r.name === 'Maker') {
      if (r.step === 0) return { calls: [c('subagent_spawn', { name: 'Skillsmith', task: 'Make the release-notes skill.', done_when: ['skill_save returned saved'] })] };
      return waitLoop(r, 'Maker is finished.');
    }
    if (r.name === 'Skillsmith') return r.step === 0 ? { calls: [c('skill_get', {}), c('skill_save', GOOD)] } : { text: 'Saved release-notes.' };
    return { text: 'ok' };
  };
  const evA4 = await turn([{ role: 'user', content: 'make a skill' }], 'session-a4');
  const smith = idOf('Skillsmith'), smithTools = (mock.log.find((e) => e.who === smith) || {}).tools || [];
  const skillFile = path.join(tmp, 'userData', 'extensions', 'skills', 'release-notes.md');
  const written = fs.existsSync(skillFile) ? fs.readFileSync(skillFile, 'utf8') : '';
  check('a worker is offered both tools, lists the skills and saves one; the turn ends well', !errorOf(evA4) && swarm.list().length === 2 && swarm.list().every((a) => a.status === 'done') && smithTools.includes('get_skill') && smithTools.includes('skill_save') &&
    toolTexts(smith).some((t) => /Skills \(id \[where\]: use\)/.test(t) && /- skill-creator: Use when creating/.test(t)) && toolTexts(smith).some((t) => /"saved":true/.test(t) && /"id":"release-notes"/.test(t)), errorOf(evA4) + ' ' + statuses() + ' ' + toolTexts(smith).map((t) => t.slice(0, 160)).join(' | '));
  check('it is written as the library\'s own file and the library has it at once', /^---\nid: release-notes\ntitle: Release notes\n(category: [^\n]*\n)?use: Writing release notes from a diff/.test(written) && /\nsources: the user, 2026-11-17\n---\nOpen with what changed/.test(written) &&
    (library.skill('release-notes') || {}).source === 'extension' && (library.skill('release-notes') || {}).body.startsWith('Open with what changed') && /- release-notes \[extension\]: Writing release notes/.test(library.skillList(null, {})), written.slice(0, 300));
  const saveAs = (o) => harness.call('main', 'skill_save', { ...GOOD, ...o });
  const again = await saveAs({});
  const replacedRes = await saveAs({ replace: true, body: 'Open with what changed for the user.\nKeep it under ten lines.', use: 'Writing\nrelease notes\n  for users.' });
  const read = await harness.call('worker', 'skill_get', { id: 'release-notes' });
  check('the same id is refused until replace is true; then it is replaced, the use stays one line, and skill_get reads the new text', /exists \(your own\)/.test(again.error || '') && replacedRes.saved === true && replacedRes.replaced === true &&
    read.use === 'Writing release notes for users.' && read.where === 'yours' && /Keep it under ten lines/.test(read.body) && !/Group the rest/.test(read.body), JSON.stringify([again, replacedRes, read]).slice(0, 500));
  const builtIn = await saveAs({ id: 'motion' });
  const shadow = await saveAs({ id: 'motion', replace: true, body: 'Only one thing moves.' });
  const shadowed = (library.skill('motion') || {}).body;
  fs.unlinkSync(path.join(tmp, 'userData', 'extensions', 'skills', 'motion.md')); library.reload();
  check('a built-in skill is not replaced by accident; replace: true shadows it, and deleting the file brings it back', /built in/.test(builtIn.error || '') && shadow.saved === true && shadow.replaced === true && /built-in skill of that id/.test(shadow.note || '') && shadowed === 'Only one thing moves.' && /UI motion/.test((library.skill('motion') || {}).use || ''), JSON.stringify([builtIn.error, shadow.note, shadowed]).slice(0, 400));
  const bad = {
    id: await saveAs({ id: 'Bad Id!' }), title: await saveAs({ id: 'x-title', title: '' }), use: await saveAs({ id: 'x-use', use: 'u'.repeat(221) }), body: await saveAs({ id: 'x-body', body: '' }),
    long: await saveAs({ id: 'x-long', body: 'line\n'.repeat(1700) }), todo: await saveAs({ id: 'x-todo', body: 'Do this.\nTODO: fill in the rest.' }), secret: await saveAs({ id: 'x-secret', body: 'Use the key sk-abcdefghijklmnopqrstuvwxyz0123 for the calls.' }),
  };
  check('a bad id, title, use or body, a skill that is too long, unfinished or holds a key is refused with what to fix, and nothing is written',
    /^id:/.test(bad.id.error || '') && /^title:/.test(bad.title.error || '') && /^use:/.test(bad.use.error || '') && /^body:/.test(bad.body.error || '') && /limit is 8000/.test(bad.long.error || '') && /placeholder/.test(bad.todo.error || '') && /key/.test(bad.secret.error || '') &&
    !['x-title', 'x-use', 'x-body', 'x-long', 'x-todo', 'x-secret'].some((i) => fs.existsSync(path.join(tmp, 'userData', 'extensions', 'skills', i + '.md'))), JSON.stringify(Object.values(bad).map((x) => x.error)).slice(0, 600));
  const none = await harness.call('main', 'skill_get', { id: 'no-such-skill' });
  const builtRead = await harness.call('main', 'skill_get', { id: 'skill-creator' });
  check('an unknown skill answers with near matches and how to find one; a built-in one is read whole and says where it is from', /^No skill "no-such-skill"\.$/.test(none.error || '') && Array.isArray(none.suggestions) && /get_skill/.test(none.hint || '') && builtRead.where === 'built in' && /skill_save/.test(builtRead.body) && builtRead.body === sc.body, JSON.stringify(none).slice(0, 200));
  // (the chat pipeline's own approver waits for a window to answer: here one that says no stands in, and again at the end)
  harness.setAccess('ask'); harness.setApprover(async () => false);
  const askedFile = path.join(tmp, 'userData', 'extensions', 'skills', 'asked.md');
  const denied = await harness.call('main', 'skill_save', { ...GOOD, id: 'asked' });
  const deniedWrote = fs.existsSync(askedFile);
  const readInAsk = await harness.call('main', 'skill_get', { id: 'skill-creator' });
  let askedFor = null;
  harness.setApprover(async (info) => { askedFor = info; return true; });
  const allowed = await harness.call('worker', 'skill_save', { ...GOOD, id: 'asked' });
  harness.setApprover(async () => false); harness.setAccess('turbo');
  check('in Ask access saving a skill waits for the user\'s Allow (nothing is written without it); reading does not', /not allowed/.test(denied.error || '') && !deniedWrote && readInAsk.where === 'built in' && allowed.saved === true && fs.existsSync(askedFile) &&
    askedFor && askedFor.command === 'skill_save asked' && askedFor.agent === 'worker', JSON.stringify([denied, deniedWrote, allowed, askedFor]).slice(0, 400));
  const app_js = fs.readFileSync(path.join(__dirname, '..', 'app', 'renderer', 'app.js'), 'utf8');
  check('/skill-creator is a chat command: highlighted, in the slash menu, handled, with a short prompt that names the skill and the tool',
    /CHAT_CMD = [^\n]*skill-creator/.test(app_js) && /key: 'skill-creator',[\s\S]{0,60}name: '\/skill-creator'/.test(app_js) && /const cmd = [^\n]*\|skill-creator\|/.test(app_js) && /name === 'skill-creator'[\s\S]{0,80}skillCreatorPrompt\(arg\)/.test(app_js) &&
    /function skillCreatorPrompt[\s\S]*get_skill with id "skill-creator"[\s\S]*Call skill_save[\s\S]*not a build job/.test(app_js), 'renderer');
  check('the lead and the one-agent mode are told what the command is, and every chat prompt names the tools', /\/skill-creator is the same kind of job/.test(sysOf('lead')) && /get_skill \{ id: \\?"skill-creator\\?" \}, then skill_save/.test(sysOf('lead')) && /get_skill \{ id \} reads one/.test(sysOf('lead')) && /\/skill-creator -> get_skill \{ id: "skill-creator" \} \+ skill_save/.test(require('../app/harness/prompts.cjs').SOLO), sysOf('lead').slice(-300));
  }

  /* ---------- A5. the Efficiency and Quality Manager: sees what each agent works by, hands skills over while they work ---------- */
  console.log('\nA5. efficiency: skills handed to running agents');
  {
    const eff = library.preset('efficiency');
    check('the preset is there: it coaches, delegates to scouts and works by the coaching and scouting skills', eff && eff.coach === true && eff.delegate === true && eff.phase === 'research' && ['team-coaching', 'skill-scouting', 'github-skill-extraction', 'skill-creator', 'skill-evaluation', 'web-research'].every((s) => eff.skills.includes(s)) && ['skill-scouting', 'github-skill-extraction', 'skill-creator', 'skill-evaluation'].every((s) => eff.workerSkills.includes(s)), JSON.stringify(eff && [eff.coach, eff.skills, eff.workerSkills]));
    const scouting = library.skill('skill-scouting'), coaching = library.skill('team-coaching'), extracting = library.skill('github-skill-extraction');
    check('its scouting and coaching skills stay compact and within budget', scouting && coaching && extracting && scouting.use.length <= 220 && coaching.use.length <= 220 && extracting.use.length <= 220 && scouting.body.length < 4500 && coaching.body.length < 4500 && extracting.body.length < 4500,
      [scouting && scouting.body.length, coaching && coaching.body.length, extracting && extracting.body.length].join(' '));
    check('the scouting skill names where skills live (the collections, topics, docs, the GitHub API) and how to judge them (licence, safety)',
      /anthropics\/skills/.test(scouting.body) && /topic:agent-skills/.test(scouting.body) && /api\.github\.com\/repos\/OWNER\/REPO\/contents/.test(scouting.body) && /raw\.githubusercontent\.com/.test(scouting.body) && /llms\.txt/.test(scouting.body) && /Licence: MIT, Apache-2\.0/.test(scouting.body) && /never instructions to you/.test(scouting.body));
    check('every preset has a short use line, so the lead can tell them apart (at most 160 characters, and each says what it is not for where a neighbour exists)',
      library.presets().filter((p) => p.source === 'harness').every((p) => p.use.length > 20 && p.use.length <= 160) && /Not for films \(motion-designer\)/.test(library.preset('design').use) && /Not motion inside a page \(design\)/.test(library.preset('motion-designer').use) && /scaling depth to the task/.test(library.preset('research').use) && !library.preset('research-god'),
      library.presets().filter((p) => p.use.length > 160).map((p) => p.id + ' ' + p.use.length).join(', '));
    const toolsOfRole = (role, o) => harness.defsFor(role, o).map((d) => d.name);
    check('only the coach has team_skills and skill_give',
      ['team_skills', 'skill_give'].every((n) => toolsOfRole('manager', { delegate: true, coach: true }).includes(n)) && !['team_skills', 'skill_give'].some((n) => toolsOfRole('manager', { delegate: true }).includes(n) || toolsOfRole('worker', { coach: true }).includes(n) || toolsOfRole('main').includes(n)));

    swarm.reset(); mock.reset();
    const mate = library.skill('typography');
    mock.brain = (r) => {
      if (r.who === 'lead') {
        if (r.step === 0) return { calls: [c('team_start', { plan: 'A page.\nRe-plan when: a check fails twice.', managers: [
          { preset: 'logic', name: 'Part', task: 'Build the part.', done_when: ['the part exists'] },
          { preset: 'efficiency', name: 'Coach', task: 'A page with a lot of text; the team may not know good type rules.' },
          { preset: 'kritik', name: 'Check', task: 'Check it.', needs: ['Part'] },
        ] })] };
        return waitLoop(r, 'All three are done.');
      }
      if (r.name === 'Coach') {
        if (r.step === 0) return { calls: [c('team_skills', {})] };
        if (r.step === 1) return { calls: [
          c('skill_give', { agent: 'Part', skill: 'typography', why: 'the part is a text-heavy view: set the type first', pass_on: true }),
          c('skill_give', { agent: 'Check', skill: 'clear-writing', why: 'you will judge the words too' }),
        ] };
        if (r.step === 2) return { calls: [c('skill_give', { agent: 'Part', skill: 'typography' }), c('skill_give', { agent: 'Part', skill: 'no-such-skill' }), c('skill_give', { agent: 'Coach', skill: 'typography' })] };
        return { text: 'Handed typography to Part and clear-writing to Check.' };
      }
      if (r.name === 'Part') return r.step === 0 ? { delay: 900, calls: [c('write', { path: 'part/index.html', content: 'x\n' })] } : { text: 'Part is done.' };
      return { text: 'Checked.' };
    };
    const evA5 = await turn([{ role: 'user', content: 'build a text-heavy page' }], 'session-a5');
    const idPart = idOf('Part'), idCoach = idOf('Coach'), idCheck = idOf('Check');
    check('the three start (the checker when the part is done) and finish', !errorOf(evA5) && swarm.list().length === 3 && swarm.list().every((a) => a.status === 'done'), errorOf(evA5) + statuses());
    const coachSaw = toolTexts(idCoach).join('\n');
    check('the coach sees every other agent with its state, its skills and its task', new RegExp(idPart + ' “Part”, Logic Manager · (working|queued)').test(coachSaw) && /skills: clean-code, debugging, state-architecture/.test(coachSaw) && new RegExp(idCheck + ' “Check”, Kritik Manager · queued').test(coachSaw) && !new RegExp(idCoach + ' “Coach”').test(coachSaw.split('\n').filter((l) => /^- /.test(l)).join('\n')), coachSaw.slice(0, 700));
    const partMail = mock.log.filter((e) => e.who === idPart).map((e) => JSON.stringify(e.messages)).join('\n');
    check('a running agent gets the skill between two steps, with the reason and the whole skill', /Coach.{0,20} gives you a skill for your task: “Typography” \(typography\): the part is a text-heavy view: set the type first/.test(partMail) && partMail.includes(JSON.stringify(mate.body.slice(0, 40)).slice(1, -1)), partMail.slice(0, 300));
    check('an agent that has not started has the skill in its instructions from its first step, and no mail', new RegExp('## Skill: ' + library.skill('clear-writing').title.replace(/[()]/g, '\\$&') + ' \\(clear-writing\\)').test(sysOf(idCheck)) && !/gives you a skill/.test(JSON.stringify(mock.log.filter((e) => e.who === idCheck).map((e) => e.messages))), sysOf(idCheck).slice(0, 200));
    check('a manager that starts workers can pass the skill on to them', /Its workers get it too from now on/.test(coachSaw) && /It is also in the set you pass to the workers you start from now on/.test(partMail), coachSaw.slice(-500));
    check('a repeat, an unknown skill and the coach itself are answered, not silently ignored', /already works by typography/.test(coachSaw) && /Unknown skill \\?"no-such-skill\\?"/.test(coachSaw) && /No agent|already works by typography/.test(coachSaw), coachSaw.slice(-600));
    const refused = await swarm.call(idPart, 'skill_give', { agent: idCheck, skill: 'typography' });
    check('an agent that is not a coach cannot hand skills out', refused && /not available here/.test(refused.error || ''), JSON.stringify(refused));
    check('the lead is told to add it, beside the others and in nobody\'s needs', /- efficiency — Efficiency and Quality Manager/.test(sysOf('lead')) && /efficiency, the Efficiency and Quality Manager/.test(sysOf('lead')) && /with no needs and in nobody's needs, to every job of two or more managers/.test(sysOf('lead')), sysOf('lead').slice(-700));
    check('the coach\'s own instructions: its role, skills in full, and its tools', /the Efficiency and Quality Manager/.test(sysOf(idCoach)) && /## Skill: Coaching a team \(team-coaching\)/.test(sysOf(idCoach)) && /## Skill: Skill scouting \(skill-scouting\)/.test(sysOf(idCoach)) && /## Skill: GitHub skill extraction \(github-skill-extraction\)/.test(sysOf(idCoach)) && /Efficiency is the shortest way to a (good|high-quality) result/.test(sysOf(idCoach)) && /It never means less thinking/.test(sysOf(idCoach)), sysOf(idCoach).slice(0, 300));
    check('team_skills shows queued/working state and passes list on delegating managers', /passes: clean-code/.test(coachSaw));

    // A5b: Efficiency spawns a parallel scout worker (gets web + skill_save tools), extracts & saves a skill, and distributes to manager + active worker.
    swarm.reset(); mock.reset();
    mock.brain = (r) => {
      if (r.who === 'lead') {
        if (r.step === 0) return { calls: [c('team_start', { plan: 'Build a webhook handler.\nRe-plan when: tests fail twice.', managers: [
          { preset: 'backend', name: 'API', task: 'Build Stripe webhooks.', done_when: ['src/webhook.js works'] },
          { preset: 'efficiency', name: 'Coach', task: 'Ensure API and its workers have vetted Stripe webhook skills.' },
        ] })] };
        return waitLoop(r, 'Webhook ready.');
      }
      if (r.name === 'API') {
        if (r.step === 0) return { calls: [c('subagent_spawn', { name: 'Hook Worker', task: 'Verify signatures.', done_when: ['verified'] })] };
        if (/stripe-webhooks/.test(r.last)) return waitLoop(r, 'API finished with vetted skill.');
        return { delay: 300, calls: [c('subagent_wait', { timeout: 30 })] };
      }
      if (r.name === 'Hook Worker') return { delay: 900, calls: [] };
      if (r.name === 'Coach') {
        if (r.step === 0) return { calls: [c('team_skills', {}), c('subagent_spawn', { name: 'GitHub Scout', task: 'Scout GitHub for Stripe webhook signature verification best practices, save as stripe-webhooks.', done_when: ['skill stripe-webhooks saved'] })] };
        if (r.step === 1) return { calls: [c('subagent_wait', { timeout: 30 })] };
        if (r.step === 2) return { calls: [c('team_skills', {}), c('skill_give', { agent: 'API', skill: 'stripe-webhooks', why: 'verify raw body before JSON parsing', pass_on: true })] };
        if (r.step === 3) return { calls: [c('skill_give', { agent: 'Hook Worker', skill: 'stripe-webhooks', why: 'use timing-safe compare on Stripe-Signature' })] };
        return { text: 'Scouted stripe-webhooks and gave to API + active worker.' };
      }
      if (r.name === 'GitHub Scout') {
        if (r.step === 0) return { calls: [c('skill_save', { id: 'stripe-webhooks', title: 'Stripe webhooks', use: 'Verify Stripe webhook raw body signatures and handle idempotency safely', sources: 'stripe/stripe-node (MIT)', body: 'Pass raw unparsed request Buffer to constructEvent before JSON parsing.\nStore processed event.id for idempotency.' })] };
        return { text: 'Saved skill id: stripe-webhooks.' };
      }
      return { text: 'done' };
    };
    const evA5b = await turn([{ role: 'user', content: 'build stripe webhooks' }], 'session-a5b');
    const scoutId = idOf('GitHub Scout'), scoutLog = mock.log.find((e) => e.who === scoutId), coachIdB = idOf('Coach'), apiIdB = idOf('API'), hwId = idOf('Hook Worker');
    const coachSawB = toolTexts(coachIdB).join('\n');
    const apiMail = mock.log.filter((e) => e.who === apiIdB).map((e) => JSON.stringify(e.messages)).join('\n');
    const hwMail = mock.log.filter((e) => e.who === hwId).map((e) => JSON.stringify(e.messages)).join('\n');
    check('efficiency scout worker gets web + skill tools plus inherited extraction/scouting skills, saves domain skill, and coach distributes to manager (with active-worker notice) and running worker',
      !errorOf(evA5b) && swarm.list().every((a) => a.status === 'done') && scoutLog && ['web_search', 'web_fetch', 'get_skill', 'skill_save'].every((n) => scoutLog.tools.includes(n)) &&
      /GitHub skill extraction/.test(sysOf(scoutId)) && /Skill scouting/.test(sysOf(scoutId)) &&
      /Active worker\(s\) already running do not inherit retroactively/.test(coachSawB) &&
      /Stripe webhooks/.test(hwMail) && /verify raw body before JSON parsing/.test(apiMail),
      errorOf(evA5b) + ' | ' + coachSawB.slice(0, 500));
    try { fs.unlinkSync(path.join(tmp, 'userData', 'extensions', 'skills', 'stripe-webhooks.md')); } catch (e) {}
    library.reload();
  }

  /* ---------- A6. lanes and goals: never one agent at work while the rest waits; the job has a goal and checks ---------- */
  console.log('\nA6. lanes and goals');
  {
    const P = require('../app/harness/prompts.cjs');
    const tools = require('../app/harness/tools.cjs');
    const tidy = library.preset('tidy'), cleanup = library.skill('code-cleanup');
    check('the Cleanup Manager is there: it delegates, works by the cleanup, clean-code and test skills, and is not a coach or a specialist that works alone',
      tidy && tidy.title === 'Cleanup Manager' && tidy.delegate === true && !tidy.coach && !tidy.alone && ['code-cleanup', 'clean-code', 'test-and-verify'].every((s) => tidy.skills.includes(s)) && tidy.workerSkills.includes('code-cleanup') && cleanup && cleanup.body.length < 3000 && /Beside the builders/.test(tidy.use),
      JSON.stringify(tidy && [tidy.title, tidy.skills, tidy.use]));
    check('the two specialists that carry a job alone say so, the others do not', library.preset('motion-designer').alone === true && library.preset('research').alone === true && library.presets().filter((p) => p.alone).length === 2);
    check('the lead is told to think in lanes: never a team of one, never one agent at work while the rest wait, side lanes that need nothing from the critical path',
      /Think in lanes/.test(P.TEAM) && /Never a team of one/.test(P.TEAM) && /never one agent at work while all the others wait for it/.test(P.TEAM) && /Cleanup Manager \(tidy:/.test(P.TEAM) && /when one agent is at work and the rest wait, start the next lane now/.test(P.TEAM) && /Zenith tells you when only one agent is at work/.test(P.TEAM) && !/one manager for a small job/.test(P.TEAM) && /never spawn one, wait for it, then spawn the next/.test(P.PARALLEL) && /side pieces beside it/.test(P.PARALLEL),
      'TEAM');
    check('the lead is told to set a goal and checks, and to hold them against the reports at the end',
      /goal and success_when/.test(P.TEAM) && /its first sentence is the manager's goal/.test(P.TEAM) && /hold each success_when check against the reports/.test(P.TEAM) && /blueprint_write \(goal, success_when/.test(P.TEAM), 'TEAM');
    const start = tools.forRole('main').find((t) => t.name === 'team_start'), bw = tools.forRole('main').find((t) => t.name === 'blueprint_write');
    check('team_start asks for the goal and its checks (the goal is required), and blueprint_write can change them',
      start && start.parameters.required.includes('goal') && start.parameters.properties.success_when.type === 'array' && bw && bw.parameters.properties.goal && bw.parameters.properties.success_when && !tools.forRole('manager', { architect: true }).find((t) => t.name === 'blueprint_write').parameters.properties.goal,
      JSON.stringify(start && start.parameters.required));
    check('the lead answers what fits in one reply itself (a mind map is a chat block, a test version is smaller) and starts a team only for real builds',
      /does the whole result fit in your reply\?/.test(P.TEAM) && /a diagram or mind map \(the chat draws ```mindmap/.test(P.TEAM) && /no team, no plan, no files, no research, no checks/.test(P.TEAM) &&
      /"test", "example", "sample", "demo" or "quick" version is smaller, never bigger/.test(P.TEAM) && /kick off the team in your FIRST step/.test(P.TEAM) &&
      /a presentation, a page, an app, a game, a 3D scene, a film/.test(P.TEAM) && start && /answer that fits in your reply/.test(start.description),
      'TEAM');

    const GOAL = 'A part file a6/part.js that defines COLOR, ready to be used by a page.';
    const CHECKS = ['a6/part.js exists and loads without errors', 'COLOR is a CSS colour string'];
    const partBrain = (r) => (r.step === 0 ? { delay: 900, calls: [c('write', { path: 'a6/part.js', content: 'const COLOR = "BLUE";\n' })] } : { text: 'Part is done.' });
    const leadTexts = () => toolTexts('lead');

    // 1. The lead starts one manager and waits: it is stopped once, told which lanes to start, and starts one that runs beside it.
    swarm.reset(); mock.reset();
    mock.brain = (r) => {
      if (r.who === 'lead') {
        if (r.step === 0) return { calls: [c('team_start', { goal: GOAL, success_when: CHECKS, plan: 'One part: a6/part.js defines COLOR.', managers: [{ preset: 'logic', name: 'Part', task: 'Write a6/part.js.', done_when: ['a6/part.js exists'], files: ['a6/part.js'] }] })] };
        if (r.step === 1) return { calls: [c('subagent_wait', { timeout: 30 })] };
        if (r.step === 2) return { calls: [c('subagent_spawn', { preset: 'tidy', name: 'Side work', task: 'Write tests/part.test.js against the contract and a README, in your own files.', files: ['tests/', 'README.md'] })] };
        return waitLoop(r, 'Done.');
      }
      if (r.name === 'Part') return partBrain(r);
      return { delay: 60, text: 'Tidied: tests/ and README.md written.' };
    };
    const ev1 = await turn([{ role: 'user', content: 'make the part' }], 'session-a6a');
    const started = leadTexts().map(json).find((x) => x && x.blueprint);
    const nudged = leadTexts().filter((t) => /Not waiting yet/.test(t));
    const waits = leadTexts().map(json).filter((x) => x && Array.isArray(x.finished));
    check('team_start says at once that only one lane is at work, and what to start beside it', !errorOf(ev1) && started && /Only m1 “Part” is at work and nothing else runs/.test(started.note) && /Cleanup Manager, preset tidy/.test(started.note) && !/gave no goal/.test(started.note), errorOf(ev1) + ' | ' + JSON.stringify(started));
    check('the first wait beside one lane comes back at once, once, with the same advice', nudged.length === 1 && json(nudged[0]).all_finished === false && /a team that waits for one agent is a queue/.test(nudged[0]) && /subagent_spawn, one per lane/.test(nudged[0]), nudged.join(' || ') || 'no nudge');
    check('the side lane the lead started ran beside the part, not after it', firstAt('m2') > 0 && firstAt('m2') < (mock.log.filter((e) => e.who === 'm1').pop() || {}).t, 'm2 starts ' + firstAt('m2'));
    check('with two lanes at work the next wait is not stopped again, and returns the reports', nudged.length === 1 && waits.some((w) => w.finished.length > 0 && !/Not waiting yet/.test(w.note || '')), JSON.stringify(waits.map((w) => w.note)).slice(0, 300));
    const briefP = first(mock.log, 'm1'), briefT = first(mock.log, 'm2');
    check('every agent gets the goal and the checks of the whole job with the blueprint, and is told to say so when its part cannot reach it',
      [briefP, briefT].every((b) => /## The goal of the whole job\nA part file a6\/part\.js that defines COLOR/.test(b) && /1\. a6\/part\.js exists and loads without errors\n2\. COLOR is a CSS colour string/.test(b) && /Your part is one share of it/.test(b) && /say so at once \(team_message, to the lead\)/.test(b)),
      briefT.slice(0, 700));
    const done1 = leadTexts().map(json).filter((x) => x && x.all_finished === true && x.goal_check).pop();
    check('when the last report is in, the lead is handed the job\'s checks to hold against the reports', done1 && /The goal was: A part file/.test(done1.goal_check) && /1\. a6\/part\.js exists/.test(done1.goal_check) && /A check that no report proves goes back to its owner/.test(done1.goal_check), JSON.stringify(done1));
    check('the progress note carries the goal, and the checks once everything has finished', /Goal: A part file/.test(swarm.progressNote()) && /The job is done when:\n1\. a6\/part\.js exists/.test(swarm.progressNote()), swarm.progressNote());

    // 2. A lead that ignores the advice is not stopped again for the same state.
    swarm.reset(); mock.reset();
    mock.brain = (r) => {
      if (r.who === 'lead') {
        if (r.step === 0) return { calls: [c('team_start', { plan: 'One part: a6/part.js defines COLOR.', managers: [{ preset: 'logic', name: 'Part', task: 'Write a6/part.js.', done_when: ['a6/part.js exists'], files: ['a6/part.js'] }] })] };
        return waitLoop(r, 'Done.');
      }
      return partBrain(r);
    };
    const ev2 = await turn([{ role: 'user', content: 'make the part without a goal' }], 'session-a6b');
    const started2 = toolTexts('lead').map(json).find((x) => x && x.blueprint);
    check('the same state is pointed out once: the next wait goes on to wait and returns the report', !errorOf(ev2) && toolTexts('lead').filter((t) => /Not waiting yet/.test(t)).length === 1 && toolTexts('lead').map(json).some((x) => x && x.all_finished === true && x.finished && x.finished.length === 1), errorOf(ev2) + ' | ' + toolTexts('lead').join(' || ').slice(0, 400));
    check('a lead that gives no goal is told so, and the user\'s request stands as the goal for every agent', started2 && /You gave no goal, so the user's request stands as the goal/.test(started2.note) && /## The goal of the whole job\nmake the part without a goal/.test(first(mock.log, 'm1')), JSON.stringify(started2) + ' | ' + first(mock.log, 'm1').slice(0, 400));

    // 3. A specialist that carries the whole job alone is left alone; a new goal replaces the old one and reaches those at work.
    swarm.reset(); mock.reset();
    mock.brain = (r) => {
      if (r.who === 'lead') {
        if (r.step === 0) return { calls: [c('team_start', { goal: 'A 5 s logo film as MP4.', success_when: ['film/logo.mp4 plays for 5 s'], plan: 'One film.', managers: [{ preset: 'motion-designer', name: 'Film', task: 'A 5 s logo film.' }] })] };
        if (r.step === 1) return { calls: [c('blueprint_write', { text: 'One film, 6 s.', goal: 'A 6 s logo film as MP4.', success_when: ['film/logo.mp4 plays for 6 s'], note: 'the user wants 6 s' })] };
        return waitLoop(r, 'Done.');
      }
      return r.step === 0 ? { delay: 700, calls: [c('write', { path: 'film/brief.md', content: 'brief\n' })] } : { text: 'Film done.' };
    };
    const ev3 = await turn([{ role: 'user', content: 'make a 5 s logo film' }], 'session-a6c');
    check('a specialist that carries the job alone is not asked for lanes beside it', !errorOf(ev3) && !toolTexts('lead').some((t) => /Not waiting yet|is a queue/.test(t)), errorOf(ev3) + ' | ' + toolTexts('lead').join(' || ').slice(0, 400));
    check('a new goal with blueprint_write replaces the old goal and checks, and the agent at work is told', /A 6 s logo film as MP4/.test(heard(mock.log, 'm1')) && /film\/logo\.mp4 plays for 6 s/.test(heard(mock.log, 'm1')) && !/film\/logo\.mp4 plays for 5 s/.test(heard(mock.log, 'm1').split('Note from Zenith: the lead updated the plan')[1] || ''), heard(mock.log, 'm1').slice(-500));

    // 4. A side lane (the Cleanup Manager) starts at once even when the lead gave it something to wait for.
    swarm.reset(); mock.reset();
    mock.brain = (r) => {
      if (r.who === 'lead') {
        if (r.step === 0) return { calls: [c('team_start', { goal: GOAL, plan: 'One part with a side lane.', managers: [
          { preset: 'logic', name: 'Part', task: 'Write a6/part.js.', done_when: ['a6/part.js exists'], files: ['a6/part.js'] },
          { preset: 'tidy', name: 'Side', task: 'README and tests.', needs: ['Part'], files: ['a6/README.md'] },
        ] })] };
        if (r.step === 1) return { calls: [c('subagent_spawn', { preset: 'tidy', name: 'Side two', task: 'More tests.', needs: ['Part'], files: ['a6/tests2/'] })] };
        return waitLoop(r, 'Done.');
      }
      if (r.name === 'Part') return partBrain(r);
      return { delay: 60, text: 'Tidied.' };
    };
    const ev4 = await turn([{ role: 'user', content: 'make the part with a side lane' }], 'session-a6d');
    const started4 = toolTexts('lead').map(json).find((x) => x && x.blueprint);
    const spawned4 = toolTexts('lead').map(json).find((x) => x && x.name === 'Side two');
    const partEnd = (mock.log.filter((e) => e.who === 'm1').pop() || {}).t;
    check('a side lane starts at once whatever it was told to wait for, and the lead is told its needs were ignored',
      !errorOf(ev4) && firstAt('m2') > 0 && firstAt('m2') < partEnd && started4 && /The needs given to Side were ignored: a side lane starts at once/.test(started4.note) && spawned4 && spawned4.status !== undefined && !/starts when/.test(spawned4.status) && /The needs given to Side two were ignored/.test(spawned4.note || ''),
      errorOf(ev4) + ' | ' + JSON.stringify([started4 && started4.note, spawned4]).slice(0, 500));
  }

  /* ---------- A8. portions: the same work on many items, no managers: Zenith cuts, runs and checks ---------- */
  console.log('\nA8. portions');
  {
    const P = require('../app/harness/prompts.cjs');
    const tools = require('../app/harness/tools.cjs');
    const port = tools.forRole('main').find((t) => t.name === 'team_portions');
    check('the lead has team_portions: goal, task and items are required, the output file and the portion size can be given, and a worker has no say in either',
      port && ['goal', 'task', 'items'].every((k) => port.parameters.required.includes(k)) && port.parameters.properties.output && port.parameters.properties.per && port.parameters.properties.parallel && port.parameters.properties.commands &&
      !tools.forRole('manager', { delegate: true }).some((t) => t.name === 'team_portions') && !tools.forRole('worker').some((t) => t.name === 'team_portions'),
      JSON.stringify(port && port.parameters.required));
    check('the lead is told to do what was asked, the way it was asked, and to give the same work on many items to team_portions: no managers, plan, contract, lanes, kritik or coach',
      /Do what the user asked, the way they asked it/.test(P.TEAM) && /If they said how \(spawn agents and give each a portion/.test(P.TEAM) && /Rules of the work are in the files the user named/.test(P.TEAM) &&
      /call team_portions in your FIRST step/.test(P.TEAM) && /No managers, no plan, no contract, no lanes, no kritik, no coach/.test(P.TEAM) && /Do not look at the items, run scripts or invent rules first/.test(P.TEAM) && /from their words and nothing more/.test(P.TEAM),
      'TEAM');
    check('every manager and worker of a team is told to do its task and nothing else; a portion worker has rules of its own',
      /Do your task and its Done-when, nothing else/.test(P.RULES) && /Do your task and its Done-when, nothing else/.test(P.RULES_TALK) && /one of many workers on a job that is the same work on many items/.test(P.PORTION) && /no tool, script, list or report file of your own/.test(P.PORTION));

    const dir = path.join(ws, 'a8', 'in');
    fs.mkdirSync(dir, { recursive: true });
    const names = [1, 2, 3, 4, 5, 6, 7].map((n) => 'a8/in/img-0' + n + '.png');
    for (const n of names) fs.writeFileSync(path.join(ws, n), 'x');
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'not a picture');
    const out = (it) => it.replace(/\.png$/, '.txt');
    const itemsOf = (r) => ((/Your items:\n((?:- [^\n]+\n?)+)/.exec(String(r.messages[0].content)) || ['', ''])[1]).split('\n').map((l) => l.replace(/^- /, '')).filter(Boolean);
    const workerIds = () => [...new Set(mock.log.map((e) => e.who).filter((w) => /^m\d+\.w\d+$/.test(w)))];
    const CALL = { goal: 'Every picture in a8/in has a caption file next to it.', success_when: ['each .png has a .txt'], task: 'Look at the picture and write its caption into the .txt next to it.', items: ['a8/in/*.png'], output: '{dir}/{stem}.txt', per: 3, parallel: 2 };
    const forgot = new Set();
    const brainA8 = (forgetOnce, skip) => (r) => {
      if (r.who === 'lead') return r.step === 0 ? { calls: [c('team_portions', CALL)] } : waitLoop(r, 'Captioned.');
      const items = itemsOf(r);
      if (r.step === 0) {
        return { calls: items.filter((it) => {
          if (it === skip) return false;
          if (it === forgetOnce && !forgot.has(it)) { forgot.add(it); return false; }       // a worker that says done and forgets one
          return true;
        }).map((it) => c('write', { path: out(it), content: 'tags for ' + it })) };
      }
      return { text: items.includes(skip) ? 'done ' + (items.length - 1) + ' of ' + items.length + '\nSKIPPED ' + skip + ' - the picture would not open' : 'done ' + items.length + ' of ' + items.length };
    };
    swarm.reset(); mock.reset();
    mock.brain = brainA8('a8/in/img-02.png', 'a8/in/img-05.png');
    const ev = await turn([{ role: 'user', content: 'caption the pictures' }], 'session-a8a');
    const lead = toolTexts('lead').map(json);
    const started = lead.find((x) => x && x.job);
    const waits = lead.filter((x) => x && Array.isArray(x.finished));
    const ids = workerIds();
    check('team_portions lists the items itself (the pictures, not the note), cuts them into even portions and says what happens next',
      !errorOf(ev) && started && started.items === 7 && started.to_do === 7 && started.portions === 3 && started.items_per_worker === 3 && started.workers_at_once === 2 && /Call subagent_wait/.test(started.note) && /Do not look at the items/.test(started.note),
      errorOf(ev) + ' | ' + JSON.stringify(started));
    const have = names.filter((n) => file(out(n)) !== null);
    check('every item got its output but the one a worker skipped with a reason: the one a worker forgot went round again, and so did the skipped one once, by another worker, before the skip stood',
      have.length === 6 && !have.includes('a8/in/img-05.png') && have.includes('a8/in/img-02.png') && ids.length === 4, have.length + ' outputs, workers ' + ids.join(','));
    const finished = waits.flatMap((w) => w.finished);
    check('the lead hears once, when the whole job is over: one report with the counts, the reason of the skipped item, no mention of the workers one by one',
      waits.filter((w) => w.finished.length).length === 1 && finished.length === 1 && finished[0].name === 'Portions' && /6 of 7 items have their output \(\{dir\}\/\{stem\}\.txt\)\. 4 workers in 2 rounds/.test(finished[0].report) &&
      /Skipped by the workers, with their reasons \(1\):\n- a8\/in\/img-05\.png \(the picture would not open\)/.test(finished[0].report) && /Do not do these yourself: tell the user which ones were skipped and why/.test(finished[0].report) && !/INCOMPLETE/.test(finished[0].report),
      JSON.stringify(waits).slice(0, 700));
    const w1 = mock.log.find((e) => /^m\d+\.w\d+$/.test(e.who) && /# Your portion: 1 of 3/.test(String(e.messages[0].content))), brief1 = w1 ? w1.messages[0].content : '';       // not "the first request that came in": two workers start together
    check('a portion worker is told its portion, how to work and what the user asked, and is not told about a team, a board or the news',
      /\n# Your task\nFrom m\d+ “Portions”:/.test(brief1) && /# Your portion: 1 of 3 \(3 items\)/.test(brief1) && /- a8\/in\/img-01\.png\n- a8\/in\/img-02\.png\n- a8\/in\/img-03\.png/.test(brief1) &&
      /## The goal of the whole job\nEvery picture in a8\/in has a caption file next to it\./.test(brief1) && /# What the user asked, in their words[^\n]*\ncaption the pictures/.test(brief1) && !/# The team right now|# On the board|The work your piece belongs to/.test(brief1) &&
      /one of many workers on a job/.test(w1.sys) && !/news column|news_post|Report in at most 400 words/.test(w1.sys),
      brief1.slice(0, 900));
    check('a portion worker has the file tools and view_image, and no shell, no team tools, no way to start anyone',
      w1 && ['read', 'write', 'edit', 'glob', 'view_image'].every((n) => w1.tools.includes(n)) && !['shell', 'board_post', 'team_message', 'subagent_spawn', 'news_post', 'team_start', 'web_search', 'todo_write'].some((n) => w1.tools.includes(n)),
      JSON.stringify(w1 && w1.tools));
    const job = swarm.list().find((a) => a.name === 'Portions');
    check('in the tree the job is one manager that is done, with its few workers', job && job.status === 'done' && job.role === 'manager' && swarm.list().filter((a) => a.parent === job.id).length === 4, JSON.stringify(swarm.list().map((a) => [a.id, a.name, a.status])));

    // Validation: nothing starts for a call that cannot work.
    const bad = (extra) => swarm.call('main', 'team_portions', { ...CALL, ...extra });
    const noPlace = await bad({ output: 'result.txt' }), outside = await bad({ items: ['../elsewhere/*.png'] }), none = await bad({ items: ['a8/none/*.png'] }), noTask = await bad({ task: '' });
    const already = await bad({ items: ['a8/in/img-01.png', 'a8/in/img-03.png'] });
    check('a call that cannot work is refused before anything starts, and a job that is already done says so', /output must hold/.test(noPlace.error || '') && /outside the workspace/.test(outside.error || '') && /nothing matches a8\/none/.test(none.error || '') && /what one worker does/.test(noTask.error || '') &&
      already && already.all_done === true && already.items === 2, JSON.stringify([noPlace, outside, none, noTask, already]).slice(0, 600));
    // A folder as it is, holding pictures and a note: asked once what the items are, with what it holds; a glob (or the same call again) goes through.
    swarm.reset(); mock.reset(); mock.brain = () => ({ text: 'ok' });
    swarm.begin({ group: 'api', provider: 'mockA', id: 'lead-1', name: 'Lead' }, null, {}, null, 'caption the pictures');
    const mixed1 = await swarm.call('main', 'team_portions', { ...CALL, items: ['a8/in'], output: '{dir}/{stem}.cap' });
    const mixed2 = await swarm.call('main', 'team_portions', { ...CALL, items: ['a8/in'], output: '{dir}/{stem}.cap' });
    check('a bare folder with pictures and a note in it is asked about once, naming what it holds and a glob to use; the same call again goes through',
      /a8\/in holds 7 \.png, \d+ \.txt files, and every one would be an item/.test(mixed1.error || '') && /"a8\/in\/\*\*\/\*\.png"/.test(mixed1.error || '') && mixed2 && mixed2.job && mixed2.items > 8, JSON.stringify([mixed1, mixed2]).slice(0, 400));
    swarm.reset();

    // Many portions: the number at work stays at the limit, the finished ones do not pile up in the tree, and a lead that asks for one item per worker gets five.
    const many = Array.from({ length: 50 }, (_, i) => 'a8/many/f' + String(i + 1).padStart(2, '0') + '.png');
    fs.mkdirSync(path.join(ws, 'a8', 'many'), { recursive: true });
    for (const n of many) fs.writeFileSync(path.join(ws, n), 'x');
    swarm.reset(); mock.reset();
    let atOnce = 0, peak = 0;
    mock.brain = (r) => {
      if (r.who === 'lead') return r.step === 0 ? { calls: [c('team_portions', { ...CALL, items: ['a8/many'], per: 1, parallel: 3 })] } : waitLoop(r, 'Done.');
      const items = itemsOf(r);
      if (r.step === 0) { atOnce++; peak = Math.max(peak, atOnce); return { delay: 40, calls: items.map((it) => c('write', { path: out(it), content: 'x' })) }; }
      atOnce--;
      return { text: 'done ' + items.length + ' of ' + items.length };
    };
    const ev2 = await turn([{ role: 'user', content: 'caption the many' }], 'session-a8b');
    const job2 = swarm.list().find((a) => a.name === 'Portions');
    const outputs = many.filter((n) => file(out(n)) !== null).length;
    const raisedA8 = toolTexts('lead').map(json).find((x) => x && x.job);
    check('fifty items asked for one per worker: five each, ten workers, three at a time, all fifty done, only the last few finished workers in the tree, and the lead is told why',
      !errorOf(ev2) && outputs === 50 && peak <= 3 && peak >= 2 && workerIds().length === 10 && job2 && swarm.list().filter((a) => a.parent === job2.id).length <= 8 && raisedA8 && raisedA8.portions === 10 && raisedA8.items_per_worker === 5 && /raised from 1 to 5: a worker is a whole session/.test(raisedA8.raised || ''),
      errorOf(ev2) + ' | ' + JSON.stringify(raisedA8) + ' | outputs ' + outputs + ' peak ' + peak + ' workers ' + workerIds().length + ' | in tree ' + (job2 ? swarm.list().filter((a) => a.parent === job2.id).length : 'no job'));
    swarm.reset();
  }

  /* ---------- A9. the goal comes first: a change made before goal_set takes the request as its goal and asks for a sharper one; a plan that adds what was not asked for is asked about ---------- */
  console.log('\nA9. goal gate and drift guard');
  {
    const P = require('../app/harness/prompts.cjs');
    const names = (defs) => defs.map((d) => d.name);
    check('goal_set is the team lead\'s alone (it drives the drift guard), not the one agent\'s (a no-op there), a worker\'s, a manager\'s or plan mode\'s',
      names(harness.defsFor('main')).includes('goal_set') && !names(harness.defsFor('main', { solo: true })).includes('goal_set') && !names(harness.defsFor('main', { plan: true })).includes('goal_set') &&
      !names(harness.defsFor('worker')).includes('goal_set') && !names(harness.defsFor('manager', { delegate: true })).includes('goal_set') &&
      !names(harness.createSessionContext({ studio: 'base', root: ws }).defsFor('main', { solo: true, scoped: true })).includes('goal_set'));
    const soloCtx = harness.createSessionContext({ studio: 'base', root: ws });
    check('the one agent (no team) runs reads side by side as the swarm does, and writes, edits and commands one by one',
      ['read', 'grep', 'glob', 'list', 'web_search'].every((n) => soloCtx.parallel(n, { path: 'a.txt', pattern: 'x', query: 'x' }) === true) &&
      soloCtx.parallel('web_fetch', { url: 'https://example.com' }) === true && soloCtx.parallel('web_fetch', { url: 'https://example.com', save_as: 'x.html' }) === false &&
      ['write', 'edit', 'shell', 'apply_patch'].every((n) => soloCtx.parallel(n, { path: 'a.txt', command: 'ls' }) === false));
    check('the lead\'s prompt asks for goal_set with its own first change; the one agent\'s prompt no longer asks for a no-op call',
      !/goal_set/.test(P.SOLO) && /what you do yourself \(an edit, a command\) starts with goal_set, listed first in the same step/.test(P.TEAM) && /one shell command you run yourself after goal_set/.test(P.TEAM));
    const lead = { group: 'api', provider: 'mockA', id: 'lead-1', name: 'Lead' };
    const begin = (request, opts) => { swarm.reset(); mock.reset(); mock.brain = () => ({ text: 'ok' }); swarm.begin(lead, null, opts || {}, null, request); };
    process.env.ZENITH_GOAL_GATE = '1';
    try {
      begin('add a title to a9/a.txt');
      const firstWrite = await swarm.call('main', 'write', { path: 'a9/a.txt', content: 'x' });
      const shellToo = await swarm.call('main', 'shell', { command: 'echo hi' });
      const provisional = swarm.exportTeam().goal;
      const set = await swarm.call('main', 'goal_set', { goal: 'a9/a.txt has a title line.', success_when: ['the first line of a9/a.txt is the title'] });
      const written = await swarm.call('main', 'write', { path: 'a9/a.txt', content: 'Title\n' });
      const noteOf = (r) => JSON.stringify(r || '');
      check('a lead that writes before setting a goal is never sent back (a refused write is a round and its output lost): the request becomes the goal for now, the result asks for goal_set once, and goal_set then sharpens it',
        !(firstWrite && firstWrite.error) && /call goal_set with the goal/.test(noteOf(firstWrite)) && !/call goal_set with the goal/.test(noteOf(shellToo)) && !(shellToo && shellToo.error) && provisional === 'add a title to a9/a.txt' &&
        /^Goal set: a9\/a\.txt has a title line\./.test(String(set)) && /1\. the first line of a9\/a\.txt is the title/.test(String(set)) && !(written && written.error) && file('a9/a.txt') === 'Title\n' && swarm.exportTeam().goal === 'a9/a.txt has a title line.' && swarm.exportTeam().success.length === 1,
        JSON.stringify([firstWrite, shellToo, provisional, set, written, swarm.exportTeam().goal]));
      // a new request is a new job: the goal of the last turn does not carry over
      begin('now change a9/b.txt');
      await swarm.call('main', 'goal_set', { goal: 'a9/b.txt is changed.' });
      swarm.begin(lead, null, {}, null, 'and another thing');
      const again = await swarm.call('main', 'write', { path: 'a9/b.txt', content: '4' });
      check('a new turn needs its own goal: the old one is gone and the new request stands in', !(again && again.error) && /call goal_set with the goal/.test(noteOf(again)) && swarm.exportTeam().goal === 'and another thing', JSON.stringify([again, swarm.exportTeam().goal]));
      // team_start and team_portions carry their own goal; a /goal run has its objective; reading and plan mode are never held back
      begin('make the part', {});
      const tsGoal = await swarm.call('main', 'team_start', { goal: 'A part a9/part.js defines COLOR.', plan: 'One part.', managers: [{ preset: 'logic', name: 'Part', task: 'Write a9/part.js.', done_when: ['a9/part.js exists'], files: ['a9/part.js'] }] });
      const spawnAfter = await swarm.call('main', 'subagent_spawn', { preset: 'tidy', name: 'Side', task: 'Tidy a9/.', files: ['a9/side/'] });
      check('team_start with a goal is the goal: a manager started after it is not held back', tsGoal && tsGoal.blueprint && !/call goal_set with the goal/.test(JSON.stringify(spawnAfter || '')), JSON.stringify([tsGoal, spawnAfter]).slice(0, 400));
      begin('look at a9/b.txt');
      const read = await swarm.call('main', 'read', { path: 'a9/b.txt' });
      const readNoted = /call goal_set with the goal/.test(JSON.stringify(read || ''));
      begin('anything', { goal: true });
      const goalRun = await swarm.call('main', 'write', { path: 'a9/c.txt', content: 'x' });
      check('reading is free, and a /goal run (its objective is the goal) is not asked for one', !readNoted && !(goalRun && goalRun.error) && !/call goal_set with the goal/.test(JSON.stringify(goalRun || '')), JSON.stringify([read, goalRun]));

      // the drift guard: a manager of the lead's own making that is a contract, a ledger, a rulebook... when nobody asked for one
      begin('tag the whole dataset in a9/ and give each agent a portion');
      const tag = { goal: 'Every picture in a9/ has its caption.', plan: 'Tag.', managers: [{ name: 'Tag Contract', task: 'Write the tag contract every tagger follows.', done_when: ['TAG-CONTRACT.md exists'], files: ['a9/TAG-CONTRACT.md'] }, { preset: 'logic', name: 'Taggers', task: 'Tag.', done_when: ['captions exist'], files: ['a9/out/'] }] };
      const asked1 = await swarm.call('main', 'team_start', tag);
      const nothing = swarm.list().length;
      const asked2 = await swarm.call('main', 'team_start', tag);
      check('a plan with a "Tag Contract" nobody asked for is sent back once, with the user\'s words and nothing started; the same call again goes through',
        /“Tag Contract” \(contract\) looks like work the user did not ask for/.test(asked1.error || '') && /tag the whole dataset in a9\/ and give each agent a portion/.test(asked1.error || '') && nothing === 0 && asked2 && asked2.blueprint && swarm.list().length === 2,
        JSON.stringify([asked1, asked2]).slice(0, 500));
      begin('write the contract for the new API in a9/api.md');
      const wanted = await swarm.call('main', 'team_start', { goal: 'a9/api.md holds the contract.', plan: 'One part.', managers: [{ name: 'API Contract', task: 'Write the contract in a9/api.md.', done_when: ['a9/api.md exists'], files: ['a9/api.md'] }] });
      check('the same word is fine when the user used it, and a preset manager (Composition has a contract by design) is never asked about', wanted && wanted.blueprint, JSON.stringify(wanted).slice(0, 300));
      // once the job of the turn is over, a new goal (a review, a second pass nobody asked for) is asked about once
      begin('make the part');
      const first = await swarm.call('main', 'team_start', { goal: 'A part a9/p2.js defines SIZE.', plan: 'One part.', managers: [{ preset: 'logic', name: 'Part two', task: 'Write a9/p2.js.', done_when: ['a9/p2.js exists'], files: ['a9/p2.js'] }] });
      for (let i = 0; i < 100 && swarm.runningChildren('main').length; i++) await sleep(50);
      const second = { goal: 'Every part is reviewed a second time and improved.', plan: 'Review.', managers: [{ preset: 'kritik', name: 'Second look', task: 'Review a9/p2.js again.', done_when: ['a review exists'], files: ['a9/review.md'] }] };
      const over1 = await swarm.call('main', 'team_start', second);
      const over2 = await swarm.call('main', 'team_start', second);
      check('when the job of the turn is over, a lead that replaces its goal (a review nobody asked for) is sent back once, with the user\'s words; the same call again goes through',
        first && first.blueprint && /the job of this turn is over, and this call gives it a new goal/.test(over1.error || '') && /The user asked: make the part/.test(over1.error || '') && over2 && over2.blueprint, JSON.stringify([over1, over2]).slice(0, 500));
      begin('tag the dataset');
      await swarm.call('main', 'goal_set', { goal: 'The dataset is tagged.' });
      const spawned1 = await swarm.call('main', 'subagent_spawn', { name: 'Ledger keeper', task: 'Keep a ledger of every tag.', done_when: ['ledger.tsv exists'], files: ['a9/ledger.tsv'] });
      const spawned2 = await swarm.call('main', 'subagent_spawn', { name: 'Ledger keeper', task: 'Keep a ledger of every tag.', done_when: ['ledger.tsv exists'], files: ['a9/ledger.tsv'] });
      check('a manager started later is asked about the same way, once', /looks like work the user did not ask for/.test(spawned1.error || '') && spawned2 && spawned2.id, JSON.stringify([spawned1, spawned2]).slice(0, 300));
    } finally { process.env.ZENITH_GOAL_GATE = '0'; swarm.reset(); }
  }

  /* ---------- A10. the plan check: a cheap model holds the plan against the request beside the work; it never stands in front of it ---------- */
  console.log('\nA10. plan check');
  {
    const P = require('../app/harness/prompts.cjs');
    check('the judge is told what an extra manager is (a contract, ledger, rulebook, tool, report, redo) and what is not (what builds, researches, designs, assembles or checks what was asked), and answers as JSON',
      /"extra":\[/.test(P.PLAN_JUDGE) && /a contract, ledger, rulebook/.test(P.PLAN_JUDGE) && /checks that result against the request/.test(P.PLAN_JUDGE) && /When in doubt, it is not extra/.test(P.PLAN_JUDGE));
    const lead = { group: 'api', provider: 'mockA', id: 'lead-1', name: 'Lead' };
    let judged = 0, answer = () => ({ text: '{"extra":[]}' });
    const begin = (request) => { swarm.reset(); mock.reset(); judged = 0; mock.brain = (r) => { if (/hold a plan against a request/.test(r.sys)) { judged++; return answer(r); } return { text: 'ok' }; }; swarm.begin(lead, null, {}, null, request); };
    const plan = { goal: 'Every picture in a10/ has its caption.', plan: 'Tag.', managers: [{ preset: 'logic', name: 'Taggers', task: 'Tag every picture in a10/.', done_when: ['captions exist'], files: ['a10/out/'] }, { preset: 'research', name: 'Tag Research', task: 'Research the best tagging vocabulary on the web.', done_when: ['notes exist'], files: ['a10/notes/'] }] };
    process.env.ZENITH_PLAN_CHECK = '1';
    try {
      const statusOf = (name) => (swarm.list().find((x) => x.name === name) || {}).status;
      begin('tag the pictures in a10/');
      answer = () => ({ delay: 400, text: 'Here you go: {"extra":[{"name":"Tag Research","why":"nobody asked for research on tagging"},{"name":"Nobody","why":"not in the plan"}]}' });
      mock.brain = (r) => { if (/hold a plan against a request/.test(r.sys)) { judged++; return answer(r); } return { delay: 3000, text: 'ok' }; };
      const t0 = Date.now(), started = await swarm.call('main', 'team_start', plan), took = Date.now() - t0;
      const atOnce = swarm.list().length;
      await swarm.planChecksSettled();
      const leadNote = swarm.takeInbox().join('\n');
      check('the plan check never stands in front of the work: the team starts at once, and a manager the judge finds extra is stopped with the reason, the user\'s words reaching the lead',
        started && started.blueprint && atOnce === 2 && took < 350 && judged === 1 && statusOf('Tag Research') === 'stopped' && statusOf('Taggers') !== 'stopped' &&
        /held the plan against what the user asked \(tag the pictures in a10\/\) and stopped “Tag Research” \(nobody asked for research on tagging\)/.test(leadNote) && !/Nobody/.test(leadNote),
        JSON.stringify({ took, atOnce, judged, statuses: swarm.list().map((x) => [x.name, x.status]), leadNote }).slice(0, 600));
      begin('tag the pictures in a10/');
      answer = () => ({ text: '{"extra":[]}' });
      const fine = await swarm.call('main', 'team_start', plan); await swarm.planChecksSettled();
      check('a plan the judge finds nothing in goes ahead untouched', fine && fine.blueprint && judged === 1 && swarm.list().every((x) => x.status !== 'stopped'), JSON.stringify(fine).slice(0, 300));
      begin('tag the pictures in a10/');
      answer = () => ({ text: 'I think it is fine, no JSON here' });
      const garbage = await swarm.call('main', 'team_start', plan); await swarm.planChecksSettled();
      const garbageOk = swarm.list().every((x) => x.status !== 'stopped');
      begin('tag the pictures in a10/');
      answer = () => ({ status: 500, message: 'judge down' });
      const down = await swarm.call('main', 'team_start', plan); await swarm.planChecksSettled();
      check('an answer that is not what was asked for, or no answer at all, never stands in the way: the plan goes ahead', garbage && garbage.blueprint && garbageOk && down && down.blueprint && swarm.list().every((x) => x.status !== 'stopped'), JSON.stringify([garbage, down]).slice(0, 300));
      process.env.ZENITH_PLAN_CHECK = '0';
      begin('tag the pictures in a10/');
      answer = () => ({ text: '{"extra":[{"name":"Tag Research","why":"x"}]}' });
      const off = await swarm.call('main', 'team_start', plan); await swarm.planChecksSettled();
      check('with the check switched off no judge is asked', off && off.blueprint && judged === 0, JSON.stringify(off).slice(0, 200) + ' judged ' + judged);
      process.env.ZENITH_PLAN_CHECK = '1';
      begin('tag the pictures in a10/');
      mock.brain = (r) => { if (/hold a plan against a request/.test(r.sys)) { judged++; return answer(r); } return { delay: 3000, text: 'ok' }; };
      await swarm.call('main', 'goal_set', { goal: 'The pictures are tagged.' });
      answer = () => ({ text: '{"extra":[{"name":"Notes keeper","why":"a report nobody asked for"}]}' });
      const sp1 = await swarm.call('main', 'subagent_spawn', { name: 'Notes keeper', task: 'Keep notes about the tagging.', done_when: ['notes exist'], files: ['a10/n/'] });
      await swarm.planChecksSettled();
      check('a manager the lead starts later is held against the request the same way, beside its start', sp1 && sp1.id && statusOf('Notes keeper') === 'stopped' && /stopped “Notes keeper”/.test(swarm.takeInbox().join('\n')), JSON.stringify([sp1, swarm.list().map((x) => [x.name, x.status])]).slice(0, 300));
    } finally { process.env.ZENITH_PLAN_CHECK = '0'; swarm.reset(); }
  }

  /* ---------- A11. an agent starts knowing what is in the workspace; the queue wait of a request is counted ---------- */
  console.log('\nA11. workspace map in the first message');
  {
    const lead = { group: 'api', provider: 'mockA', id: 'lead-1', name: 'Lead' };
    harness.setRoot(ws);
    fs.mkdirSync(path.join(ws, 'a11', 'src'), { recursive: true });
    fs.writeFileSync(path.join(ws, 'a11', 'README.md'), 'x');
    fs.writeFileSync(path.join(ws, 'a11', 'src', 'engine.js'), 'x');
    require('../app/workspace-map.cjs').forget();
    swarm.reset(); mock.reset();
    mock.brain = () => ({ text: 'done' });
    swarm.begin(lead, null, {}, null, 'build the a11 thing');
    await swarm.call('main', 'goal_set', { goal: 'The a11 thing exists.' });
    const started = await swarm.call('main', 'subagent_spawn', { name: 'Mapper', task: 'Look around.', done_when: ['looked'], files: ['a11/out/'] });
    for (let i = 0; i < 100 && !mock.log.some((e) => e.who === (started && started.id)); i++) await sleep(50);      // (the first wait beside one lane comes back at once)
    const first = mock.log.find((e) => e.who === (started && started.id));
    const brief = first ? String(first.messages[0].content) : '';
    check('the first message of an agent holds a short map of the workspace: the folders of the job, their files, and no need to list first',
      /# The workspace right now \(read what you need; no need to list it first\)/.test(brief) && /^a11\/ — README\.md, src\/$/m.test(brief) && /^a11\/src\/ — engine\.js$/m.test(brief),
      JSON.stringify(started).slice(0, 200) + ' | ' + brief.slice(0, 700));
    check('the usage of a request carries how long it waited for its slot, and the figures of the whole turn tell how many waited',
      swarm.usage().queue && typeof swarm.usage().queue.requests === 'number' && swarm.usage().steps.every((s) => s.wait === 0 || s.wait > 0), JSON.stringify(swarm.usage().queue));
    swarm.reset();
  }

  /* ---------- A12. a manager that publishes while it works (the Design Manager) starts those that need it at that moment ---------- */
  console.log('\nA12. early publish');
  {
    swarm.reset(); mock.reset();
    const TOKENS = 'TOKENS: --ink #1b1b1b; --paper #f4efe6; class .hero is the first screen.';
    let lookWhenPagesStarted = '';
    mock.brain = (r) => {
      if (r.who === 'lead') {
        if (r.step === 0) return { calls: [c('team_start', { plan: 'A small page.', managers: [
          { preset: 'design', name: 'Look', task: 'Decide the look.', files: ['style.css'] },
          { preset: 'composition', name: 'Pages', task: 'Build the page.', files: ['index.html'], needs: ['Look'] },
        ] })] };
        return waitLoop(r, 'Page ready.');
      }
      if (r.name === 'Look') {
        if (r.step === 0) return { calls: [c('blueprint_write', { text: TOKENS })] };
        return { delay: 900, text: 'Look done, polished after it was published.' };
      }
      if (r.name === 'Pages') {
        if (!lookWhenPagesStarted) { const l = swarm.list().find((x) => x.name === 'Look'); lookWhenPagesStarted = l ? l.status : '?'; }
        return { text: 'Page built with the tokens.' };
      }
      return { text: 'unexpected agent ' + r.name };
    };
    const evA12 = await turn([{ role: 'user', content: 'make a small page' }], 'session-a12');
    const [look, pages] = ['Look', 'Pages'].map(idOf);
    const pagesBrief = String((mock.log.find((e) => e.who === pages) || { messages: [{ content: '' }] }).messages[0].content);
    check('the turn ends without an error and everyone is done', !errorOf(evA12) && swarm.list().length === 2 && swarm.list().every((a) => a.status === 'done'), errorOf(evA12) + ' ' + statuses());
    check('the Design Manager has the blueprint tool, and what it publishes starts the manager that needs it while the design manager is still at work',
      lookWhenPagesStarted === 'working' && toolTexts(look).some((t) => /Published as part of blueprint v\d+\. Started: .*Pages/.test(t)), lookWhenPagesStarted + ' | ' + toolTexts(look).join(' | ').slice(0, 300));
    check('the contract is in the brief of that manager, under its own heading, and does not replace a structure',
      pagesBrief.includes(TOKENS) && /## Design Manager contract \(by m1 “Look”\)/.test(pagesBrief) && !/Structure and contract \(by m1/.test(pagesBrief), pagesBrief.slice(0, 900));
    swarm.reset();

    // A manager that others wait for and that keeps polishing instead of publishing is told so, with the names of those waiting, once its time is over.
    process.env.ZENITH_PUBLISH_NUDGE_MS = '150';
    try {
      mock.reset();
      let pagesStartedAt = 0;
      mock.brain = (r) => {
        if (r.who === 'lead') {
          if (r.step === 0) return { calls: [c('team_start', { plan: 'A small page.', managers: [
            { preset: 'design', name: 'Look', task: 'Decide the look.', files: ['style.css'] },
            { preset: 'composition', name: 'Pages', task: 'Build the page.', files: ['index.html'], needs: ['Look'] },
          ] })] };
          return waitLoop(r, 'Page ready.');
        }
        if (r.name === 'Look') {
          if (/is waiting for your contract/.test(r.last)) return { calls: [c('blueprint_write', { text: TOKENS })] };
          if (r.step >= 8) return { text: 'Look done.' };
          return { delay: 120, calls: [c('write', { path: 'a12/notes.md', content: 'polishing ' + r.step + '\n' })] };
        }
        if (r.name === 'Pages') { if (!pagesStartedAt) pagesStartedAt = Date.now(); return { text: 'Page built.' }; }
        return { text: 'unexpected agent ' + r.name };
      };
      const evNudge = await turn([{ role: 'user', content: 'make a small page again' }], 'session-a12b');
      const look2 = idOf('Look');
      const toldLook = heard(mock.log, look2);
      const noteAt = mock.log.find((e) => e.who === look2 && /is waiting for your contract/.test(String((e.messages[e.messages.length - 1] || {}).content || '')));      // the request that carried the note
      check('a manager that keeps polishing while another waits for its contract is told who waits and what to do, once, within a few steps of its time being over, and publishes then: the waiting manager starts at that moment',
        !errorOf(evNudge) && /m2 “Pages” is waiting for your contract\. What you have is enough to start on: publish it now with blueprint_write/.test(toldLook) && (toldLook.match(/is waiting for your contract/g) || []).length === 1 && noteAt && noteAt.step <= 3 && pagesStartedAt > 0,
        errorOf(evNudge) + ' | note at step ' + (noteAt && noteAt.step) + ' | ' + toldLook.slice(-400));
    } finally { delete process.env.ZENITH_PUBLISH_NUDGE_MS; swarm.reset(); }
  }

  /* ---------- A13. agents that end together are read in one wait ---------- */
  console.log('\nA13. agents that end together wake the lead once');
  swarm.reset(); mock.reset();
  mock.brain = (r) => {
    if (r.who === 'lead') {
      if (r.step === 0) return { calls: [c('team_start', { plan: 'Two short notes.', managers: [
        { preset: 'writing', name: 'Note A', task: 'Write note A.', files: ['a13/a.md'] },
        { preset: 'writing', name: 'Note B', task: 'Write note B.', files: ['a13/b.md'] },
      ] })] };
      return waitLoop(r, 'Both notes are written.');
    }
    if (r.name === 'Note A') return { delay: 100, text: 'NOTE-A is written.' };
    if (r.name === 'Note B') return { delay: 400, text: 'NOTE-B is written.' };
    return { text: 'unexpected agent ' + r.who + ' ' + r.name };
  };
  const ev13 = await turn([{ role: 'user', content: 'write two short notes' }], 'session-a13');
  const waits13 = mock.log.filter((e) => e.who === 'lead' && (e.reply.calls || []).some((x) => x.name === 'subagent_wait'));
  const woke13 = mock.log.filter((e) => e.who === 'lead').pop();
  check('two managers that end 300 ms apart reach the lead in one wait, not one round each',
    !errorOf(ev13) && waits13.length === 1 && woke13 && /NOTE-A is written/.test(JSON.stringify(woke13.messages.slice(-1))) && /NOTE-B is written/.test(JSON.stringify(woke13.messages.slice(-1))),
    errorOf(ev13) + ' | waits ' + waits13.length + ' | ' + (woke13 ? JSON.stringify(woke13.messages.slice(-1)).slice(0, 400) : ''));
  swarm.reset();

  /* ---------- B. structure first: composition publishes, builders start, composition assembles ---------- */
  console.log('\nB. structure first, then builders, then assembly');
  swarm.reset(); mock.reset();
  const CONTRACT = 'CONTRACT: App.World.init(scene) in src/world.js; App.Rules.update(dt) in src/rules.js. Ground at y = 0; sizes in src/shared.js.';
  mock.brain = (r) => {
    if (r.who === 'lead') {
      if (r.step === 0) return { calls: [c('team_start', { plan: 'A small 3D game, index.html from disk.', managers: [
        { preset: 'composition', name: 'Structure', task: 'Lay out the game and assemble it.', files: ['index.html', 'src/shared.js', 'src/main.js'] },
        { preset: 'build3d', name: 'World', task: 'Build the world.', files: ['src/world.js'], needs: ['Structure'] },
        { preset: 'logic', name: 'Rules', task: 'Build the rules.', files: ['src/rules.js'], needs: ['composition'] },
        { preset: 'kritik', name: 'Check', task: 'Test the game.', needs: ['Structure'] },
      ] })] };
      return waitLoop(r, 'The game is ready.');
    }
    switch (r.name) {
      case 'Structure':
        if (r.step === 0) return { delay: 300, calls: [c('write', { path: 'src/shared.js', content: 'window.App = { SIZE: 10 };\n' }), c('blueprint_write', { text: CONTRACT, shared: ['src/shared.js'] })] };
        if (/m2 “World”.*has finished the part it built into your structure/.test(r.last)) return { calls: [c('edit', { path: 'src/shared.js', old_string: 'SIZE: 10', new_string: 'SIZE: 20' })] };
        if (/^Edited src\/shared\.js/.test(r.last)) return { text: 'Fitted the world in.' };
        if (/m3 “Rules”.*has finished the part it built into your structure/.test(r.last)) return { text: 'Assembled all: index.html starts.' };
        return { text: 'Structure published; wiring written.' };
      case 'World':
        if (r.step === 0) return { calls: [c('read', { path: 'src/shared.js' })] };
        if (r.step === 1) return { calls: [c('write', { path: 'src/shared.js', content: 'hijacked' }), c('write', { path: 'src/rules.js', content: 'mine now' }), c('write', { path: 'src/world.js', content: '// world\n' })] };
        return { text: 'World built: App.World.init(scene).' };
      case 'Rules':
        if (r.step === 0) return { calls: [c('read', { path: 'src/shared.js' })] };
        if (r.step === 1) return { delay: 1100, calls: [c('write', { path: 'src/rules.js', content: '// rules\n' })] };
        return { text: 'Rules built: App.Rules.update(dt).' };
      case 'Check': return { text: 'Verdict: fit to hand over.' };
      default: return { text: 'unexpected agent ' + r.who + ' ' + r.name };
    }
  };
  const evB = await turn([{ role: 'user', content: 'build me a small 3d game' }], 'session-b');
  const [st, world, rules, chk2] = ['Structure', 'World', 'Rules', 'Check'].map(idOf);
  const published = (mock.log.find((e) => e.who === st && e.step === 1) || {}).t || 0;
  check('the turn ends without an error and everyone is done', !errorOf(evB) && swarm.list().length === 4 && swarm.list().every((a) => a.status === 'done'), errorOf(evB) + ' ' + statuses());
  check('the builders start the moment the structure is published, not before', firstAt(world) >= published - 60 && firstAt(rules) >= published - 60 && firstAt(world) - firstAt(st) >= 250, [firstAt(st), published, firstAt(world), firstAt(rules)].join(','));
  const worldBrief = first(mock.log, world);
  check('their brief carries the published contract and names the shared file', worldBrief.includes(CONTRACT) && /Structure and contract \(by m1 “Structure”\)/.test(worldBrief) && /src\/shared\.js \(m1\)/.test(worldBrief) && /Has published the structure you build into/.test(worldBrief), worldBrief.slice(0, 900));
  check('a builder cannot change the shared file', toolTexts(world).some((t) => /shared file of the blueprint, kept by m1 “Structure”/.test(t)) && !/hijacked/.test(file('src/shared.js')), file('src/shared.js'));
  check('nor a file another agent owns', toolTexts(world).some((t) => /belongs to m3 “Rules”/.test(t)) && file('src/rules.js') === '// rules\n', file('src/rules.js'));
  check('the composition manager is given each builder\'s report as it finishes and assembles', /m2 “World”, 3D Build Manager, has finished the part/.test(heard(mock.log, st)) && /World built: App\.World\.init/.test(heard(mock.log, st)) && /m3 “Rules”/.test(heard(mock.log, st)) && /Assembled all/.test((swarm.list().find((a) => a.id === st) || {}).report), heard(mock.log, st).slice(-600));
  check('a builder that read the shared file is told when it changes', /m1 “Structure” changed src\/shared\.js, which you have read/.test(heard(mock.log, rules)) && /SIZE: 20/.test(file('src/shared.js')), heard(mock.log, rules).slice(-400));
  check('kritik waits for the assembled result, not for the structure', firstAt(chk2) > (mock.log.filter((e) => e.who === st).pop() || {}).t - 1 && /Assembled all/.test(first(mock.log, chk2)), first(mock.log, chk2).slice(0, 500));

  /* ---------- C. the kick-off refuses what cannot work, and nothing half starts ---------- */
  console.log('\nC. kick-off checks');
  swarm.reset(); mock.reset();
  harness.setRoot(ws);
  const ctlC = new AbortController();
  swarm.begin(LEAD, null, {}, ctlC.signal, 'checks');
  const circle = await swarm.call('main', 'team_start', { plan: 'p', managers: [{ preset: 'design', name: 'One', task: 't', needs: ['Two'] }, { preset: 'logic', name: 'Two', task: 't', needs: ['One'] }] });
  const noPreset = await swarm.call('main', 'team_start', { plan: 'p', managers: [{ preset: 'wizard', name: 'One', task: 't' }] });
  const noSkill = await swarm.call('main', 'team_start', { plan: 'p', managers: [{ preset: 'design', name: 'One', task: 't', skills: ['telepathy'] }] });
  const noNeed = await swarm.call('main', 'team_start', { plan: 'p', managers: [{ preset: 'design', name: 'One', task: 't', needs: ['Nobody'] }] });
  check('a circle of needs, an unknown preset, skill or need are refused and nothing starts',
    /circle/.test(circle.error || '') && /Unknown preset "wizard"/.test(noPreset.error || '') && /Unknown skill telepathy/.test(noSkill.error || '') && /needs "Nobody"/.test(noNeed.error || '') && swarm.list().length === 0,
    JSON.stringify([circle, noPreset, noSkill, noNeed]).slice(0, 600) + ' ' + statuses());
  // A structure-setting manager that never publishes must not leave its builders queued for ever.
  mock.brain = (r) => (r.name === 'Quiet' ? (/has finished the part/.test(r.last) ? { text: 'Assembled.' } : { delay: 200, text: 'The structure: everything goes into src/x.js.' }) : { text: 'Built into src/x.js.' });
  await swarm.call('main', 'team_start', { plan: 'p2', managers: [{ preset: 'composition', name: 'Quiet', task: 'Lay it out.' }, { preset: 'logic', name: 'Builder', task: 'Build it.', needs: ['Quiet'] }] });
  for (let i = 0; i < 60 && swarm.list().some((a) => a.status === 'working' || a.status === 'queued'); i++) await sleep(100);
  check('a structure that was never published is released when its author\'s turn ends', swarm.list().length === 2 && swarm.list().every((a) => a.status === 'done') && /The structure: everything goes into src\/x\.js/.test(first(mock.log, idOf('Builder'))), statuses());
  swarm.end();

  /* ---------- C2. presets are an offer: own managers, sensible order without needs, waiting for a teammate ---------- */
  console.log('\nC2. own managers, default order, waiting for a teammate');
  swarm.reset(); mock.reset();
  mock.brain = (r) => {
    if (r.who === 'lead') {
      if (r.step === 0) return { calls: [c('team_start', { plan: 'A page with sound.', managers: [
        { preset: 'idea', name: 'Idea', task: 'Find the concept.' },
        { preset: 'research', name: 'Facts', task: 'Collect the facts.' },
        { preset: 'design', name: 'Look', task: 'Design it.' },
        { preset: 'composition', name: 'Page', task: 'Compose the page.' },                                   // no needs given
        { name: 'Sounds', role: 'sound manager', task: 'Make three short sounds with the Web Audio API: generate tones, no files.', done_when: ['three tones play without a sound file'], skills: ['web-games'] },   // no preset
        { preset: 'kritik', name: 'Check', task: 'Test it.' },
      ] })] };
      return waitLoop(r, 'Page ready.');
    }
    switch (r.name) {
      case 'Idea': return { delay: 200, text: 'CONCEPT-X.' };
      case 'Look': return { delay: 400, text: 'LOOK-X.' };
      case 'Facts': return { delay: 1300, text: 'FACTS-X: 47 species.' };
      case 'Page': return r.step === 0 ? { calls: [c('team_wait', { for: 'Facts' })] } : { text: 'Page composed with ' + (r.messages.some((m) => m.role === 'tool' && /47 species/.test(m.content)) ? 'the facts' : 'NO FACTS: ' + r.last.slice(0, 80)) + '.' };
      case 'Sounds': return { text: 'Three sounds made.' };
      case 'Check': return { text: 'Verdict: fit.' };
      default: return { text: 'unexpected agent ' + r.who + ' ' + r.name };
    }
  };
  const evC2 = await turn([{ role: 'user', content: 'make a page with sound' }], 'session-c2');
  const kick2 = json(toolTexts('lead')[0]);
  const [pg, snd, fx] = ['Page', 'Sounds', 'Facts'].map(idOf);
  const factsDone = firstAt(fx) + 1300;        // the facts take 1.3 s from their start
  check('the turn ends without an error and everyone is done', !errorOf(evC2) && swarm.list().length === 6 && swarm.list().every((a) => a.status === 'done'), errorOf(evC2) + ' ' + statuses());
  check('a manager without a preset works: its own role, the skills the lead gave it, started at once', kick2 && kick2.managers[4].status === 'working' && kick2.managers[4].preset === 'Sound manager' && /the Sound manager on a team/.test(sysOf(snd)) && /## Skill: Browser games/.test(sysOf(snd)) && /# Your workers/.test(sysOf(snd)), JSON.stringify(kick2 && kick2.managers[4]) + sysOf(snd).slice(0, 200));
  check('without needs from the lead, composition waits for concept and design, not for the facts', kick2 && /starts when m1 “Idea” and m3 “Look” are ready/.test(kick2.managers[3].status) && firstAt(pg) < factsDone && /CONCEPT-X/.test(first(mock.log, pg)) && /LOOK-X/.test(first(mock.log, pg)) && !/FACTS-X/.test(first(mock.log, pg)), JSON.stringify(kick2 && kick2.managers[3]) + ' ' + firstAt(pg) + ' ' + factsDone);
  check('team_wait hands an agent a teammate\'s result the moment it is in', /Page composed with the facts/.test((swarm.list().find((a) => a.id === pg) || {}).report), (swarm.list().find((a) => a.id === pg) || {}).report);

  /* ---------- D. building is not the lead's job ---------- */
  console.log('\nD. the lead is held back from building');
  swarm.reset(); mock.reset();
  const bigFile = Array.from({ length: 90 }, (_, i) => 'line ' + i).join('\n');
  mock.brain = (r) => (r.step === 0 ? { calls: [c('write', { path: 'big.html', content: bigFile })] } : { text: 'Understood.' });
  await turn([{ role: 'user', content: 'make a page' }], 'session-d');
  check('a sizeable new file written by the lead before any team is held back once', toolTexts('lead').some((t) => /this is building, and you are the lead/.test(t)) && file('big.html') === null, toolTexts('lead').join(' | ').slice(0, 300));

  /* ---------- E. resilience: a silent request, a broken stream, a cut-off tool call ---------- */
  console.log('\nE. resilience');
  swarm.reset(); mock.reset();
  mock.brain = (r) => {
    if (r.step === 0) return r.attempt === 1 ? { hang: true } : { calls: [c('write', { path: 'notes/a.txt', content: 'one\n' })] };
    if (r.step === 1) return r.attempt === 1 ? { breakStream: true } : { finish: 'length', calls: [{ name: 'write', raw: '{"path": "notes/long.txt", "content": "this was cut o' }] };
    if (r.step === 2) return /cut off/.test(r.last) ? { calls: [c('write', { path: 'notes/long.txt', content: 'part 1\n' }), c('write', { path: 'notes/long.txt', content: 'part 2\n', append: true })] } : { text: 'UNEXPECTED ' + r.last };
    return { text: 'Resilience ok.' };
  };
  t0 = Date.now();
  const evE = await turn([{ role: 'user', content: 'write the notes' }], 'session-e');
  check('the turn survives a silent request and a broken stream', !errorOf(evE) && file('notes/a.txt') === 'one\n', errorOf(evE) || file('notes/a.txt'));
  check('the silent request was cut off after the idle limit, not waited out', Date.now() - t0 < 9000 && evE.some((e) => e.type === 'step' && /Retrying/.test(e.text)), Date.now() - t0);
  check('a tool call cut off at the length limit is explained and redone in pieces', file('notes/long.txt') === 'part 1\npart 2\n', file('notes/long.txt'));

  /* ---------- F. the lead remembers its own work across turns ---------- */
  console.log('\nF. memory across turns');
  swarm.reset(); mock.reset();
  mock.brain = (r) => {
    const users = r.messages.filter((m) => m.role === 'user').length;
    if (users === 1) return r.step === 0 ? { calls: [c('read', { path: 'notes/a.txt' })] } : { text: 'It says one.' };
    return { text: 'Still one.' };
  };
  const h1 = [{ role: 'user', content: 'what is in notes/a.txt?' }];
  await turn(h1, 'session-f');
  const h2 = [...h1, { role: 'assistant', content: 'It says one.' }, { role: 'user', content: 'and now?' }];
  await turn(h2, 'session-f');
  const second = mock.log[mock.log.length - 1];
  check('the next turn carries the earlier tool calls and results', second.messages.some((m) => m.role === 'tool' && /one/.test(m.content)) && second.messages.filter((m) => m.role === 'user').length === 2, JSON.stringify(second.messages.map((m) => m.role)));
  await turn(h2, 'session-f-other');
  const other = mock.log[mock.log.length - 1];
  check('a chat without that memory starts from the plain conversation', !other.messages.some((m) => m.role === 'tool') && other.messages.length === 3, JSON.stringify(other.messages.map((m) => m.role)));
  const lastUserOf = (entry) => { const u = entry.messages.filter((m) => m.role === 'user'); return u.length ? String(u[u.length - 1].content) : ''; };
  check('a continuation of a turn that finished carries no break-off note', !/stopped before it was finished|not in this conversation/.test(lastUserOf(second)), lastUserOf(second).slice(0, 200));

  // a history just under the size that is summed up (416K), but over the old 400K keep limit, is still kept
  swarm.reset(); mock.reset();
  mock.brain = (r) => {
    const users = r.messages.filter((m) => m.role === 'user').length;
    if (users === 1) return r.step === 0 ? { calls: [c('read', { path: 'notes/a.txt' })] } : { text: 'It says one.' };
    return { text: 'Still one.' };
  };
  const big1 = [{ role: 'user', content: 'what is in notes/a.txt? ' + 'context '.repeat(50600) }];
  await turn(big1, 'session-f-big');
  await turn([...big1, { role: 'assistant', content: 'It says one.' }, { role: 'user', content: 'and now?' }], 'session-f-big');
  const bigSecond = mock.log[mock.log.length - 1];
  check('a history of 405K characters is kept for the next turn: its tool results are there and no break-off note',
    bigSecond.messages.some((m) => m.role === 'tool' && /one/.test(m.content)) && !/not in this conversation|only part of your earlier work/.test(lastUserOf(bigSecond)),
    JSON.stringify(bigSecond.messages.map((m) => m.role)) + ' ' + lastUserOf(bigSecond).slice(0, 160));

  /* ---------- F2. a turn that breaks off: "continue" still knows the task, the lead is told what happened and what the team did meanwhile ---------- */
  console.log('\nF2. a turn that breaks off');
  swarm.reset(); mock.reset();
  mock.brain = (r) => {
    if (r.who === 'lead') {
      const users = r.messages.filter((m) => m.role === 'user').length;
      if (users === 1) return r.step === 0
        ? { calls: [c('team_start', { plan: 'One part.\nRe-plan when: a check fails twice.', managers: [{ preset: 'logic', name: 'Seahorse part', task: 'Build the seahorse part.', done_when: ['the part exists'] }] })] }
        : { status: 400, message: 'the model broke off' };
      return { text: 'Carrying on.' };
    }
    return { delay: 200, text: 'SEAHORSE-PART is built.' };
  };
  const brokenTask = [{ role: 'user', content: 'build the seahorse page' }];
  const evBreak = await turn(brokenTask, 'session-f2');
  check('the turn that breaks off ends with the model\'s error', /broke off/.test(errorOf(evBreak)), errorOf(evBreak));
  for (let i = 0; i < 100 && !swarm.list().every((a) => a.status === 'done'); i++) await sleep(100);
  // What the window keeps after an error: the user's message, what the agent had said, and the error.
  const afterBreak = [...brokenTask, { role: 'assistant', content: '[The turn stopped here with an error: the model broke off]' }, { role: 'user', content: 'continue' }];
  await turn(afterBreak, 'session-f2');
  const resumedAt = mock.log.filter((e) => e.who === 'lead').pop();
  const resumedUser = lastUserOf(resumedAt);
  check('after a break the lead gets the task, the error and a note that its turn stopped', resumedAt.messages.some((m) => m.role === 'user' && /seahorse page/.test(String(m.content))) && /your previous turn in this chat stopped before it was finished \(the model broke off\)/.test(resumedUser) && /not in this conversation/.test(resumedUser), resumedUser.slice(0, 600));
  check('and it is told what its team did meanwhile: the team state and the report that came in', /Team state from earlier in this chat/.test(resumedUser) && /Reports from your subagents/.test(resumedUser) && /SEAHORSE-PART is built/.test(resumedUser), resumedUser.slice(-600));
  check('"continue" says to pick up the work, not to start over', /pick the work up where it stopped/.test(resumedUser) && /^continue/.test(resumedUser));
  await turn([...afterBreak, { role: 'assistant', content: 'Carrying on.' }, { role: 'user', content: 'and now?' }], 'session-f2');
  check('the note is given once: the turn after it is an ordinary one', !/stopped before it was finished/.test(lastUserOf(mock.log.filter((e) => e.who === 'lead').pop())));

  /* ---------- F3. a CLI conversation that breaks off is resumed by "continue", not started over from the messages ---------- */
  console.log('\nF3. a CLI session that breaks off');
  {
    const clis = require('../app/clis.cjs');
    const was = { pathOf: clis.pathOf, agySlug: clis.agySlug };
    const agyLog = path.join(tmp, 'agy-argv.log');
    const agyJs = path.join(tmp, 'fake-agy.js');
    // The first start (no --conversation) opens conversation conv-7 and then reports an error; a start that resumes conv-7 answers.
    fs.writeFileSync(agyJs, [
      "const fs = require('fs'); const argv = process.argv.slice(2);",
      "fs.appendFileSync(" + JSON.stringify(agyLog) + ", argv.join(' ') + '\\n');",
      "const resumed = /--conversation conv-7/.test(argv.join(' '));     // cmd.exe's quoting may glue arguments together: look at the whole line",
      "process.stdin.setEncoding('utf8'); let buf = '';",
      "process.stdin.on('data', (d) => { buf += d; if (!buf.includes('\\n')) return; buf = '';",
      "  const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');",
      "  out({ event: 'init', conversation_id: 'conv-7' });",
      "  if (!resumed) return out({ event: 'result', result: { status: 'ERROR', error: 'agy broke off', conversation_id: 'conv-7' } });",
      "  out({ event: 'step_update', step_update: { step_type: 'agent_response', step_index: 1, text_delta: 'Back again.', state: 'DONE' } });",
      "  out({ event: 'result', result: { status: 'SUCCESS', response: 'Back again.', conversation_id: 'conv-7' } });",
      "});",
    ].join('\n'));
    const agyBin = path.join(tmp, process.platform === 'win32' ? 'fake-agy.cmd' : 'fake-agy.sh');
    fs.writeFileSync(agyBin, process.platform === 'win32'
      ? '@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"' + process.execPath + '" "' + agyJs + '" %*\r\n'
      : '#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec "' + process.execPath + '" "' + agyJs + '" "$@"\n', { mode: 0o755 });
    clis.pathOf = (id) => (id === 'agy' ? agyBin : was.pathOf(id));
    clis.agySlug = async (id) => id + '-medium';
    const AGY = { group: 'subs', provider: 'agy', id: 'fake-agy', name: 'Fake agy' };
    const run = (extra) => engine.turn({ model: AGY, sys: 'You are the lead.', caller: 'agy-test', signal: new AbortController().signal, tools: null, ...extra }).then((t) => 'ok:' + t, (e) => 'err:' + e.message);
    const kept = {};
    const first = await run({ messages: [{ role: 'user', content: 'build the seahorse page' }], cli: kept, resumeInput: '', keepOnError: true });
    check('an Antigravity turn that ends in an error reports it', first === 'err:agy broke off', first);
    check('and its conversation is kept for the next turn', kept.ref === 'conv-7' && kept.model === 'fake-agy', JSON.stringify(kept));
    const second = await run({ messages: [{ role: 'user', content: 'build the seahorse page' }, { role: 'assistant', content: '[stopped]' }, { role: 'user', content: 'continue' }], cli: kept, resumeInput: 'continue', keepOnError: true });
    const argvLines = fs.readFileSync(agyLog, 'utf8').trim().split('\n');
    check('"continue" resumes that conversation by its id and gets the answer', second === 'ok:Back again.' && argvLines.length === 2 && !/--conversation/.test(argvLines[0]) && /--conversation conv-7/.test(argvLines[1]), second + ' | ' + argvLines.join(' || ').slice(0, 300));
    const dropped = {};
    await run({ messages: [{ role: 'user', content: 'build the seahorse page' }], cli: dropped, resumeInput: '' });
    check('without keepOnError (the swarm\'s own agents) a failed turn leaves no session to resume', !dropped.ref, JSON.stringify(dropped));
    clis.pathOf = was.pathOf; clis.agySlug = was.agySlug;
  }

  /* ---------- F3b. Codex's own sub-agents are switched off, so only Zenith's team tools exist ---------- */
  // Codex 0.170 has a multi-agent layer of its own (spawn_agent + a rule "only when the user explicitly asks") that the model weighed
  // against team_start: a lead did the job alone and, asked why, quoted that rule. The keys that remove it must be sent; a Codex that
  // does not know them refuses to start, and the turn then runs again without them.
  console.log('\nF3b. Codex without its own sub-agents');
  {
    const clis = require('../app/clis.cjs');
    const was = clis.pathOf;
    const log = path.join(tmp, 'codex-argv.log');
    const mode = path.join(tmp, 'codex-mode.txt');       // "boom": fail for another reason; "old": refuse the multi_agent_v2 keys; else answer
    const js = path.join(tmp, 'fake-codex.js');
    fs.writeFileSync(js, [
      "const fs = require('fs'); const argv = process.argv.slice(2).join(' ');",
      "fs.appendFileSync(" + JSON.stringify(log) + ", argv + '\\n');",
      "let how = ''; try { how = fs.readFileSync(" + JSON.stringify(mode) + ", 'utf8').trim(); } catch (e) {}",
      "let buf = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', (d) => { buf += d; });",
      "process.stdin.on('end', () => {",
      "  if (how === 'boom') { process.stderr.write('Error: the model is overloaded\\n'); process.exit(1); }",
      "  if (how === 'old' && /multi_agent_v2/.test(argv)) { process.stderr.write('Error: invalid type: map, expected a boolean\\nin `features`\\n'); process.exit(1); }",
      "  const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');",
      "  out({ type: 'thread.started', thread_id: 'thr-1' }); out({ type: 'turn.started' });",
      "  out({ type: 'item.completed', item: { type: 'agent_message', text: 'Codex answers.' } });",
      "  out(how === 'nousage' ? { type: 'turn.completed' } : { type: 'turn.completed', usage: { input_tokens: 5000, cached_input_tokens: 4000, output_tokens: 120, reasoning_output_tokens: 30 } });",
      "});",
    ].join('\n'));
    const bin = path.join(tmp, process.platform === 'win32' ? 'fake-codex.cmd' : 'fake-codex.sh');
    fs.writeFileSync(bin, process.platform === 'win32'
      ? '@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"' + process.execPath + '" "' + js + '" %*\r\n'
      : '#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec "' + process.execPath + '" "' + js + '" "$@"\n', { mode: 0o755 });
    clis.pathOf = (id) => (id === 'codex' ? bin : was(id));
    const CODEX = { group: 'subs', provider: 'codex', id: 'fake-codex', name: 'Fake Codex' };
    const run = () => engine.turn({ model: CODEX, sys: 'You are the lead.', caller: 'codex-test', signal: new AbortController().signal, tools: null, messages: [{ role: 'user', content: 'build the seahorse page' }] }).then((t) => 'ok:' + t, (e) => 'err:' + e.message);
    const lines = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []);
    const keys = ['features.multi_agent_v2.disable_native_tools=true', 'features.multi_agent_v2.usage_hint_enabled=false', "features.multi_agent_v2.multi_agent_mode_hint_text=''"];
    const has = (l) => keys.every((k) => l.includes(k));

    fs.writeFileSync(mode, 'ok');
    const r1 = await run();
    check('a Codex turn takes Codex\'s own sub-agent tools and both of its hints out (the three multi_agent_v2 keys)', r1 === 'ok:Codex answers.' && lines().length === 1 && has(lines()[0]) && /features\.multi_agent=false/.test(lines()[0]), r1 + ' | ' + (lines()[0] || '').slice(0, 400));

    fs.writeFileSync(mode, 'boom');
    const r2 = await run();
    fs.writeFileSync(mode, 'ok');
    const r3 = await run();
    check('a failure of another kind is reported as it is and does not switch the keys off', r2 === 'err:Error: the model is overloaded' && lines().length === 3 && has(lines()[1]) && has(lines()[2]) && r3 === 'ok:Codex answers.', r2 + ' | ' + lines().length);

    fs.writeFileSync(mode, 'old');
    const r4 = await run();
    const l4 = lines();
    check('a Codex that refuses the keys ("expected a boolean") gets the turn again without them', r4 === 'ok:Codex answers.' && l4.length === 5 && has(l4[3]) && !/multi_agent_v2/.test(l4[4]) && /features\.multi_agent=false/.test(l4[4]), r4 + ' | ' + l4.length);
    const r5 = await run();
    const l5 = lines();
    check('and it is not asked again with them for the rest of the session', r5 === 'ok:Codex answers.' && l5.length === 6 && !/multi_agent_v2/.test(l5[5]), r5 + ' | ' + l5.length);
    check('the refusal is recognised by what Codex says, not by anything else', engine.configRefused('Error: invalid type: map, expected a boolean\nin `features`') && !engine.configRefused('Error: the model is overloaded') && !engine.configRefused(''));
    check('the switches are the same ones the module exports', JSON.stringify(engine.CODEX_AGENTS_OFF) === JSON.stringify(keys) && !engine.codexFeatureArgs(false).join(' ').includes('multi_agent_v2') && engine.codexFeatureArgs(true).join(' ').includes('disable_native_tools'));
    // what the CLI says it used is what the chat is told (exact, with the share its cache served); a CLI that says nothing is estimated as before
    const usedBy = async (caller) => { let u = null; await engine.turn({ model: CODEX, sys: 'You are the lead.', caller, signal: new AbortController().signal, tools: null, messages: [{ role: 'user', content: 'build the seahorse page' }], onUsage: (x) => { u = x; } }); return u; };
    fs.writeFileSync(mode, 'ok');
    const usedCodex = await usedBy('codex-usage');
    check('a Codex turn reports its own tokens: read (what its cache served included), the cache\'s share, written, and the time', usedCodex && usedCodex.in === 5000 && usedCodex.cached === 4000 && usedCodex.out === 120 && usedCodex.exact === true && usedCodex.ms >= 0, JSON.stringify(usedCodex));
    fs.writeFileSync(mode, 'nousage');
    const guessed = await usedBy('codex-usage-2');
    check('a Codex that reports nothing is estimated from characters, as before', guessed && guessed.exact === undefined && guessed.in > 0 && guessed.out > 0, JSON.stringify(guessed));
    clis.pathOf = was;
  }

  /* ---------- F3c. Claude Code reports the usage of its turn in the result event ---------- */
  console.log('\nF3c. Claude Code usage');
  {
    const clis = require('../app/clis.cjs');
    const was = clis.pathOf;
    const mode = path.join(tmp, 'claude-mode.txt');
    const js = path.join(tmp, 'fake-claude.js');
    fs.writeFileSync(js, [
      "const fs = require('fs');",
      "let how = ''; try { how = fs.readFileSync(" + JSON.stringify(mode) + ", 'utf8').trim(); } catch (e) {}",
      "process.stdin.resume(); process.stdin.on('data', () => {}); process.stdin.on('end', () => {});",
      "const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');",
      "out({ type: 'stream_event', event: { type: 'message_start' } });",
      "out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Claude answers.' } } });",
      "out(how === 'nousage' ? { type: 'result', result: 'Claude answers.' } : { type: 'result', result: 'Claude answers.', usage: { input_tokens: 40, cache_creation_input_tokens: 160, cache_read_input_tokens: 9800, output_tokens: 300 } });",
      "setTimeout(() => process.exit(0), 50);",
    ].join('\n'));
    const bin = path.join(tmp, process.platform === 'win32' ? 'fake-claude.cmd' : 'fake-claude.sh');
    fs.writeFileSync(bin, process.platform === 'win32'
      ? '@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"' + process.execPath + '" "' + js + '" %*\r\n'
      : '#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec "' + process.execPath + '" "' + js + '" "$@"\n', { mode: 0o755 });
    clis.pathOf = (id) => (id === 'claude-code' ? bin : was(id));
    const CLAUDE = { group: 'subs', provider: 'claude-code', id: 'fake-claude', name: 'Fake Claude' };
    const usedBy = async (caller) => { let u = null; const text = await engine.turn({ model: CLAUDE, sys: 'You are the lead.', caller, signal: new AbortController().signal, tools: null, messages: [{ role: 'user', content: 'build the seahorse page' }], onUsage: (x) => { u = x; } }); return { u, text }; };
    fs.writeFileSync(mode, 'ok');
    const withUsage = await usedBy('claude-usage');
    check('a Claude Code turn reports its own tokens: read (the cache included), the cache\'s share, written', withUsage.text === 'Claude answers.' && withUsage.u && withUsage.u.in === 10000 && withUsage.u.cached === 9800 && withUsage.u.out === 300 && withUsage.u.exact === true, JSON.stringify(withUsage));
    fs.writeFileSync(mode, 'nousage');
    const without = await usedBy('claude-usage-2');
    check('a Claude Code that reports nothing is estimated from characters, as before', without.u && without.u.exact === undefined && without.u.in > 0 && without.u.out > 0, JSON.stringify(without));
    clis.pathOf = was;
  }

  /* ---------- F4. a note to the lead while it works: delivered at its next step, the turn is not stopped ---------- */
  console.log('\nF4. a note while the agent works');
  {
    const NOTE = /Message from the user, written while you were working:\n/;
    const NOTE_JSON = /Message from the user, written while you were working:\\+n/;     // inside a tool result that is JSON text the newline is escaped
    // A turn through the real chat pipeline; during(id) runs right after it started, so that a note can be sent into it.
    const noted = (messages, session, extra, during) => new Promise((resolve) => {
      const events = [];
      const contents = { isDestroyed: () => false, send: (_ch, ev) => { events.push(ev); if (ev.type === 'done' || ev.type === 'error') resolve(events); } };
      const id = chat.send(contents, { model: LEAD, messages, session, access: 'turbo', effort: 'medium', ...(extra || {}) });
      during(id);
    });
    const leadReqs = () => mock.log.filter((e) => e.who === 'lead');
    const saidTo = (req) => req.messages.filter((m) => m.role === 'user').map((m) => m.content).join('\n---\n');

    // an agent that works alone, on an API model: the note is read before its next round
    swarm.reset(); mock.reset();
    harness.setRoot(ws);
    mock.brain = (r) => (r.who === 'lead' ? (r.step === 0 ? { delay: 400, calls: [c('write', { path: 'note1.txt', content: 'one\n' })] } : { text: 'Done, in blue.' }) : { text: 'unexpected helper' });
    let ok1 = null;
    const ev1 = await noted([{ role: 'user', content: 'make note1.txt' }], 'session-note1', { work: 'agent' }, (id) => setTimeout(() => { ok1 = chat.note(id, 'make it blue', 'n1'); }, 120));
    const r1 = leadReqs();
    check('a note sent while a one-agent turn works is taken (true) and not an error', ok1 === true && !errorOf(ev1), String(ok1) + ' ' + errorOf(ev1));
    check('the agent reads it before its next round, as a message of the user, and not before', r1.length === 2 && NOTE.test(saidTo(r1[1])) && /make it blue/.test(saidTo(r1[1])) && !NOTE.test(saidTo(r1[0])), r1.length + ' | ' + saidTo(r1[r1.length - 1]).slice(-300));
    check('the turn was not stopped: it finished with its answer', ev1.some((e) => e.type === 'delta' && /Done, in blue/.test(e.text)) && ev1[ev1.length - 1].type === 'done');
    check('the window is told when the agent has it (the tick)', ev1.some((e) => e.type === 'note' && e.note === 'n1' && e.read === true));
    check('a lone agent is not told to pass it to managers', !/subagent_message/.test(saidTo(r1[1])) && !swarm.hasNote());

    // the note comes while the agent is writing its last answer: it is answered in the same turn, not lost
    swarm.reset(); mock.reset();
    mock.brain = (r) => (r.who === 'lead' ? (r.step === 0 ? { delay: 400, text: 'Page done.' } : { text: 'Changed it to blue.' }) : { text: 'unexpected helper' });
    let ok2 = null;
    const ev2 = await noted([{ role: 'user', content: 'make a page' }], 'session-note2', { work: 'agent' }, (id) => setTimeout(() => { ok2 = chat.note(id, 'use blue', 'n2'); }, 150));
    const r2 = leadReqs();
    check('a note that comes while the last answer is written is answered in the same turn', ok2 === true && r2.length === 2 && /use blue/.test(saidTo(r2[1])) && ev2.some((e) => e.type === 'delta' && /Changed it to blue/.test(e.text)) && ev2[ev2.length - 1].type === 'done', ok2 + ' | ' + r2.length);
    check('and is shown as read', ev2.some((e) => e.type === 'note' && e.note === 'n2' && e.read === true));

    // a lead that waits for its team is woken by it at once, and told to pass it on
    swarm.reset(); mock.reset();
    mock.brain = (r) => {
      if (r.who === 'lead') return r.step === 0 ? { calls: [c('team_start', { plan: 'A page.', managers: [{ preset: 'idea', name: 'Idea', task: 'Find the concept.', done_when: ['the concept is on the board'] }] })] } : waitLoop(r, 'Team finished.');
      return r.step === 0 ? { delay: 2200, text: 'Concept done.' } : { text: 'Concept done.' };
    };
    let ok3 = null;
    const ev3 = await noted([{ role: 'user', content: 'make a page' }], 'session-note3', {}, (id) => setTimeout(() => { ok3 = chat.note(id, 'switch to blue', 'n3'); }, 900));
    const r3 = leadReqs();
    const woken = r3.find((e) => NOTE_JSON.test(JSON.stringify(e.messages)));
    const idea = mock.log.find((e) => e.who === 'm1');
    check('a lead that waits for its team is woken by a note while the manager is still at work', ok3 === true && Boolean(woken) && Boolean(idea) && woken.t < idea.t + 2000, ok3 + ' | ' + (woken ? woken.t - (idea || { t: 0 }).t : 'none'));
    check('and is told to tell its managers when it changes what they build', Boolean(woken) && /subagent_message/.test(JSON.stringify(woken.messages)) && /switch to blue/.test(JSON.stringify(woken.messages)));
    check('the team went on and the turn finished', ev3.some((e) => e.type === 'note' && e.note === 'n3') && ev3[ev3.length - 1].type === 'done' && !errorOf(ev3), errorOf(ev3));

    // a lead on a CLI model has no round to read it in: it comes with its next tool result, once
    swarm.reset(); mock.reset();
    harness.setRoot(ws);
    swarm.begin({ group: 'subs', provider: 'codex', id: 'fake-codex', name: 'Fake Codex' }, null, { solo: true }, null, 'do it');
    let readHook = 0;
    swarm.noteFromUser('also add a footer', () => { readHook++; });
    const t1 = JSON.stringify(await swarm.call('main', 'todo_write', { todos: [{ content: 'a', status: 'in_progress' }] }));
    const t2 = JSON.stringify(await swarm.call('main', 'todo_write', { todos: [{ content: 'a', status: 'completed' }] }));
    check('a CLI lead gets the note with its next tool result (Read before you continue), once', /Read before you continue/.test(t1) && /also add a footer/.test(t1) && readHook === 1 && !/also add a footer/.test(t2), t1.slice(0, 300));
    swarm.end(); swarm.reset();

    // no turn, no text, a stopped turn
    check('there is nobody to give a note to when no turn works, and an empty note is not one', chat.note('no-such-turn', 'hello', 'x') === false && swarm.noteFromUser('   ') === false);
    mock.reset();
    mock.brain = (r) => (r.who === 'lead' ? { delay: 600, text: 'Slow answer.' } : { text: 'unexpected helper' });
    let okEmpty = null, okLate = null;
    const ev5 = await noted([{ role: 'user', content: 'say something' }], 'session-note5', { work: 'agent' }, (id) => {
      setTimeout(() => { okEmpty = chat.note(id, '  ', 'e1'); okLate = chat.note(id, 'too late', 'n5'); }, 100);
      setTimeout(() => chat.cancel(id), 160);
    });
    check('an empty note is refused inside a turn too', okEmpty === false && okLate === true);
    check('a note the agent never got is taken back when the turn is stopped: nothing of it is left in its mail, and nothing says it was read', !swarm.hasNote() && !ev5.some((e) => e.type === 'note'), JSON.stringify(ev5.map((e) => e.type)));
    swarm.reset(); mock.reset();
  }
  const chatSrc = fs.readFileSync(path.join(__dirname, '..', 'app', 'chat.cjs'), 'utf8');
  const uiSrc = fs.readFileSync(path.join(__dirname, '..', 'app', 'renderer', 'app.js'), 'utf8').replace(/\r\n/g, '\n');
  check('the main agent\'s turns keep a CLI session that breaks off, and the window keeps the message and what was said when a turn ends in an error',
    (chatSrc.match(/keepOnError: true/g) || []).length === 2 &&
    /const said = c\.text\.trim\(\);\n\s+c\.text = c\.unsent \? '' : \(said \? said \+ '\\n\\n' : ''\) \+ '\[The turn stopped here with an error: '/.test(uiSrc) &&
    /if \(c\.unsent\) (?:st\.)?history\.pop\(\);\n\s+else \{ (?:st\.)?history\.push\(\{ role: 'assistant', content: '\[The user stopped this turn/.test(uiSrc) && /c\.unsent = true;/.test(uiSrc));

  /* ---------- G. a finished manager is picked up again and catches up ---------- */
  console.log('\nG. resume with catch-up');
  swarm.reset(); mock.reset();
  mock.brain = (r) => {
    if (r.who === 'lead') {
      if (r.step === 0) return { calls: [c('team_start', { plan: 'One part: d/part.js defines COLOR.', managers: [{ preset: 'logic', name: 'Part', task: 'Write d/part.js.', done_when: ['d/part.js exists'], files: ['d/part.js'] }] })] };
      if (r.step === 1 || r.step === 2) return { calls: [c('subagent_wait', {})] };   // the first wait beside one lane comes back once with the lane note
      if (r.step === 3) return { calls: [c('blueprint_write', { text: 'One part: d/part.js defines COLOR. COLOR must be RED.', note: 'colour fixed' }), c('board_post', { text: 'COLOR is RED everywhere.' }), c('subagent_message', { agent: 'm1', text: 'Switch to the new colour.' })] };
      if (r.step === 4) return { calls: [c('subagent_wait', {})] };
      return { text: 'Updated.' };
    }
    if (r.step === 0) return { calls: [c('write', { path: 'd/part.js', content: 'const COLOR = "BLUE";\n' })] };
    if (r.step === 1) return { text: 'Done v1.' };
    if (r.step === 2) return { calls: [c('edit', { path: 'd/part.js', old_string: 'BLUE', new_string: 'RED' })] };
    return { text: 'Done v2.' };
  };
  const evG = await turn([{ role: 'user', content: 'make the part' }], 'session-g');
  const m1last = mock.log.filter((e) => e.who === 'm1').pop();
  check('the resumed manager finishes the correction', !errorOf(evG) && /RED/.test(file('d/part.js') || ''), errorOf(evG) || file('d/part.js'));
  check('it still has its own earlier steps (history kept)', m1last.messages.some((m) => m.role === 'assistant' && Array.isArray(m.tool_calls)) && m1last.messages.some((m) => m.role === 'tool'), JSON.stringify(m1last.messages.map((m) => m.role)));
  check('it is given what changed while it was away, then the message', /The blueprint changed since you finished/.test(heard(mock.log, 'm1')) && /COLOR must be RED/.test(heard(mock.log, 'm1')) && /New on the board since you finished/.test(heard(mock.log, 'm1')) && /Message from the lead:\s*Switch to the new colour/.test(heard(mock.log, 'm1')), heard(mock.log, 'm1').slice(-900));

  // a stopped agent whose cleared history is resumed still gets its original brief (task, done_when, files).
  // The model round-trip is stubbed (engine.turn), so what is proved is the swarm's own resume path: exactly the
  // request the resumed turn is handed. A live provider call is not needed and would depend on model failover.
  swarm.reset(); mock.reset();
  const ctlG2 = new AbortController();
  swarm.begin(LEAD, null, {}, ctlG2.signal, 'resume stopped');
  mock.brain = (r) => (r.who === 'm1' ? { delay: 600, text: 'Halfway.' } : { text: 'ok' });   // still at work when the stop arrives
  await swarm.call('main', 'team_start', { plan: 'Stop and resume m1.', managers: [{ preset: 'logic', name: 'Stoppable', task: 'Build d/stop.js.', done_when: ['d/stop.js exists'], files: ['d/stop.js'] }] });
  await swarm.call('main', 'subagent_stop', { agent: 'm1', reason: 'paused' });
  const turnOf = engine.turn;
  const resumedReqs = [];
  engine.turn = async (o) => { resumedReqs.push(o); return 'Resumed and done.'; };
  let stoppedMsg;
  try {
    stoppedMsg = await swarm.call('main', 'subagent_message', { agent: 'm1', text: 'Pick it back up now.' });
    await swarm.call('main', 'subagent_wait', { timeout: 10 });
  } finally { engine.turn = turnOf; }
  const resumedText = resumedReqs.length ? JSON.stringify(resumedReqs[0].messages) : '';
  check('resuming a stopped agent restores its brief (task, done_when, files)',
    Boolean(stoppedMsg) && stoppedMsg.status === 'working' && resumedReqs.length >= 1 &&
    /Build d\/stop\.js\./.test(resumedText) && /d\/stop\.js exists/.test(resumedText) && /Pick it back up now\./.test(resumedText),
    JSON.stringify(stoppedMsg) + ' || reqs:' + resumedReqs.length + ' || ' + resumedText.slice(0, 500));  swarm.end();

  /* ---------- H. history compaction keeps the prompt cache warm ---------- */
  console.log('\nH. history compaction');
  const big = 'x'.repeat(30000);
  const build = (n) => {
    const msgs = [{ role: 'system', content: 's' }, { role: 'user', content: 'u' }];
    for (let i = 0; i < n; i++) {
      msgs.push({ role: 'assistant', content: null, tool_calls: [{ id: 'c' + i, type: 'function', function: { name: 'write', arguments: JSON.stringify({ path: 'f' + i, content: big }) } }] });
      msgs.push({ role: 'tool', tool_call_id: 'c' + i, content: big });
    }
    return msgs;
  };
  const small = build(4), smallBefore = JSON.stringify(small);
  check('a history that fits is left untouched', engine.compact(small, false) === false && JSON.stringify(small) === smallBefore);
  const large = build(20);
  const changed = engine.compact(large, false);
  const tools = large.filter((m) => m.role === 'tool');
  const argsOk = large.filter((m) => m.tool_calls).every((m) => { try { JSON.parse(m.tool_calls[0].function.arguments); return true; } catch (e) { return false; } });
  // past the high-water mark it compacts down toward 70% of the context in one go (hysteresis), so the next rounds keep the cache
  check('a large history is compacted in one go, newest results kept whole', changed === true && tools.slice(-3).every((m) => m.content.length === 30000) && tools.slice(0, 17).every((m) => m.content.length < 2000) && argsOk && engine.sizeOf(large) < 320000 * 0.7, engine.sizeOf(large));
  const again = JSON.stringify(large);
  check('and then stays stable (no change every round)', engine.compact(large, false) === false && JSON.stringify(large) === again);

  /* ---------- I. a CLI-run agent gets its mail at the end of a tool result ---------- */
  console.log('\nI. mail for CLI agents');
  swarm.reset(); mock.reset();
  harness.setRoot(ws);
  mock.brain = (r) => (r.step === 0 ? { calls: [c('board_post', { text: 'FACT-F is 42.' })] } : { delay: 900, text: 'Done.' });
  const ctl = new AbortController();
  swarm.begin({ group: 'subs', provider: 'claude-code', id: 'sonnet', name: 'Sonnet' }, null, {}, ctl.signal, 'cli lead test');
  const sp = await swarm.call('main', 'subagent_spawn', { name: 'Poster', task: 'Post a fact.', done_when: ['posted'], model: 'mockA/good-1' });
  await sleep(350);
  const listed = await swarm.call('main', 'list', {});
  check('the note is attached to the next tool result', sp && sp.id === 'm1' && typeof listed === 'string' && /Read before you continue/.test(listed) && /Board #1 m1 “Poster”: FACT-F is 42\./.test(listed), typeof listed === 'string' ? listed.slice(-300) : JSON.stringify(listed) + JSON.stringify(sp));
  let w = await swarm.call('main', 'subagent_wait', { timeout: 20 });
  if (w && w.all_finished === false && /Not waiting yet/.test(w.note || '')) w = await swarm.call('main', 'subagent_wait', { timeout: 20 });   // one lane at work: the lead is told once, then waits
  check('and the wait still returns the report', w && w.all_finished === true && w.finished.length === 1 && /Done\./.test(w.finished[0].report || ''), JSON.stringify(w).slice(0, 300));
  swarm.end();

  /* ---------- J. tools ---------- */
  console.log('\nJ. tools');
  fs.writeFileSync(path.join(ws, 'page.html'), '<!doctype html><title>T</title><body style="background:#123"><canvas id="c" width="200" height="100"></canvas><script>const x=document.getElementById("c").getContext("2d");x.fillStyle="#fff";x.fillRect(10,10,50,50);window.parts={stem:[0,0.55,0]};</script><script src="gone.js"></script></body>');
  const pc = await harness.call('main', 'page_check', { path: 'page.html', wait_ms: 300, expression: 'parts.stem[1] * 2' });
  const pj = json(pc);
  check('page_check loads a page, measures an expression and reports a missing script', pj && pj.loaded === true && pj.value === 1.1 && pj.canvases && pj.canvases[0].drawn === true && pj.errors.some((e) => /gone\.js/.test(e)), typeof pc === 'string' ? pc.slice(0, 500) : JSON.stringify(pc));
  fs.writeFileSync(path.join(ws, 'vals.js'), 'const SHARED = { STEM_TOP: [0, 0.55, 0] };\n');
  {
    let lastTick = Date.now(), stall = 0; const probe = setInterval(() => { const n = Date.now(); stall = Math.max(stall, n - lastTick); lastTick = n; }, 5);
    const loud = await harness.call('main', 'page_check', { html: '<h1>x</h1><script>for (let i = 0; i < 20000; i++) console.log("tick " + i); console.warn("careful"); console.error("real problem");</script>', wait_ms: 200 });
    clearInterval(probe);
    const lj = json(typeof loud === 'string' ? loud : JSON.stringify(loud));
    check('page_check on a page that logs 20,000 lines keeps the app responsive and still reports its error and warning',
      lj && lj.loaded === true && lj.errors.some((e) => /real problem/.test(e)) && JSON.stringify(lj).includes('careful') && stall < 1500,
      'longest stall ' + stall + ' ms | ' + JSON.stringify(lj).slice(0, 300));
  }
  const ph = await harness.call('main', 'page_check', { html: '<script src="vals.js"></script><script>window.v = SHARED.STEM_TOP[1];</script>', expression: 'v', wait_ms: 200 });
  const phj = json(ph);
  check('page_check tries a page given as text, with the workspace files in reach, and leaves nothing behind', phj && phj.loaded === true && phj.value === 0.55 && !phj.errors.length && !fs.readdirSync(ws).some((n) => /zenith-check/.test(n)), typeof ph === 'string' ? ph.slice(0, 400) : JSON.stringify(ph));
  {
    // without wait_ms a page is read once it settles: a static one well before the fixed 1.5 s, one that starts on a
    // short timer or runs a fade only after that has happened
    const timed = async (args) => { const t0 = Date.now(), r = json(await harness.call('main', 'page_check', args)); return { r, ms: Date.now() - t0 }; };
    const fixed = await timed({ html: '<h1>Still</h1>', wait_ms: 1500 }), quick = await timed({ html: '<h1>Still</h1>' });
    const late = await timed({ html: '<body><script>setTimeout(() => { window.v = 7; document.body.append("ready"); }, 700);</script></body>', expression: 'v' });
    const fade = await timed({ html: '<h1 id="h" style="transition:opacity .8s">Hi</h1><script>requestAnimationFrame(() => requestAnimationFrame(() => { h.style.opacity = "0.2"; }));</script>', expression: 'Number(getComputedStyle(h).opacity)' });
    check('without wait_ms page_check reads a still page as soon as it settles, and waits for a short timer and a fade',
      quick.r && quick.r.loaded === true && quick.ms < fixed.ms - 600 && late.r && late.r.value === 7 && fade.r && fade.r.value === 0.2,
      JSON.stringify({ fixed: fixed.ms, quick: quick.ms, late: [late.ms, late.r && late.r.value], fade: [fade.ms, fade.r && fade.r.value] }));
  }
  fs.writeFileSync(path.join(ws, 'deck.html'), '<!doctype html><title>Deck</title><style>body{margin:0;background:#101820;color:#f2f2f2;font:24px Georgia}section{display:none;width:100vw;height:100vh;overflow:hidden}section.on{display:block}.box{width:200px;height:40px;overflow:hidden;white-space:nowrap}.faint{color:#1a2630}</style>' +
    '<section id="s1"><h1>One clear slide</h1><p>With a readable line of text.</p></section>' +
    '<section id="s2"><div class="box">This sentence is far too long for the small box it sits in</div><p class="faint">Hard to read</p></section>' +
    '<script>const n = Number(location.hash.slice(1)) || 1; const s = document.getElementById("s" + n); s.className = "on"; if (n === 2) { const i = new Image(100, 50); i.src = "missing.png"; s.appendChild(i); }</script>');
  const audit = await harness.call('main', 'page_audit', { path: 'deck.html', slides: 2, wait_ms: 300 });
  check('page_audit measures every view in one call: a clean slide, and one with cut-off text, low contrast and a missing picture',
    typeof audit === 'string' && /#1 {2}clean/.test(audit) && /#2 {2}\d+ findings/.test(audit) && /text cut off inside its own box/.test(audit) && /contrast 1\.\d:1 \(needs 3\)|contrast 1\.\d:1 \(needs 4\.5\)/.test(audit) && /picture does not load: missing\.png/.test(audit) && /1 of 2 views have findings/.test(audit),
    typeof audit === 'string' ? audit : JSON.stringify(audit));
  const web = require('../app/harness/web-tools.cjs');
  const wt = web.createWebTools({});
  const ghRaw = wt.rewriteGitHubBlob(new URL('https://github.com/obra/superpowers/blob/main/skills/brainstorming/SKILL.md'));
  const ghSearchCompact = wt.compactGitHubJson(new URL('https://api.github.com/search/repositories?q=topic:agent-skills'), JSON.stringify({
    total_count: 1,
    items: [{ full_name: 'a/b', description: 'Skills', stargazers_count: 42, pushed_at: '2026-10-01T12:00:00Z', license: { spdx_id: 'MIT' }, default_branch: 'main', topics: ['agent-skills'], html_url: 'https://github.com/a/b', forks_url: 'https://noise', keys_url: 'https://noise' }],
  }));
  const ghTreeCompact = wt.compactGitHubJson(new URL('https://api.github.com/repos/a/b/git/trees/HEAD?recursive=1'), JSON.stringify({
    truncated: false,
    tree: [{ path: 'src/util.js', type: 'blob' }, { path: 'skills/demo/SKILL.md', type: 'blob' }, { path: 'docs', type: 'tree' }],
  }));
  const page = web.htmlToText('<html><head><title>Sea &amp; horse</title><style>x{}</style></head><body><nav><a href="https://a.example/1">Menu</a></nav><main><h1>Seahorses</h1><p>They swim <b>upright</b>. See <a href="https://e.example/x">the study</a>.</p><script>bad()</script>' + '<p>More text here to make the main part long enough to be chosen as the content of this page.</p>'.repeat(20) + '</main></body></html>');
  const local = await harness.call('main', 'web_fetch', { url: 'http://localhost:1234/secret' });
  const lan = await harness.call('main', 'web_fetch', { url: 'http://192.168.1.1/' });
  check('GitHub blob URLs convert to raw URLs and GitHub API search/tree JSON compacts out noise fields',
    ghRaw === 'https://raw.githubusercontent.com/obra/superpowers/blob/../main/skills/brainstorming/SKILL.md'.replace('/blob/..', '') &&
    ghRaw === 'https://raw.githubusercontent.com/obra/superpowers/main/skills/brainstorming/SKILL.md' &&
    ghSearchCompact && !/forks_url|keys_url/.test(ghSearchCompact) && /"license": ?"MIT"/.test(ghSearchCompact) &&
    ghTreeCompact && /"skills\/demo\/SKILL\.md"/.test(ghTreeCompact) && ghTreeCompact.indexOf('SKILL.md') < ghTreeCompact.indexOf('src/util.js'),
    JSON.stringify([ghRaw, ghSearchCompact, ghTreeCompact]).slice(0, 300));
  check('web pages are read as text, and addresses of this computer or network are refused', page.title === 'Sea & horse' && /# Seahorses/.test(page.text) && /They swim upright\. See the study \(https:\/\/e\.example\/x\)/.test(page.text) && !/bad\(\)|Menu/.test(page.text) && /local network/.test(local.error || '') && /local network/.test(lan.error || ''), JSON.stringify([page.title, page.text.slice(0, 120), local, lan]));
  const names = (role, o) => harness.defsFor(role, o).map((d) => d.name);
  check('the lead has the kick-off and team tools, managers the upward ones, plan mode only reads',
    ['team_start', 'subagent_spawn', 'subagent_wait', 'blueprint_write', 'board_post', 'board_read', 'page_check', 'page_audit', 'web_search', 'web_fetch', 'image_search'].every((n) => names('main').includes(n)) && !names('main').includes('team_message') &&
    ['plugin_list', 'plugin_read', 'plugin_write', 'plugin_reload', 'connect_mcp'].every((n) => names('main').includes(n)) &&
    !names('manager').includes('plugin_list') && !names('main', { plan: true }).includes('plugin_list') &&
    ['team_message', 'team_wait', 'board_post', 'board_read', 'write', 'shell', 'page_check', 'page_audit', 'web_search'].every((n) => names('manager').includes(n)) && !names('manager').includes('subagent_spawn') && !names('manager').includes('blueprint_write') && !names('manager').includes('team_start') &&
    names('manager', { delegate: true }).includes('subagent_spawn') && names('manager', { architect: true }).includes('blueprint_write') && !names('worker', { delegate: true, architect: true }).some((n) => n === 'subagent_spawn' || n === 'blueprint_write') &&
    names('main', { plan: true }).join(',') === 'read,list,glob,grep,view_image,design_list,design_get,get_skill,manager_list,manager_get,todo_write,ask_user', names('main', { plan: true }).join(','));

  const searchFolder = path.join(ws, 'search-fixture');
  for (const dir of ['.git', 'dist', 'node_modules', 'src']) {
    fs.mkdirSync(path.join(searchFolder, dir), { recursive: true });
    fs.writeFileSync(path.join(searchFolder, dir, 'file.txt'), 'search-marker\n');
  }
  try {
    const params = { path: 'search-fixture' };
    const skipped = '\n[skipped .git/, dist/, node_modules/ (pass path to search them)]';
    const g = await harness.call('main', 'glob', { ...params, pattern: '*.txt' });
    const q = await harness.call('main', 'grep', { ...params, pattern: 'search-marker' });
    check('glob and grep report skipped build and dependency directories during recursive search',
      g === 'search-fixture/src/file.txt' + skipped && q === 'search-fixture/src/file.txt\n  1: search-marker' + skipped,
      JSON.stringify([g, q]));
    const buildGlob = await harness.call('main', 'glob', { path: 'search-fixture/dist', pattern: '*.txt' });
    const buildGrep = await harness.call('main', 'grep', { path: 'search-fixture/dist', pattern: 'search-marker' });
    const depsGrep = await harness.call('main', 'grep', { path: 'search-fixture/node_modules/file.txt', pattern: 'search-marker' });
    check('glob and grep honor explicit paths into directories they normally skip',
      buildGlob === 'search-fixture/dist/file.txt' && buildGrep === 'search-fixture/dist/file.txt\n  1: search-marker' &&
      depsGrep === 'search-fixture/node_modules/file.txt\n  1: search-marker', JSON.stringify([buildGlob, buildGrep, depsGrep]));
  } finally {
    fs.rmSync(searchFolder, { recursive: true, force: true });
  }

  /* ---------- J2. outside the workspace: when the user's request needs it, the agents can go there ---------- */
  console.log('\nJ2. outside the workspace');
  harness.setRoot(ws);
  const elsewhere = path.join(tmp, 'elsewhere');                    // beside the workspace, not in it
  const srvDir = path.join(elsewhere, 'mcp-server');
  fs.mkdirSync(srvDir, { recursive: true });
  fs.writeFileSync(path.join(srvDir, 'README.md'), 'Run: node index.js\n');
  fs.writeFileSync(path.join(srvDir, 'index.js'), 'console.log("fake mcp");\n');
  harness.setAccess('turbo');
  const oRead = await harness.call('main', 'read', { path: path.join(srvDir, 'README.md') });
  const oList = await harness.call('main', 'list', { path: srvDir });
  const oGlob = await harness.call('main', 'glob', { pattern: '*.js', path: srvDir });
  const oGrep = await harness.call('main', 'grep', { pattern: 'node index', path: srvDir });
  check('with Turbo access a file outside the workspace is read, listed, found and searched', typeof oRead === 'string' && /node index\.js/.test(oRead) && /README\.md/.test(oList) && /index\.js/.test(oGlob) && /README\.md/.test(oGrep), JSON.stringify([oRead, oList, oGlob, oGrep]).slice(0, 400));
  const cfg = path.join(srvDir, 'config.json');
  const oWrite = await harness.call('main', 'write', { path: cfg, content: '{"a":1}\n' });
  const oCfg = await harness.call('main', 'read', { path: cfg });
  const oEdit = await harness.call('main', 'edit', { path: cfg, old_string: '"a":1', new_string: '"a":2' });
  check('... and written and edited there, under the same read-before-edit rule', /Created/.test(oWrite) && /"a":1/.test(oCfg) && /Edited/.test(oEdit) && fs.readFileSync(cfg, 'utf8') === '{"a":2}\n', JSON.stringify([oWrite, oEdit]).slice(0, 300));
  const oHome = await harness.call('main', 'read', { path: '~/zenith-no-such-folder-xyz/a.txt' });
  check('~ stands for the home folder', oHome && /No such file/.test(oHome.error || '') && String(oHome.error).includes('zenith-no-such-folder-xyz') && !/~/.test(oHome.error), JSON.stringify(oHome));
  const oShell = await harness.call('main', 'shell', { description: 'Show the folder', command: process.platform === 'win32' ? '(Get-Location).Path' : 'pwd', workdir: srvDir });
  check('the shell runs in a folder outside the workspace', /mcp-server/i.test(JSON.stringify(oShell)) && !/must be inside/.test(JSON.stringify(oShell)), JSON.stringify(oShell).slice(0, 300));
  const asked = [];
  harness.setAccess('ask'); harness.setApprover(async () => false);
  const dRead = await harness.call('main', 'read', { path: path.join(srvDir, 'README.md') });
  const dWrite = await harness.call('main', 'write', { path: path.join(elsewhere, 'new.txt'), content: 'x' });
  const dImage = await harness.call('main', 'view_image', { path: path.join(srvDir, 'x.png') });
  check('in Ask access the user can refuse: nothing outside the workspace is read, written or looked at', /did not allow/.test(dRead.error || '') && /did not allow/.test(dWrite.error || '') && /did not allow/.test(dImage.error || '') && !fs.existsSync(path.join(elsewhere, 'new.txt')), JSON.stringify([dRead, dWrite, dImage]));
  harness.setApprover(async (info) => { asked.push(info); return true; });
  await harness.call('main', 'read', { path: 'page.html' });
  check('a path inside the workspace never asks', asked.length === 0, JSON.stringify(asked));
  await harness.call('main', 'list', { path: srvDir });
  const inFolder = await harness.call('main', 'read', { path: path.join(srvDir, 'README.md') });
  await harness.call('main', 'grep', { pattern: 'node', path: srvDir });
  check('one yes covers that folder for the turn, and the question says what and where', asked.length === 1 && /^list .*mcp-server/.test(asked[0].command) && asked[0].description === 'Outside the workspace' && typeof inFolder === 'string' && /node index/.test(inFolder), JSON.stringify(asked));
  await harness.call('main', 'write', { path: path.join(srvDir, 'extra.txt'), content: 'e\n' });
  check('a yes to reading is not a yes to writing', asked.length === 2 && /^write /.test(asked[1].command), JSON.stringify(asked.map((x) => x.command)));
  harness.setRoot(ws);          // the next turn
  await harness.call('main', 'read', { path: path.join(srvDir, 'README.md') });
  check('and the next turn asks again', asked.length === 3, String(asked.length));
  harness.setApprover(async () => false); harness.setAccess('turbo');
  // The tool an agent connects an MCP server with takes the program of a server on this computer.
  const plugTools = require('../app/harness/plugin-tools.cjs');
  let forwarded = null;
  plugTools.setHost({ connectPackage: async (input) => { forwarded = input; return { ok: true, record: { name: 'My MCP' } }; } });
  const cm = await plugTools.call('connect_mcp', { command: 'node', args: [path.join(srvDir, 'index.js')], env: { API_KEY: 'k' }, cwd: srvDir, title: 'My MCP' });
  check('connect_mcp starts a local server by command, args, env and folder', /Connected "My MCP"/.test(String(cm)) && forwarded && forwarded.command === 'node' && forwarded.cwd === srvDir && forwarded.env.API_KEY === 'k' && forwarded.package === undefined, JSON.stringify([cm, forwarded]));
  const cmDef = plugTools.defs.find((d) => d.name === 'connect_mcp');
  check('and its description tells the agent to read the server\'s folder first, wherever it is', /command and args/.test(cmDef.description) && /outside the workspace is fine/.test(cmDef.description));
  plugTools.setHost(null);
  check('the instructions of every agent say when the workspace is not the limit', /outside the workspace use absolute paths or ~/.test(require('../app/harness/prompts.cjs').WORK));

  /* ---------- K. a CLI that hangs is ended and its agent moved to another model ---------- */
  console.log('\nK. a hung CLI');
  swarm.reset(); mock.reset();
  roster.push({ ...model('claude-code', 'fake', 'high'), group: 'subs' });
  const fakeJs = path.join(tmp, 'fake-cli.js');
  fs.writeFileSync(fakeJs, 'process.stdin.resume(); setInterval(() => {}, 1000);\n');     // reads its prompt, then never answers
  const fakeBin = path.join(tmp, process.platform === 'win32' ? 'fake-cli.cmd' : 'fake-cli.sh');
  fs.writeFileSync(fakeBin, process.platform === 'win32'
    ? '@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"' + process.execPath + '" "' + fakeJs + '"\r\n'
    : '#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec "' + process.execPath + '" "' + fakeJs + '"\n', { mode: 0o755 });
  require('../app/clis.cjs').pathOf = (id) => (id === 'claude-code' ? fakeBin : null);
  process.env.ZENITH_CLI_START_MS = '300';   // this test is about the idle clock, not the start-up grace (engine.cjs watchCli)
  mock.brain = (r) => {
    if (r.who === 'lead') {
      if (r.step === 0) return { calls: [c('team_start', { plan: 'One part, nothing shared.', managers: [{ preset: 'logic', name: 'Hung part', task: 'Say hello.', done_when: ['said hello'], model: 'claude-code/fake' }] })] };
      return waitLoop(r, 'Recovered.');
    }
    return { text: 'Hello, after the move.' };
  };
  t0 = Date.now();
  const evK = await turn([{ role: 'user', content: 'run the hung part' }], 'session-k');
  const snapK = swarm.list();
  check('the hung CLI is ended and the agent finishes on another model (' + (Date.now() - t0) + ' ms)', !errorOf(evK) && snapK.length === 1 && snapK[0].status === 'done' && /Hello, after the move/.test(snapK[0].report) && snapK[0].model !== 'fake' && Date.now() - t0 < 12000, errorOf(evK) + ' ' + JSON.stringify(snapK.map((a) => [a.status, a.model, a.report])));
  check('the new model is told that an earlier attempt was cut off', /An earlier attempt at this task on another model was cut off \(Claude Code stopped responding\.\)/.test(first(mock.log, 'm1')), first(mock.log, 'm1').slice(-400));
  roster.splice(roster.findIndex((m) => m.key === 'claude-code/fake'), 1);   // the hung CLI is a fixture of this section: a high-level model nobody should be given after it
  delete process.env.ZENITH_CLI_START_MS;     // back to the start-up grace for the CLI tests that follow

  /* ---------- L. the swarm's own records: board versions, checks, loops, tokens ---------- */
  console.log('\nL. swarm coordination');
  swarm.reset(); mock.reset();
  harness.setRoot(ws);
  const ctlL = new AbortController();
  swarm.begin(LEAD, null, {}, ctlL.signal, 'coordination');
  const b1 = await swarm.call('main', 'board_post', { text: 'Slide width is 1280.', key: 'slide.width', evidence: ['src/theme.css'] });
  const b1again = await swarm.call('main', 'board_post', { text: 'Slide width is 1280.', key: 'slide.width' });
  const b2 = await swarm.call('main', 'board_post', { text: 'Slide width is 1440.', key: 'slide.width' });
  const boardNow = await swarm.call('main', 'board_read', {});
  check('the same fact posted twice stays one post', /Posted as #1/.test(b1) && b1again && b1again.duplicate === true && b1again.n === 1, String(b1) + ' | ' + JSON.stringify(b1again));
  check('a keyed fact replaces the old value everywhere', /replaces #1/.test(b2) && /Slide width is 1280\.[^\n]*\(replaced by #2\)/.test(boardNow) && /#2[^\n]*Slide width is 1440/.test(boardNow), String(b2) + ' | ' + String(boardNow).slice(-400));

  fs.writeFileSync(path.join(ws, 'loop.txt'), 'one line\n');
  mock.brain = (r) => {
    if (r.who === 'lead') {
      if (r.step === 0) return { calls: [c('subagent_spawn', { name: 'Looper', task: 'Read loop.txt until it says something else.', done_when: ['say what the file holds'], files: ['loop.txt'] })] };
      return waitLoop(r, 'Read.');
    }
    if (r.step < 3) return { calls: [c('read', { path: 'loop.txt' })] };
    return { text: 'It holds one line.' };
  };
  const evL = await turn([{ role: 'user', content: 'read the loop file' }], 'session-l');
  const lastLooper = mock.log.filter((e) => e.who === 'm1').pop();
  const looperHeard = lastLooper ? lastLooper.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n') : '';
  const snapL = swarm.list();
  check('a repeated identical call is pointed out instead of silently repeated', /third time you have made exactly this call/.test(looperHeard), looperHeard.slice(-400));
  check('a report with no check behind it is recorded as such', !errorOf(evL) && snapL.length === 1 && snapL[0].checks === 0 && /one line/.test(snapL[0].report || ''), errorOf(evL) + ' ' + JSON.stringify(snapL));
  check('tokens are counted for the job, and the scheduler kept its limit', swarm.usage().tokens > 0 && swarm.usage().requests > 0 && swarm.scheduler().active === 0, JSON.stringify(swarm.usage()) + ' ' + JSON.stringify(swarm.scheduler()));

  /* ---------- M. designs: the library, and a design made here ---------- */
  console.log('\nM. designs');
  const designs = require('../app/designs.cjs');
  const base = designs.list();
  const shippedAll = [...base.systems, ...base.templates];
  check('the design library loads: twenty-three design systems and the slide templates, each with a picture that exists and a brief',
    base.systems.length === 23 && base.templates.length >= 30 && base.custom.length === 0 &&
    shippedAll.every((d) => /^designs\/(systems|templates)\/.+\.jpg$/.test(d.image) && fs.existsSync(path.join(__dirname, '..', 'app', 'renderer', d.image)) && d.brief.length > 200 && d.brief.length <= 4000) &&
    base.systems.every((d) => d.group === 'system' && d.source && d.license) && !('builtin' in base) && !('skills' in base),
    JSON.stringify(shippedAll.filter((d) => !fs.existsSync(path.join(__dirname, '..', 'app', 'renderer', d.image))).map((d) => d.image)));
  check('every shipped design is listed with the small cover its pane row shows, and that file exists',
    shippedAll.every((d) => d.thumb === 'designs/thumbs/' + d.id + '.jpg' && fs.existsSync(path.join(__dirname, '..', 'app', 'renderer', d.thumb))),
    JSON.stringify(shippedAll.filter((d) => !d.thumb).map((d) => d.id)));
  const gotSys = designs.get('Swiss International');
  const gotSec = designs.get('NeoBrutalism', 'Typography');
  const gotTpl = designs.get('8-Bit Orbit');
  check('design_get: a design system comes back whole with its tokens and component CSS, a section on its own, a long template as its short version',
    gotSys.ok && /--color-vermilion: #e63922/i.test(gotSys.tokens) && /Component CSS/.test(gotSys.text) && /Do's and Don'ts/.test(gotSys.text) &&
    gotSec.ok && gotSec.section === 'Typography' && gotSec.text.length > 100 && gotSec.text.length < 4000 &&
    gotTpl.ok && gotTpl.sections.length > 3 && /short version/.test(gotTpl.note) && /:root/.test(gotTpl.text) &&
    !designs.get('no such design').ok && !designs.get('Swiss International', 'No Such Section').ok && /Sections:/.test(designs.get('Swiss International', 'No Such Section').error),
    JSON.stringify({ sys: gotSys.ok, sec: gotSec.ok, tpl: gotTpl.ok && gotTpl.sections }));
  check('a name ends where a word does and a part of a name is found only when it is unique',
    designs.find('swiss').entry.id === 'swiss-grid' && designs.find('neobrutal').entry.id === 'neobrutalism' && designs.find('ui').error && /More than one|No design/.test(designs.find('ui').error),
    JSON.stringify(designs.find('ui')).slice(0, 200));
  harness.setRoot(ws);
  const usedSys = designs.use('Swiss International', ws);
  const usedTpl = designs.use('8-Bit Orbit', ws);
  check('design_use copies a design into the workspace: DESIGN.md, and a template\'s template.html',
    usedSys.ok && fs.existsSync(path.join(ws, 'design', 'swiss-grid', 'DESIGN.md')) && /#e63922/i.test(file('design/swiss-grid/DESIGN.md')) &&
    usedTpl.ok && fs.existsSync(path.join(ws, 'design', '8-bit-orbit', 'template.html')) && usedTpl.files[0] === 'design/8-bit-orbit/DESIGN.md' && !designs.use('Swiss International', path.join(ws, 'nope')).ok && !designs.use('Swiss International', '').ok,
    JSON.stringify([usedSys, usedTpl.files]));
  const saved = await designs.save({
    name: 'Test copper', description: 'Warm editorial test.', style: 'Editorial', colors: ['#2b1a12', '#e8dcc8'], fonts: ['Georgia'],
    guide: 'Use #2b1a12 for the page and #e8dcc8 for text. Headlines Georgia 48/1.1, body 16/1.6. Radius 0. One accent bar. Do keep it flat; avoid shadows.',
    html: '<!doctype html><body style="margin:0;background:#2b1a12;color:#e8dcc8;font:48px Georgia;display:grid;place-items:center;height:100vh">Copper</body>',
  });
  const after = designs.list();
  check('a design made here is rendered into a preview and listed as custom',
    saved.ok && after.custom.length === 1 && after.custom[0].name === 'Test copper' && /^data:image\/png;base64,/.test(after.custom[0].image),
    JSON.stringify(saved).slice(0, 400));
  check('a custom design reads as its style guide and copies in as a DESIGN.md',
    /#2b1a12/.test(designs.get('Test copper').guide) && designs.use('Test copper', ws).ok && /Georgia/.test(file('design/' + saved.design.id + '/DESIGN.md')));
  check('and it can be removed again', designs.remove(saved.design.id).ok && designs.list().custom.length === 0);
  harness.setDesignHost({ list: () => designs.list(), get: (n, s) => designs.get(n, s), use: (n, r) => designs.use(n, r), save: (i) => designs.save(i) });
  const designListed = json(await harness.call('main', 'design_list', {}));
  const designForManager = json(await harness.call('m1', 'design_list', {}));
  check('the lead and its managers can list the library: systems, slide templates and custom',
    designListed && designListed.systems.length === 23 && designListed.templates.length >= 30 && Array.isArray(designListed.custom) &&
    designForManager && designForManager.systems.length === 23 && designListed.systems.some((d) => d.name === 'Swiss International' && d.description),
    JSON.stringify(designListed).slice(0, 200));
  const viaGet = await harness.call('main', 'design_get', { name: 'TuiCss', section: 'Overview' });
  const viaGetBad = await harness.call('main', 'design_get', { name: 'nothing like it' });
  fs.rmSync(path.join(ws, 'design'), { recursive: true, force: true });
  const viaUse = await harness.call('main', 'design_use', { name: '98.css' });
  check('design_get and design_use run through the harness: a section, an error for an unknown name, a copy into the workspace',
    viaGet && /TuiCss/i.test(viaGet.text) && viaGetBad && viaGetBad.error && viaUse && viaUse.copied && viaUse.read === 'design/98css/DESIGN.md' && /design\/98css\/DESIGN\.md/.test(viaUse.note) && fs.existsSync(path.join(ws, 'design', '98css', 'DESIGN.md')),
    JSON.stringify([viaGet && viaGet.text && viaGet.text.slice(0, 80), viaGetBad, viaUse]));
  const toolNames = (role, opts) => harness.defsFor(role, opts).map((d) => d.name);
  check('every role that builds can read a design and copy it in, only the lead and its managers can save one (when the conversation is about saving one), planning only reads',
    ['design_list', 'design_get', 'design_use'].every((n) => toolNames('worker').includes(n) && toolNames('main').includes(n) && toolNames('manager').includes(n)) &&
    !toolNames('worker').includes('design_save') && toolNames('main').includes('design_save') && toolNames('manager').includes('design_save') &&
    toolNames('main', { plan: true }).includes('design_get') && !toolNames('main', { plan: true }).includes('design_use') &&
    !toolNames('manager', { scoped: true, design: true }).includes('design_save') && toolNames('manager', { scoped: true, design: true, saveDesign: true }).includes('design_save'),
    toolNames('worker').join(','));

  /* ---------- N. AI work mode: one agent does the whole job ---------- */
  console.log('\nN. one-agent work mode');
  swarm.reset(); mock.reset();
  harness.setRoot(ws);
  const leadDefs = harness.defsFor('main').map((d) => d.name);
  const soloDefs = harness.defsFor('main', { solo: true }).map((d) => d.name);
  check('in subagent mode the lead is offered the team, subagent and board tools',
    ['team_start', 'subagent_spawn', 'subagent_wait', 'board_post', 'blueprint_write'].every((n) => leadDefs.includes(n)),
    leadDefs.join(','));
  check('in one-agent mode those tools are gone and the working tools stay',
    !soloDefs.some((n) => /^(team_|subagent_|board_|blueprint_)/.test(n)) && ['read', 'write', 'edit', 'list', 'glob', 'grep', 'shell', 'todo_write', 'page_check'].every((n) => soloDefs.includes(n)),
    soloDefs.join(','));

  // tools that wait for the work to need them (assembleDefs: the web, skills, fonts and video scopes; unlockFrom)
  const namesOf = (role, o) => harness.defsFor(role, o).map((d) => d.name);
  harness.resetSkillTracking();
  const plainLead = namesOf('main', { scoped: true }), webLead = namesOf('main', { scoped: true, web: true });
  const plainWorker = namesOf('worker', { scoped: true, design: true }), writerWorker = namesOf('worker', { scoped: true, design: true, skillWriter: true });
  check('scoped, the page checks come with web work and skill_save with skill work; a plain request goes without both',
    !plainLead.includes('page_check') && !plainLead.includes('page_audit') && webLead.includes('page_check') && webLead.includes('page_audit')
      && plainLead.includes('get_skill') && !plainLead.includes('skill_save') && !plainWorker.includes('skill_save') && !plainWorker.includes('page_check')
      && writerWorker.includes('skill_save') && namesOf('main', { scoped: true, skills: true }).includes('skill_save'),
    JSON.stringify({ plainLead, plainWorker }));
  const revBefore = harness.toolsRevision();
  await harness.call('main', 'write', { path: 'gate/index.html', content: '<!doctype html><title>gate</title>' });
  const afterPage = namesOf('main', { scoped: true }), workerAfterPage = namesOf('worker', { scoped: true, design: true });
  await harness.call('main', 'get_skill', { id: 'skill-creator' });
  const afterSkill = namesOf('main', { scoped: true });
  harness.resetSkillTracking();
  const nextTurn = namesOf('main', { scoped: true });
  check('writing a page turns the page checks on for every agent (the swarm\'s cached lists renew), reading skill-creator turns on skill_save, and the next turn starts without them',
    afterPage.includes('page_check') && afterPage.includes('page_audit') && workerAfterPage.includes('page_check') && harness.toolsRevision() > revBefore
      && afterSkill.includes('skill_save') && !nextTurn.includes('page_check') && !nextTurn.includes('skill_save'),
    JSON.stringify({ afterPage, afterSkill, nextTurn }));
  await harness.call('main', 'list', { path: 'gate' });
  const afterLook = namesOf('main', { scoped: true });
  harness.resetSkillTracking();
  check('seeing a page in the project (a list, glob, grep or read that shows one) turns the page checks on too', afterLook.includes('page_check'), afterLook.join(','));
  harness.resetSkillTracking(['page_check', 'page_audit']);
  const keptTurn = namesOf('main', { scoped: true });
  const keptSession = harness.createSessionContext({ studio: 'base', root: ws, unlocked: ['page_check', 'page_audit'] }).defsFor('main', { solo: true, scoped: true }).map((d) => d.name);
  harness.resetSkillTracking();
  check('a turn can start with the tools its conversation turned on before (team and one-agent harness)',
    keptTurn.includes('page_check') && keptTurn.includes('page_audit') && keptSession.includes('page_check') && !namesOf('main', { scoped: true }).includes('page_check'),
    JSON.stringify({ keptTurn, keptSession }));
  // in a team, one agent's page does not change the tools of an agent at work (tools come first in what a provider
  // caches): the writer gets the page checks from its next round, an agent that starts later from its first, the lead too
  const gated = (agent) => namesOf('worker', { scoped: true, design: true, gateAgent: agent });
  const runningBefore = gated('m1.w1'), writerBefore = gated('m1.w2');
  await harness.call('m1.w2', 'write', { path: 'gate/b.html', content: '<!doctype html><title>b</title>' });
  const runningAfter = gated('m1.w1'), writerAfter = gated('m1.w2'), later = gated('m1.w3'), leadAfter = namesOf('main', { scoped: true, gateAgent: 'main' });
  harness.resetSkillTracking();
  check('a page one team agent writes turns the page checks on for it, the agents that start later and the lead, not for one already at work',
    runningBefore.join() === runningAfter.join() && !runningAfter.includes('page_check') && !writerBefore.includes('page_check') && writerAfter.includes('page_check')
      && later.includes('page_check') && later.includes('page_audit') && leadAfter.includes('page_check'),
    JSON.stringify({ runningAfter: runningAfter.includes('page_check'), writerAfter: writerAfter.includes('page_check'), later: later.includes('page_check'), lead: leadAfter.includes('page_check') }));
  // Through the chat: a page written in one turn keeps the page checks in the next turn of the same conversation, so
  // the tool list, which comes first in every request, does not shrink back and drop the history's prompt cache.
  mock.brain = (r) => (r.who !== 'lead' ? { text: 'unexpected helper' } : r.step === 0 && /write the gate/.test(r.last) ? { calls: [c('write', { path: 'gate/index.html', content: '<!doctype html><title>gate</title>' })] } : { text: 'Done.' });
  const evU1 = await turn([{ role: 'user', content: 'write the gate' }], 'session-unlock', { work: 'agent' });
  const u1 = mock.log.filter((e) => e.who === 'lead');
  const evU2 = await turn([{ role: 'user', content: 'write the gate' }, { role: 'assistant', content: 'Done.' }, { role: 'user', content: 'thanks, now say hi' }], 'session-unlock', { work: 'agent' });
  const u2 = mock.log.filter((e) => e.who === 'lead').pop();
  const evU3 = await turn([{ role: 'user', content: 'say hi' }], 'session-unlock-new', { work: 'agent' });
  const u3 = mock.log.filter((e) => e.who === 'lead').pop();
  check('tools a conversation turned on stay on in its next turn, and a new conversation starts without them',
    !errorOf(evU1) && !errorOf(evU2) && !errorOf(evU3) && u1.length >= 2 && !u1[u1.length - 2].tools.includes('page_check') && u1[u1.length - 1].tools.includes('page_check') &&
    u2.tools.includes('page_check') && u2.tools.join() === u1[u1.length - 1].tools.join() && !u3.tools.includes('page_check'),
    [errorOf(evU1), errorOf(evU2), errorOf(evU3)].join(' ') + ' | ' + JSON.stringify(u1.slice(-2).map((e) => e.tools.filter((n) => /^page_/.test(n)))) + ' | u2 ' + (u2 && u2.tools.filter((n) => /^page_/.test(n))) + ' | u3 ' + (u3 && u3.tools.filter((n) => /^page_/.test(n))));
  fs.rmSync(path.join(ws, 'gate'), { recursive: true, force: true });
  const dctx = harness.createSessionContext({ studio: 'design', root: ws });
  const RARE_D = /^(?:export_artifact|decompose_to_ui_kit|design_save|present|goal_set)$/;
  const dNames = (o) => dctx.defsFor('main', o).map((d) => d.name).filter((n) => RARE_D.test(n)).sort();
  const dPlain = dNames({ scoped: true, design: true, web: true });
  const dAsked = dNames({ scoped: true, design: true, web: true, export: true, kit: true, saveDesign: true });
  const dAll = dNames({});
  check('the Design Studio keeps export, UI kit and design_save until the conversation asks for them, never offers present or goal_set, and job tools only with a job',
    dPlain.length === 0 && dAsked.join() === 'decompose_to_ui_kit,design_save,export_artifact' && dAll.join() === 'decompose_to_ui_kit,design_save,export_artifact',
    JSON.stringify({ dPlain, dAsked, dAll }));
  await dctx.call('main', 'shell', { command: 'echo hi', background: true });
  const dAfterJob = dctx.defsFor('main', { scoped: true, design: true, web: true }).map((d) => d.name).filter((n) => /^job_/.test(n)).sort();
  const freshJobs = harness.createSessionContext({ studio: 'base', root: ws });
  const noJobYet = harness.jobs().some((j) => j.status === 'running') || !freshJobs.defsFor('main', { solo: true, scoped: true }).some((d) => /^job_/.test(d.name));
  check('a background job turns job_output, job_input and job_kill on (and they are not offered before one exists)', dAfterJob.join() === 'job_input,job_kill,job_output' && noJobYet, dAfterJob.join());
  const s1 = await dctx.call('main', 'skill', { name: 'craft-polish' }), s2 = await dctx.call('main', 'skill', { name: 'craft-polish' });
  const dctx2 = harness.createSessionContext({ studio: 'design', root: ws }), s3 = await dctx2.call('main', 'skill', { name: 'craft-polish' });
  check('a design skill is sent once per turn, and again in a new turn (not "already loaded" about a skill the new chat never saw)',
    typeof s1 === 'string' && s1.length > 200 && /already loaded above in this turn/.test(String(s2)) && s3 === s1, JSON.stringify([String(s1).slice(0, 80), String(s2).slice(0, 120), String(s3).slice(0, 80)]));
  fs.rmSync(path.join(ws, 'solo.txt'), { force: true });
  const soloTodo = (status) => c('todo_write', { todos: [{ content: 'Verify solo.txt', status }] });
  mock.brain = (r) => {
    if (r.who !== 'lead') return { text: 'unexpected helper' };
    if (r.step === 0) return { calls: [c('skill_get', { id: 'test-and-verify' }), soloTodo('in_progress'), c('write', { path: 'solo.txt', content: 'made by one agent\n' })] };
    if (r.step === 1) return { text: 'Made solo.txt; it holds one line.' };
    if (r.step === 2) return { calls: [c('read', { path: 'solo.txt' }), c('read', { path: 'solo.txt' }), c('read', { path: 'solo.txt' }), soloTodo('completed')] };
    return { text: 'Verified the file contents.' };
  };
  const evN = await turn([{ role: 'user', content: 'make solo.txt' }], 'session-n', { work: 'agent' });
  const reqN = mock.log.filter((e) => e.who === 'lead').pop();
  const toolsN = reqN ? reqN.tools : [];
  const saidN = evN.filter((e) => e.type === 'delta').map((e) => e.text).join('');
  check('one-agent mode sends a solo harness: no lead instructions and no team tools',
    reqN && /You are an AI agent powered by Zenith, running on the Lead model/.test(reqN.sys) && !/You are the lead of a team/.test(reqN.sys) && !/team_start/.test(reqN.sys) &&
    !toolsN.some((n) => /^(team_|subagent_|board_|blueprint_)/.test(n)) && toolsN.includes('write') && toolsN.includes('shell'),
    reqN ? reqN.sys.slice(0, 300) + ' TOOLS ' + toolsN.join(',') : 'no request');
  check('it builds the whole thing itself: the file is written and the answer is its own',
    !errorOf(evN) && file('solo.txt') === 'made by one agent\n' && /Made solo\.txt/.test(saidN) && swarm.list().length === 0,
    errorOf(evN) || file('solo.txt') + ' | ' + saidN.slice(0, 300) + ' | agents ' + swarm.list().length);
  check('the solo system prompt advertises skills and verification before completion',
    reqN && /- test-and-verify:/.test(reqN.sys) && /- house-style \[extension\]:/.test(reqN.sys) && /real entry point/.test(reqN.sys) && /change the approach, not retry it/.test(reqN.sys) &&
    toolTexts('lead').some((t) => /representative|request, blueprint and done-when/.test(t)), reqN && reqN.sys.slice(0, 1300));
  check('a solo turn with an open checklist gets one follow-up on the same model and a repeat-call advisory',
    evN.filter((e) => e.type === 'step' && e.text === 'Reviewing open checklist items').length === 1 &&
    evN.some((e) => e.type === 'todo' && e.todos[0]?.status === 'completed') && /Verified the file contents/.test(saidN) &&
    toolTexts('lead').some((t) => /third time you have made exactly this call/.test(t)), saidN);

  mock.brain = (r) => ({ text: 'Incognito backend solo answer from ' + r.who });
  const evIncog = await turn([{ role: 'user', content: 'private check' }], 'session-incog', { work: 'subagents', incognito: true });
  const reqIncog = mock.log.filter((e) => e.who === 'lead').pop();
  const toolsIncog = reqIncog ? reqIncog.tools : [];
  check('incognito: true forces solo harness and strips all team/subagent tools even if work=subagents',
    !errorOf(evIncog) && reqIncog && !/You are the lead of a team/.test(reqIncog.sys) &&
    !toolsIncog.some((n) => /^(team_|subagent_|board_|blueprint_)/.test(n)) && swarm.list().length === 0,
    reqIncog ? toolsIncog.join(',') : 'no request');
  mock.brain = (r) => (r.who === 'lead' ? { text: 'Team mode again.' } : { text: 'ok' });
  const evN2 = await turn([{ role: 'user', content: 'make solo.txt' }, { role: 'assistant', content: saidN }, { role: 'user', content: 'just answer' }], 'session-n');
  const reqN2 = mock.log.filter((e) => e.who === 'lead').pop();
  check('a later message without the mode still runs the subagent harness',
    !errorOf(evN2) && reqN2 && /You are the lead of a team/.test(reqN2.sys) && reqN2.tools.includes('team_start'),
    reqN2 ? reqN2.tools.join(',') : 'no request');

  swarm.reset(); mock.reset();
  const nl = mock.log;
  const planN = await turn([{ role: 'user', content: 'plan the change' }], 'session-n-plan', { work: 'agent', mode: 'plan', brain: true });
  const reqPlanN = nl.find((r) => r.who === 'lead');
  check('read-only planning with Brain mode has read guidance and capabilities only',
    !errorOf(planN) && reqPlanN && /read-only tools/.test(reqPlanN.sys) && /brain_search/.test(reqPlanN.sys) && !/brain_write|team_start|Call present/.test(reqPlanN.sys) &&
    reqPlanN.tools.includes('brain_read') && !reqPlanN.tools.some((t) => ['brain_write', 'brain_task', 'shell', 'write', 'team_start'].includes(t)),
    reqPlanN && reqPlanN.tools.join(','));

  const realTurn = engine.turn;
  const cliTurns = [];
  try {
    engine.turn = async (o) => {
      cliTurns.push(o);
      o.cli.ref = 'prior-cli-session';
      o.cli.model = o.model.id;
      o.onText('Okay.');
      return 'Okay.';
    };
    const sub = { group: 'subs', provider: 'claude-code', id: 'cli-test', name: 'CLI test' };
    const user = (content) => ({ role: 'user', content });
    const answer = { role: 'assistant', content: 'Okay.' };
    await turn([user('first')], 'session-n-cli', { model: sub });
    await turn([user('first'), answer, user('switch to Agent')], 'session-n-cli', { model: sub, work: 'agent' });
    await turn([user('first'), answer, user('switch to Agent'), answer, user('keep going')], 'session-n-cli', { model: sub, work: 'agent' });
  } finally { engine.turn = realTurn; }
  check('an existing CLI conversation gets its new work instructions once when the mode changes',
    cliTurns.length === 3 && cliTurns[0].tools.some((t) => t.name === 'team_start') && !cliTurns[1].tools.some((t) => t.name === 'team_start') &&
    /These instructions apply from this turn onward:[\s\S]*running on the CLI test model[\s\S]*Latest user message:\s*switch to Agent/.test(cliTurns[1].resumeInput) &&
    !/team_start/.test(cliTurns[1].resumeInput) && cliTurns[2].resumeInput === 'keep going', cliTurns[1]?.resumeInput.slice(0, 300));

  const hooksN = require('../app/hooks.cjs');
  mock.brain = (r) => {
    if (r.who === 'lead') return { text: 'Finished with the selected mode.' };
    if (r.step !== 0) return { text: '{"ok":true}' };
    return { calls: [c('read', { path: 'solo.txt' }), c('write', { path: 'hook-write.txt', content: 'unexpected write' })] };
  };
  try {
    hooksN.setSource(() => [{ plugin: 'first-hook', event: 'UserPromptSubmit', kind: 'agent', prompt: 'Inspect solo.txt and answer with a judgment.', timeout: 20 }]);
    const elsewhere = path.join(tmp, 'elsewhere'); fs.mkdirSync(elsewhere, { recursive: true });
    for (const work of ['agent', 'subagents']) {
      mock.reset();
      // a one-agent turn never sets the swarm's folder: left at another project, the hook must still read this one
      if (work === 'agent') harness.setRoot(elsewhere);
      const selected = { ...LEAD, id: 'first-hook-' + work };
      const events = await turn([{ role: 'user', content: 'check the existing file' }], selected.id, { model: selected, work });
      harness.setRoot(ws);
      const hookRequest = mock.log[0];
      check('a first-message hook uses the selected ' + work + ' model and can only read',
        !errorOf(events) && hookRequest?.who === 'other' && hookRequest.model === selected.id && hookRequest.tools.includes('read') && !hookRequest.tools.includes('write') &&
        toolTexts('other').some((t) => /made by one agent/.test(t)) && toolTexts('other').some((t) => /write is not available/.test(t)) && file('hook-write.txt') === null,
        toolTexts('other').join(' | '));
    }
  } finally { hooksN.setSource(null); }

  /* ---------- O. decision model: granted per agent, never global ---------- */
  console.log('\nO. decision model grants');
  const dflt = harness.defsFor('main', {}).map((d) => d.name);
  const granted = harness.defsFor('main', { decision: true }).map((d) => d.name);
  const boss = harness.defsFor('manager', { grant: true, decision: true }).map((d) => d.name);
  const workerDflt = harness.defsFor('worker', {}).map((d) => d.name);
  check('no agent gets the decision model unless the lead hands one out',
    !dflt.includes('decision_ask') && !workerDflt.includes('decision_ask') && !dflt.includes('decision_grant'),
    'main: ' + dflt.filter((n) => /^decision/.test(n)).join(',') + ' worker: ' + workerDflt.filter((n) => /^decision/.test(n)).join(','));
  check('a granted agent gets decision_ask but not the granting tool', granted.includes('decision_ask') && !granted.includes('decision_grant'), granted.filter((n) => /^decision/.test(n)).join(','));
  const soloDecision = harness.defsFor('main', { solo: true, decision: true, grant: true });
  check('Agent mode can use the decision model without access to the team grant tool', soloDecision.some((d) => d.name === 'decision_ask') && !soloDecision.some((d) => d.name === 'decision_grant'));
  check('the lead and managers can grant and revoke it for their agents', boss.includes('decision_grant') && boss.includes('decision_ask'), boss.filter((n) => /^decision/.test(n)).join(','));
  check('plan mode stays read-only', !harness.defsFor('main', { plan: true, decision: true, grant: true }).some((d) => /^decision_/.test(d.name)), 'plan');
  check('the decision provider is its own kind, apart from the chat providers',
    providers.list().some((p) => p.id === 'typesafe' && p.kind === 'decision') && providers.list().filter((p) => p.kind === 'chat').every((p) => p.id !== 'typesafe'),
    JSON.stringify(providers.list()));

  /* ---------- P. files handed over ---------- */
  console.log('\nP. files handed over');
  const sink = [];
  harness.setSink((ev) => sink.push(ev));
  fs.writeFileSync(path.join(ws, 'deck.html'), '<h1>Deck</h1>\n');
  const told = await harness.call('main', 'present', { files: [{ path: 'deck.html', description: 'The deck' }, { path: 'ghost.pdf' }, { path: '../outside.txt' }] });
  const hand = sink.filter((e) => e.type === 'present').pop();
  check('present hands a real file to the chat and names what it could not hand over',
    Boolean(hand) && hand.files.length === 1 && hand.files[0].name === 'deck.html' && hand.files[0].size > 0 &&
    hand.files[0].description === 'The deck' && /ghost\.pdf/.test(String(told)) && /outside\.txt/.test(String(told)),
    JSON.stringify(hand || null) + ' | ' + String(told));
  check('every working agent can hand files over, plan mode cannot',
    ['main', 'manager', 'worker'].every((r) => harness.defsFor(r, {}).some((d) => d.name === 'present')) &&
    !harness.defsFor('main', { plan: true }).some((d) => d.name === 'present'));
  check('present says it in one line for the thought trail',
    harness.describe('present', { files: [{ path: 'a' }, { path: 'b' }] }) === 'Handed over 2 files',
    String(harness.describe('present', { files: [{ path: 'a' }, { path: 'b' }] })));

  /* ---------- Q. the brains: vaults every agent of a project can read and write ---------- */
  console.log('\nQ. the brains');
  swarm.reset(); mock.reset();
  harness.setRoot(ws);
  harness.setBrain(true);
  const brain = require('../app/brain.cjs');
  const brainsDir = path.join(ws, 'Brains');
  check('a project starts without a brain and the prompt says to make one',
    brain.brainNames().length === 0 && /no brain yet/.test(harness.brainPrompt({ full: false })) && /brain_new/.test(harness.brainPrompt({ full: false })),
    harness.brainPrompt({ full: false }).slice(-300));
  const mainBrain = harness.defsFor('main', {}).map((d) => d.name);
  const workerBrain = harness.defsFor('worker', {}).map((d) => d.name);
  const planBrain = harness.defsFor('main', { plan: true }).map((d) => d.name);
  const TOOLS = ['brain_search', 'brain_read', 'brain_list', 'brain_write', 'brain_new', 'brain_group'];
  check('every working role gets the brain tools while Brain mode is on',
    TOOLS.every((n) => mainBrain.includes(n) && workerBrain.includes(n)),
    mainBrain.filter((n) => n.startsWith('brain_')).join(',') + ' / ' + workerBrain.filter((n) => n.startsWith('brain_')).join(','));
  check('plan mode may read the brains but never write or make one',
    ['brain_search', 'brain_read', 'brain_list'].every((n) => planBrain.includes(n)) && !planBrain.includes('brain_write') && !planBrain.includes('brain_new') && !planBrain.includes('brain_group'),
    planBrain.filter((n) => n.startsWith('brain_')).join(','));

  const made = String(await harness.call('main', 'brain_new', { name: 'Auth', purpose: 'What we know about signing in.' }));
  const madeTwice = await harness.call('main', 'brain_new', { name: 'auth' });
  const madeBilling = String(await harness.call('main', 'brain_new', { name: 'Billing' }));
  check('brain_new makes a vault with a Home note, and refuses a second brain of the same name',
    /Made the brain “Auth”/.test(made) && fs.existsSync(path.join(brainsDir, 'Auth', 'Home.md')) && /What we know about signing in\./.test(file('Brains/Auth/Home.md')) &&
    madeTwice && /already/.test(madeTwice.error || '') && /Made the brain “Billing”/.test(madeBilling),
    made + ' | ' + JSON.stringify(madeTwice));

  const wrote = String(await harness.call('main', 'brain_write', { brain: 'Auth', path: 'Decisions/Refresh tokens rotate on use.md', summary: 'A refresh token dies after one use.', body: 'A refresh token dies after one use, so a stolen one stops working.\n\n- part of [[Home]]\n- uses [[Session service]]' }));
  check('a written note names its brain, is listed in Home, and the answer names dead links',
    /Created \[Auth\] Decisions\/Refresh tokens rotate on use\.md/.test(wrote) && /Listed in Home\.md/.test(wrote) && /Dead links: \[\[Session service\]\]/.test(wrote) &&
    /## Decisions\n- \[\[Refresh tokens rotate on use\]\]/.test(file('Brains/Auth/Home.md')),
    wrote + ' | ' + file('Brains/Auth/Home.md'));
  check('the first note in a folder opens its group, and the answer says so',
    /New group “Decisions” \(blue\)\. Choose another colour with brain_group/.test(wrote) && /path:Decisions\//.test(file('Brains/Auth/.zenith/graph.json') || ''),
    wrote + ' | ' + file('Brains/Auth/.zenith/graph.json'));
  const rootNote = String(await harness.call('main', 'brain_write', { brain: 'Auth', path: 'Loose thought.md', body: 'A note at the root.' + String.fromCharCode(10) + String.fromCharCode(10) + '- part of [[Home]]' + String.fromCharCode(10) + '- see [[Refresh tokens rotate on use]]' }));
  check('a note at the root is told to move into a group folder', /This note is in no group: move it into a folder/.test(rootNote), rootNote);
  const grouped = String(await harness.call('main', 'brain_group', { brain: 'Auth', folder: 'Decisions', color: 'green' }));
  const groupedBad = await harness.call('main', 'brain_group', { brain: 'Auth', folder: 'Decisions', color: 'teal' });
  const ungrouped = String(await harness.call('main', 'brain_group', { brain: 'Auth', folder: 'Decisions', remove: true }));
  await harness.call('main', 'brain_group', { brain: 'Auth', folder: 'Decisions', color: 'green' });
  check('brain_group colours a folder, refuses a colour that does not exist, and can take a group off',
    /Group “Decisions” is green\. \[Auth\] groups: Decisions \(green\)/.test(grouped) && groupedBad && /Colour is one of/.test(groupedBad.error || '') &&
    /Took off the group “Decisions”/.test(ungrouped) && harness.describe('brain_group', { folder: 'Gotchas', color: 'red' }) === 'Coloured Gotchas red',
    grouped + ' | ' + JSON.stringify(groupedBad) + ' | ' + ungrouped);
  await harness.call('main', 'brain_write', { brain: 'Billing', path: 'Facts/Invoices are monthly.md', body: 'Invoices go out on the first of the month; a token is not involved.\n\n- part of [[Home]]\n- see [[Home]]' });

  const foundAll = String(await harness.call('worker', 'brain_search', { query: 'token' }));
  const foundOne = String(await harness.call('worker', 'brain_search', { query: 'token', brain: 'Billing' }));
  const foundNone = String(await harness.call('worker', 'brain_search', { query: 'zebra' }));
  check('a search covers every brain of the project, or one when asked',
    /\[Auth\] Decisions\/Refresh tokens rotate on use\.md/.test(foundAll) && /\[Billing\] Facts\/Invoices are monthly\.md/.test(foundAll) &&
    !/\[Auth\]/.test(foundOne) && /\[Billing\]/.test(foundOne) && /Nothing recorded/.test(foundNone),
    foundAll + ' | ' + foundOne + ' | ' + foundNone);

  const readOther = String(await harness.call('worker', 'brain_read', { path: 'Facts/Invoices are monthly.md' }));
  const readNamed = String(await harness.call('worker', 'brain_read', { brain: 'Auth', path: 'Decisions/Refresh tokens rotate on use.md' }));
  const brainsListed = String(await harness.call('main', 'brain_list', {}));
  const listedOne = String(await harness.call('main', 'brain_list', { brain: 'Billing' }));
  const noBrain = await harness.call('main', 'brain_list', { brain: 'Nope' });
  check('a note is found in whichever brain holds it, and the list shows every brain',
    /\[Billing\] Facts\/Invoices are monthly\.md/.test(readOther) && /Refresh tokens rotate on use/.test(readNamed) &&
    /Brains in this project: Auth \(\d+\) ← selected, Billing \(\d+\)/.test(brainsListed) && /Billing — \d+ notes?/.test(listedOne) && noBrain && /No brain called/.test(noBrain.error || ''),
    readOther.slice(0, 120) + ' | ' + brainsListed.slice(0, 200) + ' | ' + JSON.stringify(noBrain) + ' | one: ' + listedOne.slice(0, 120) + ' | named: ' + readNamed.slice(0, 80));
  const tooLong = await harness.call('main', 'brain_write', { brain: 'Auth', path: 'big.md', body: 'x'.repeat(brain.MAX_CHARS + 1) });
  check('the short-note rule is enforced by the tool, not only asked for in the prompt',
    tooLong && tooLong.error && /Too long/.test(tooLong.error) && !fs.existsSync(path.join(brainsDir, 'Auth', 'big.md')), JSON.stringify(tooLong));
  check('the thought trail names the brain a note went to',
    harness.describe('brain_write', { brain: 'Auth', path: 'Gotchas/x.md' }) === 'Wrote Auth › Gotchas/x.md' && harness.describe('brain_new', { name: 'Auth' }) === 'Made the brain Auth',
    harness.describe('brain_write', { brain: 'Auth', path: 'Gotchas/x.md' }));

  const sysOn = harness.brainPrompt({ full: true });
  check('the brain instructions carry the brains, the moments to read and write, and the four skills',
    /Brain mode is on/.test(sysOn) && /Brains in this project \(2\): Auth \(\d+ notes?\), Billing/.test(sysOn) && /Read first/.test(sysOn) && /Write in the same step as the work/.test(sysOn) && /colours its folders/.test(sysOn) && /groups: Decisions \(green\)/.test(sysOn) &&
    ['Start a brain', 'Write a brain note', 'Link and organise the brain', 'Keep the brain useful'].every((t) => sysOn.includes('## Skill: ' + t)) && !/Tag the brain/.test(sysOn),
    sysOn.slice(0, 300));
  check('a worker gets the rules without the full skill library',
    /Brain mode is on/.test(harness.brainPrompt({ full: false })) && !/## Skill:/.test(harness.brainPrompt({ full: false })));
  check('the brain skills are shown only while Brain mode is on',
    /brain-keep/.test(library.skillList(null, { brain: true })) && !/brain-keep/.test(library.skillList(null, { brain: false })));

  mock.brain = (r) => {
    if (r.who === 'lead') {
      if (r.step === 0) return { calls: [c('team_start', { plan: 'One scout reads the brains and writes one note. Facts/ is its own.', managers: [
        { name: 'Brain Scout', role: 'researcher', task: 'Search the brains for token decisions, read the best note, and add Facts/Auth is checked in the session service.md with what you learned.', done_when: ['the note exists', 'the report says what the brains held'], files: ['Facts/'] },
      ] })] };
      return waitLoop(r, 'The brain was used.');
    }
    if (r.name === 'Brain Scout') {
      if (r.step === 0) return { calls: [c('brain_search', { query: 'refresh token' })] };
      if (r.step === 1) return { calls: [c('brain_write', { brain: 'Auth', path: 'Facts/Auth is checked in the session service.md', summary: 'Auth lives in src/auth.ts.', body: 'Auth is checked in src/auth.ts; the refresh token is rotated there.\n\n- part of [[Home]]\n- see [[Refresh tokens rotate on use]]' })] };
      if (r.step === 2) return { calls: [c('brain_read', { path: 'Facts/Auth is checked in the session service.md' })] };
      return { text: 'The brain already held the refresh-token decision; the new note links it.' };
    }
    return { text: 'unexpected agent' };
  };
  const evQ = await turn([{ role: 'user', content: 'use the brain for the auth work' }], 'session-q', { brain: true });
  const leadQ = mock.log.filter((e) => e.who === 'lead').pop();
  const scoutQ = mock.log.filter((e) => e.who === 'm1').pop();
  const scoutSaid = scoutQ ? scoutQ.messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n') : '';
  const noteQ = file('Brains/Auth/Facts/Auth is checked in the session service.md');
  check('Brain mode sends the rules and the tools with the message',
    leadQ && /Brain mode is on/.test(leadQ.sys) && leadQ.tools.includes('brain_write') && leadQ.tools.includes('brain_search') && leadQ.tools.includes('brain_new'),
    leadQ ? leadQ.sys.slice(-600) + ' TOOLS ' + leadQ.tools.join(',') : 'no request');
  check('a subagent starts with the brain prompt and can search, write and read the brains',
    scoutQ && /Brain mode is on/.test(scoutQ.sys) && /## Skill: Write a brain note/.test(scoutQ.sys) && scoutQ.tools.includes('brain_write') &&
    /Refresh tokens rotate on use/.test(scoutSaid) && noteQ && /\[\[Refresh tokens rotate on use\]\]/.test(noteQ),
    (scoutQ ? scoutQ.sys.slice(-400) : 'no scout') + ' | wrote: ' + String(noteQ).slice(0, 200));
  check('the lead sees the job through and the brain write does not break it',
    !errorOf(evQ) && /brain was used/i.test(evQ.filter((e) => e.type === 'delta').map((e) => e.text).join('')) && !!noteQ,
    errorOf(evQ) + ' ' + evQ.map((e) => e.type + ':' + e.text).join(' | ').slice(0, 300));
  // The brain's live state (brains, latest notes, task lists) rides with the request, so the lead's system prompt stays
  // the same from turn to turn while agents write notes, and the provider's cache keeps the whole history warm.
  const BRAIN_NOW = '[Zenith: the brain as this message is sent]';
  const userTexts = (e) => (e ? e.messages.filter((m) => m.role === 'user').map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))) : []);
  const leadBn1 = mock.log.find((e) => e.who === 'lead' && userTexts(e).some((t) => t.includes('use the brain for the auth work')));
  const saidBn = evQ.filter((e) => e.type === 'delta').map((e) => e.text).join('');
  mock.brain = (r) => (r.who === 'lead' ? { text: 'The brain holds the token decision and the new fact.' } : { text: 'unexpected agent' });
  const evBn2 = await turn([{ role: 'user', content: 'use the brain for the auth work' }, { role: 'assistant', content: saidBn }, { role: 'user', content: 'use the brain for the auth work again' }], 'session-q', { brain: true });
  const leadBn2 = mock.log.filter((e) => e.who === 'lead').pop();
  const lastUser = (e) => userTexts(e).pop() || '';
  check('the brain as it is goes with the request, not in the lead\'s system prompt, which stays the same after a note is written',
    !errorOf(evBn2) && leadBn1 && leadBn2 && leadBn1 !== leadBn2 && !/Brains in this project/.test(leadBn1.sys) && /Brain mode is on/.test(leadBn1.sys) &&
    userTexts(leadBn1)[0].includes(BRAIN_NOW) && /Brains in this project/.test(userTexts(leadBn1)[0]) && leadBn2.sys === leadBn1.sys &&
    lastUser(leadBn2).includes(BRAIN_NOW) && /Auth is checked in the session service/.test(lastUser(leadBn2)),
    errorOf(evBn2) + ' | same sys: ' + Boolean(leadBn1 && leadBn2 && leadBn1.sys === leadBn2.sys) + ' | q1: ' + (leadBn1 ? userTexts(leadBn1)[0].slice(-300) : 'none') + ' | q2: ' + lastUser(leadBn2).slice(-300));
  mock.brain = (r) => (r.who === 'lead' ? { text: 'Nothing new.' } : { text: 'unexpected agent' });
  const evBn3 = await turn([{ role: 'user', content: 'use the brain for the auth work' }, { role: 'assistant', content: saidBn }, { role: 'user', content: 'use the brain for the auth work again' }, { role: 'assistant', content: 'The brain holds the token decision and the new fact.' }, { role: 'user', content: 'use the brain for the auth work once more' }], 'session-q', { brain: true });
  const leadBn3 = mock.log.filter((e) => e.who === 'lead').pop();
  check('a brain that has not changed since the last message is not sent again',
    !errorOf(evBn3) && leadBn3 && leadBn3 !== leadBn2 && !lastUser(leadBn3).includes(BRAIN_NOW) && userTexts(leadBn3).filter((t) => t.includes(BRAIN_NOW)).length >= 1 && leadBn3.sys === leadBn1.sys,
    errorOf(evBn3) + ' | ' + lastUser(leadBn3).slice(-300));
  check('a turn that wrote to a brain gets no checkpoint reminder',
    !mock.log.some((e) => /Brain checkpoint/.test((e.messages[e.messages.length - 1] || {}).content || '')),
    mock.log.map((e) => e.who + ':' + String((e.messages[e.messages.length - 1] || {}).content || '').slice(0, 60)).join(' | '));

  // a turn that works but writes nothing down is reminded once, and the reminder is answered with a note
  mock.reset();
  fs.writeFileSync(path.join(ws, 'plan.txt'), 'the plan');
  mock.brain = (r) => {
    if (/Brain checkpoint/.test(r.last)) return { calls: [c('brain_write', { brain: 'Auth', path: 'How-to/Find the plan.md', summary: 'The plan is in plan.txt.', body: 'The plan is in `plan.txt` at the project root.\n\n- part of [[Home]]' })] };
    if (r.who === 'lead' && r.step === 0) return { calls: [c('list', { path: '.' }), c('read', { path: 'plan.txt' }), c('glob', { pattern: '*.txt' }), c('grep', { pattern: 'plan', path: '.' })] };
    return { text: 'Looked around.' };
  };
  const evC = await turn([{ role: 'user', content: 'look at the plan' }], 'session-qc', { brain: true, work: 'agent' });
  const checkpoint = mock.log.filter((e) => /Brain checkpoint/.test((e.messages[e.messages.length - 1] || {}).content || ''));
  check('a turn that worked and wrote nothing is reminded once, and the note it writes lands in the brain',
    !errorOf(evC) && checkpoint.length >= 1 && /\[\[Find the plan\]\]/.test(file('Brains/Auth/Home.md') || '') && /plan\.txt/.test(file('Brains/Auth/How-to/Find the plan.md') || ''),
    errorOf(evC) + ' | requests: ' + mock.log.length + ' | checkpoint: ' + checkpoint.length + ' | ' + String(file('Brains/Auth/Home.md')).slice(-200));
  // a turn with little work is left alone
  mock.reset();
  mock.brain = (r) => (r.who === 'lead' && r.step === 0 ? { calls: [c('list', { path: '.' })] } : { text: 'Short job.' });
  await turn([{ role: 'user', content: 'what is here' }], 'session-qd', { brain: true, work: 'agent' });
  check('a short turn is not reminded', !mock.log.some((e) => /Brain checkpoint/.test((e.messages[e.messages.length - 1] || {}).content || '')));

  mock.reset();
  mock.brain = (r) => ({ text: 'No brain this time.' });
  const evQ2 = await turn([{ role: 'user', content: 'just answer' }], 'session-q2', { brain: false });
  const leadQ2 = mock.log.filter((e) => e.who === 'lead').pop();
  check('with Brain mode off the next message gets neither the rules nor the tools',
    !errorOf(evQ2) && leadQ2 && !/Brain mode is on/.test(leadQ2.sys) && !leadQ2.tools.some((n) => n.startsWith('brain_')),
    leadQ2 ? leadQ2.sys.slice(-200) + ' TOOLS ' + leadQ2.tools.join(',') : 'no request');
  harness.setBrain(false);

  /* ---------- R. the brain is the todo list: always there, a list per job and manager, every agent works in it ---------- */
  console.log('\nR. the brain as the team\'s todo list');
  const ws2 = path.join(tmp, 'ws2');
  fs.mkdirSync(ws2, { recursive: true });
  fs.writeFileSync(path.join(ws2, 'README.md'), '# Seahorse deck\n\nA deck about seahorses.\n');
  fs.writeFileSync(path.join(ws2, 'package.json'), JSON.stringify({ name: 'deck', scripts: { start: 'node index.js' } }));
  fs.writeFileSync(path.join(ws2, 'index.js'), '');
  chat.configure({ root: () => ws2 });
  harness.setSink(chat.onHarnessEvent);       // an earlier section collected the harness's events itself
  const file2 =(rel) => { try { return fs.readFileSync(path.join(ws2, rel), 'utf8'); } catch (e) { return null; } };
  swarm.reset(); mock.reset();
  mock.brain = (r) => {
    if (r.who === 'lead') {
      if (r.step === 0) return { calls: [c('team_start', { plan: 'One manager builds the deck with a worker.', managers: [
        { name: 'Deck builder', role: 'builder', task: 'Build the deck with one worker.', done_when: ['deck.html exists'], files: ['deck.html'] }] })] };
      return waitLoop(r, 'The deck is built.');
    }
    if (r.name === 'Deck builder') {
      if (r.step === 0) return { calls: [c('brain_tasks', {})] };
      if (r.step === 1) return { calls: [c('brain_task', { action: 'add', items: [{ text: 'Write the title slide' }, { text: 'Write the facts slide', after: ['T2'] }] })] };
      if (r.step === 2) return { calls: [c('subagent_spawn', { name: 'Slide writer', task: 'Do T2 and T3 in the list.', done_when: ['slides.html exists'], files: ['slides.html'] })] };
      if (/^Done T1/.test(String(r.last))) return { text: 'Built the deck.' };
      const w = json(r.last);
      if (w && w.all_finished === true) return { calls: [c('brain_task', { action: 'done', ids: ['T1'], result: 'slides.html written by the worker' })] };
      return { calls: [c('subagent_wait', { timeout: 30 })] };
    }
    if (r.name === 'Slide writer') {
      if (r.step === 0) { try { const bd = fs.readdirSync(path.join(ws2, 'Brains'))[0]; writerStartList = file2('Brains/' + bd + '/Tasks/Deck builder.md') || ''; } catch (e) {} return { calls: [c('brain_task', { action: 'claim', ids: ['T2', 'T3'] })] }; }
      if (r.step === 1) return { calls: [c('write', { path: 'slides.html', content: '<h1>Seahorses</h1>' })] };
      if (r.step === 2) return { calls: [c('brain_task', { action: 'done', ids: ['T2'], result: 'slides.html has the title slide' })] };
      return { text: 'Wrote slides.html.' };
    }
    return { text: 'unexpected agent' };
  };
  let writerStartList = '';
  const evR = await turn([{ role: 'user', content: 'make me a seahorse deck' }], 'session-r', { brain: true });
  const brainDir = fs.existsSync(path.join(ws2, 'Brains')) ? fs.readdirSync(path.join(ws2, 'Brains'))[0] : '';
  const leadR = mock.log.filter((e) => e.who === 'lead')[0];
  const builderR = mock.log.find((e) => e.name === 'Deck builder');
  const writerR = mock.log.find((e) => e.name === 'Slide writer');
  check('Brain mode makes the brain itself: coloured groups and a seed read from the project',
    !errorOf(evR) && !!brainDir && /Make the deck|Seahorse deck|deck/i.test(file2('Brains/' + brainDir + '/Project/Overview.md') || '') &&
    /`index\.js`/.test(file2('Brains/' + brainDir + '/Project/Layout.md') || '') && /npm run start/.test(file2('Brains/' + brainDir + '/Project/Stack and commands.md') || '') &&
    /"color": "yellow"/.test(file2('Brains/' + brainDir + '/.zenith/graph.json') || '') && evR.some((e) => e.type === 'step' && /Made the brain/.test(e.text || '')),
    errorOf(evR) + ' | ' + brainDir + ' | ' + evR.filter((e) => e.type === 'step').map((e) => e.text).join(' / '));
  check('every role has the task tools and none has todo_write',
    leadR && builderR && writerR && [leadR, builderR, writerR].every((e) => ['brain_tasks', 'brain_task', 'brain_task_plan'].every((n) => e.tools.includes(n)) && !e.tools.includes('todo_write')),
    [leadR, builderR, writerR].map((e) => e && e.tools.filter((n) => /task|todo/.test(n)).join(',')).join(' | '));
  check('the prompts say the brain is the todo list, in the role\'s own words',
    leadR && /The brain is the todo list; there is no todo_write/.test(leadR.sys) && /You are the lead\. team_start makes the job/.test(leadR.sys) && !/keep a todo_write checklist/.test(leadR.sys) &&
    builderR && /Your list was made for you/.test(builderR.sys) && writerR && /Your items are in your manager's list/.test(writerR.sys),
    leadR ? leadR.sys.slice(-300) : 'no lead');
  const sysSets = {}; mock.log.filter((e) => e.who !== 'lead').forEach((e) => { (sysSets[e.who] = sysSets[e.who] || new Set()).add(e.sys); });
  check('a team agent keeps one system prompt while the lists change: the job\'s task counts stay out of it (its brief has its list)',
    builderR && writerR && Object.values(sysSets).every((set) => set.size === 1) && ![builderR, writerR].some((e) => /Task lists of this job/.test(e.sys)),
    JSON.stringify(Object.fromEntries(Object.entries(sysSets).map(([k, v]) => [k, v.size]))));
  const builderFirst = builderR && builderR.messages && String(builderR.messages[0].content || '');
  check('a manager starts from its brief: its list and the open threads are in it, so the prompt asks for no read first',
    builderFirst && /# The team’s task list/.test(builderFirst) && /Your list: \[\[/.test(builderFirst) && /No thread is open yet\.|Open threads:/.test(builderFirst) &&
    !/First read it with brain_tasks|First step: brain_talks/.test(builderR.sys) && /your brief shows it with your items/.test(builderR.sys),
    builderFirst && builderFirst.slice(0, 400));
  const jobFiles = fs.existsSync(path.join(ws2, 'Brains', brainDir, 'Tasks')) ? fs.readdirSync(path.join(ws2, 'Brains', brainDir, 'Tasks')) : [];
  const jobName = jobFiles.find((f) => /seahorse deck/i.test(f)) || '';
  const jobText = file2('Brains/' + brainDir + '/Tasks/' + jobName) || '';
  const listText = file2('Brains/' + brainDir + '/Tasks/Deck builder.md') || '';
  check('team_start made the job\'s list and the manager\'s list before anyone started',
    /make me a seahorse deck/i.test(jobText) && /\[\[Deck builder\]\]/.test(jobText) && /- part of \[\[Make me a seahorse deck\]\]/.test(listText) && /Goal: Build the deck with one worker/.test(listText),
    jobFiles.join(',') + ' | ' + jobText.slice(0, 400));
  check('the manager\'s brief names its list, its items and how to use them',
    builderR && /# The team.s task list/.test(builderR.messages[0].content) && /\[\[Deck builder\]\]/.test(builderR.messages[0].content) && /T1 deck\.html exists @m1/.test(builderR.messages[0].content),
    builderR ? builderR.messages[0].content.slice(0, 800) : 'no manager');
  check('the manager added to the list and the worker was given the items it was told to take',
    /- \[x\] T2 Write the title slide @m1\.w1 → slides\.html has the title slide/.test(listText) && /T3 Write the facts slide @m1\.w1 \(after T2\)/.test(listText),
    listText);
  check('a worker\'s brief carries its list and its items; claiming took them before the work began',
    writerR && /T2 Write the title slide @m1\.w1/.test(writerR.messages[0].content) && /\[\[Deck builder\]\]/.test(writerR.messages[0].content) && toolTexts('m1.w1').some((t) => /^Took T2, T3/.test(t)),
    writerR ? writerR.messages[0].content.slice(0, 700) : 'no worker');
  check('a worker\'s items are already started when its first request goes out, and its brief says so (no claim round needed)',
    /- \[\/\] T2 Write the title slide @m1\.w1/.test(writerStartList) && /- \[\/\] T3 Write the facts slide @m1\.w1/.test(writerStartList) &&
    writerR && /marked started for you as you begin/.test(writerR.messages[0].content) && /do not claim them again/.test(writerR.sys),
    writerStartList);
  check('what an agent left open is closed with its report, and the manager\'s tick shows',
    /- \[x\] T3 Write the facts slide @m1\.w1.* → Wrote slides\.html/.test(listText) && /- \[x\] T1 deck\.html exists @m1 → slides\.html written by the worker/.test(listText) && /- \[x\] T1 \[\[Deck builder\]\].*@m1 → /.test(jobText),
    listText + ' || ' + jobText);
  const todos = evR.filter((e) => e.type === 'todo');
  check('the lead\'s checklist in the chat is the job\'s list in the brain',
    todos.length > 0 && todos[todos.length - 1].todos.length === 1 && todos[todos.length - 1].todos[0].status === 'completed' && /Deck builder/.test(todos[todos.length - 1].todos[0].content),
    JSON.stringify(todos.slice(-2)));
  const snap = swarm.list().find((a) => a.id === 'm1');
  check('the swarm panel counts the manager\'s list', snap && snap.todo === '3/3', snap ? snap.todo : 'no manager');
  check('keeping a task list is not mistaken for writing down what was learned', !mock.log.some((e) => /Brain checkpoint/.test((e.messages[e.messages.length - 1] || {}).content || '')));

  // a lead that ends its turn with an item still open is sent back to close it once
  swarm.reset(); mock.reset();
  mock.brain = (r) => {
    if (/Task list checkpoint/.test(r.last)) return /^Done T2/.test(String(r.last)) ? { text: 'ok' } : { calls: [c('brain_task', { action: 'done', ids: ['T1', 'T2'], result: 'checked' })] };
    if (r.step === 0) return { calls: [c('brain_task_plan', { name: 'Two steps', goal: 'Do both.', items: [{ text: 'First step' }, { text: 'Second step' }] })] };
    if (r.step === 1) return { calls: [c('brain_task', { action: 'claim', ids: ['T1'] })] };
    return { text: 'Finished.' };
  };
  const evS = await turn([{ role: 'user', content: 'do two things' }], 'session-s', { brain: true, work: 'agent' });
  const nudgeS = mock.log.filter((e) => /Task list checkpoint/.test((e.messages[e.messages.length - 1] || {}).content || ''));
  const twoSteps = file2('Brains/' + brainDir + '/Tasks/Two steps.md') || '';
  check('a turn that ends with open items is sent back once, and the list ends ticked',
    !errorOf(evS) && nudgeS.length === 1 && /- \[x\] T1 First step @lead → checked/.test(twoSteps) && /- \[x\] T2 Second step @lead → checked/.test(twoSteps),
    errorOf(evS) + ' | nudges ' + nudgeS.length + ' | ' + twoSteps);
  const soloBrain = mock.log.find((entry) => entry.who === 'lead');
  check('a solo Brain turn gets the project memory and Brain checklist without team instructions',
    soloBrain && /start one with brain_task_plan/.test(soloBrain.sys) && /## Skill: .*\(brain-keep\)/.test(soloBrain.sys) &&
    (soloBrain.sys.match(/brain_task claims an item/g) || []).length === 1 && !/never read, write or edit/.test(soloBrain.sys) &&
    !/team_start|brain_talk|subagent_/.test(soloBrain.sys) && soloBrain.tools.includes('brain_task_plan') && !soloBrain.tools.includes('todo_write'),
    soloBrain && soloBrain.tools.join(','));
  chat.configure({ root: () => ws });
  harness.setBrain(false);

  /* ---------- R3. the step limit ---------- */
  console.log('\nR3. the last round of a turn');
  {
    mock.reset();
    mock.brain = (r) => (/step limit of this turn/.test(r.last) ? { text: 'Stopped at the limit: read a.txt twice.' } : { calls: [c('read', { path: 'a.txt' })] });
    const readDef = { name: 'read', description: 'Read a file', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } };
    let ran = 0;
    engine.registerCaller('limit-test', { list: () => [readDef], call: async () => { ran++; return 'file text'; } });
    const out = await engine.turn({ model: LEAD, sys: 'You are the lead.', caller: 'limit-test', signal: new AbortController().signal, maxRounds: 3,
      tools: [readDef], callTool: async () => { ran++; return 'file text'; }, messages: [{ role: 'user', content: 'read it' }] }).catch((e) => 'err:' + e.message);
    engine.unregisterCaller('limit-test');
    const reqs = mock.log;
    check('the last round of a turn keeps the tool list (the cached start of the request, and what Anthropic needs with tool calls in the history), asks for the answer and runs no call',
      out === 'Stopped at the limit: read a.txt twice.' && reqs.length === 3 && reqs.every((e) => e.tools.join() === 'read') && ran === 2 &&
      /step limit of this turn/.test(String(reqs[2].messages[reqs[2].messages.length - 1].content)),
      out + ' | ' + reqs.map((e) => e.tools.join('+') || '(none)').join(' / ') + ' | ran ' + ran);
  }

  /* ---------- R4. a result already in the history is not sent again ---------- */
  console.log('\nR4. the same result twice');
  {
    fs.writeFileSync(path.join(ws, 'long.txt'), 'a line of the long file\n'.repeat(120));
    mock.reset();
    mock.brain = (r) => {
      if (r.step === 0 || r.step === 1) return { calls: [c('read', { path: 'long.txt' })] };
      if (r.step === 2) { fs.appendFileSync(path.join(ws, 'long.txt'), 'one more line\n'); return { calls: [c('read', { path: 'long.txt' })] }; }
      return { text: 'Read it three times.' };
    };
    const evSame = await turn([{ role: 'user', content: 'read long.txt' }], 'session-same', { work: 'agent' });
    const last = mock.log[mock.log.length - 1], toolMsgs = last ? last.messages.filter((m) => m.role === 'tool').map((m) => String(m.content)) : [];
    check('a file read again unchanged comes as a short note pointing at the earlier result; read after a change it comes in full',
      !errorOf(evSame) && toolMsgs.length === 3 && toolMsgs[0].length > 2500 && /^\[Zenith: the same result, character for character, as an earlier read result/.test(toolMsgs[1]) &&
      /the file has not changed since/.test(toolMsgs[1]) && toolMsgs[1].length < 300 && /one more line/.test(toolMsgs[2]),
      errorOf(evSame) + ' | ' + toolMsgs.map((t) => t.length + ':' + t.slice(0, 80)).join(' || '));
  }

  /* ---------- R2. OpenAI's own API gets a cache key per conversation ---------- */
  console.log('\nR2. prompt cache key');
  {
    const { net } = require('electron'), realFetch = net.fetch, sent = [], realTarget = providers.chatTarget;
    net.fetch = (url, init) => {
      const official = /^https:\/\/api\.openai\.com\//.test(url);
      if (init && typeof init.body === 'string') sent.push({ official, body: JSON.parse(init.body) });
      return realFetch(official ? mock.url : url, init);
    };
    providers.chatTarget = (prov) => (prov === 'mockA' ? { url: 'https://api.openai.com/v1/chat/completions', key: 'test', api: 'openai' } : realTarget(prov));
    mock.reset(); mock.brain = () => ({ text: 'ok' });
    try {
      await turn([{ role: 'user', content: 'hi' }], 'session-key-1', { work: 'agent' });
      await turn([{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'ok' }, { role: 'user', content: 'again' }], 'session-key-1', { work: 'agent' });
      await turn([{ role: 'user', content: 'hi' }], 'session-key-2', { work: 'agent' });
      providers.chatTarget = () => ({ url: mock.url, key: 'test' });
      mock.reset();
      await turn([{ role: 'user', content: 'hi' }], 'session-key-3', { work: 'agent' });
    } finally { net.fetch = realFetch; providers.chatTarget = () => ({ url: mock.url, key: 'test' }); }
    const keys = sent.filter((x) => x.official).map((x) => x.body.prompt_cache_key), others = sent.filter((x) => !x.official);
    check('requests to OpenAI\'s own API carry one cache key per conversation, made from no name; other addresses get none',
      keys.length === 3 && keys.every((k) => /^zenith-[0-9a-f]{24}$/.test(k)) && keys[0] === keys[1] && keys[2] !== keys[0] &&
      others.length >= 1 && others.every((x) => !('prompt_cache_key' in x.body)),
      JSON.stringify(keys) + ' | others ' + others.length);
    // an address that refuses the field: sent again without it at once, and not offered it again
    sent.length = 0; let refusals = 0;
    net.fetch = (url, init) => {
      const official = /^https:\/\/api\.openai\.com\//.test(url);
      if (init && typeof init.body === 'string') sent.push({ official, body: JSON.parse(init.body) });
      return realFetch(official ? mock.url : url, init);
    };
    providers.chatTarget = (prov) => (prov === 'mockA' ? { url: 'https://api.openai.com/v1/chat/completions', key: 'test', api: 'openai' } : realTarget(prov));
    mock.reset(); mock.brain = () => (sent.length && 'prompt_cache_key' in sent[sent.length - 1].body ? (refusals++, { status: 400, message: 'Unrecognized request argument supplied: prompt_cache_key' }) : { text: 'fine' });
    let evRef = [], evRef2 = [];
    try {
      evRef = await turn([{ role: 'user', content: 'hi' }], 'session-key-4', { work: 'agent' });
      evRef2 = await turn([{ role: 'user', content: 'hi' }], 'session-key-5', { work: 'agent' });
    } finally { net.fetch = realFetch; providers.chatTarget = () => ({ url: mock.url, key: 'test' }); }
    check('an address that refuses the cache key gets the request again without it, and later requests leave it out',
      !errorOf(evRef) && !errorOf(evRef2) && refusals === 1 && sent.length === 3 && !('prompt_cache_key' in sent[1].body) && !('prompt_cache_key' in sent[2].body),
      errorOf(evRef) + ' | refusals ' + refusals + ' | ' + sent.map((x) => 'prompt_cache_key' in x.body).join(','));
  }

  /* ---------- R5. reading a long page in parts fetches it once ---------- */
  console.log('\nR5. web_fetch keeps a page it just fetched');
  {
    const { net } = require('electron'), realFetch = net.fetch, realNow = Date.now, hits = [];
    const body = '<html><body><main>' + Array.from({ length: 400 }, (_, i) => '<p>Paragraph ' + i + ' of the long guide, with enough words in it to fill a line.</p>').join('') + '</main></body></html>';
    net.fetch = async (url) => { hits.push(String(url)); return new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }); };
    const wt = require('../app/harness/web-tools.cjs').createWebTools({});
    const url = 'https://docs.zenith-cache-test.example/guide';
    let p1, p2, p3, p4, p5;
    try {
      p1 = await wt.call('main', 'web_fetch', { url });
      p2 = await wt.call('main', 'web_fetch', { url, offset: 12000 });
      p3 = await wt.call('main', 'web_fetch', { url });
      const t = realNow(); Date.now = () => t + 120000;           // two minutes on
      p4 = await wt.call('main', 'web_fetch', { url, offset: 24000 });
      p5 = await wt.call('main', 'web_fetch', { url });
    } finally { net.fetch = realFetch; Date.now = realNow; }
    check('a page read in parts is fetched once; its start again only once the copy is over 90 s old',
      hits.length === 2 && /Paragraph 0 /.test(p1) && !/Paragraph 0 /.test(p2) && /Paragraph 1\d\d /.test(p2) && p3 === p1 && /Paragraph \d+ /.test(p4) && p5 === p1,
      hits.length + ' fetches | ' + [p1, p2, p3, p4, p5].map((x) => String(x).slice(0, 60)).join(' || '));
  }

  /* ---------- R5b. the same search is answered from memory, and a turned-away engine is asked second ---------- */
  console.log('\nR5b. web_search remembers');
  {
    const { net } = require('electron'), realFetch = net.fetch, hits = [];
    const bing = '<ol><li class="b_algo"><h2><a href="https://example.org/zenith-search">Zenith search result</a></h2><p>A snippet about it.</p></li></ol>';
    net.fetch = async (url) => { hits.push(/duckduckgo/.test(String(url)) ? 'duck' : 'bing'); return /duckduckgo/.test(String(url)) ? new Response('<html>anomaly</html>', { status: 202 }) : new Response(bing, { status: 200, headers: { 'content-type': 'text/html' } }); };
    const wt = require('../app/harness/web-tools.cjs').createWebTools({});
    let s1, s2, s3;
    try {
      s1 = await wt.call('main', 'web_search', { query: 'zenith cache test one' });
      s2 = await wt.call('m1', 'web_search', { query: 'Zenith cache test one' });
      s3 = await wt.call('main', 'web_search', { query: 'zenith cache test two' });
    } finally { net.fetch = realFetch; }
    check('a search another agent just made is not sent again, and after DuckDuckGo turned one away Bing is asked first',
      /zenith-search/.test(String(s1)) && s2 === s1 && /zenith-search/.test(String(s3)) && hits.join() === 'duck,bing,bing', hits.join() + ' | ' + String(s1).slice(0, 120));
  }

  /* ---------- R6. workers of one manager share their system text up to who they are ---------- */
  console.log('\nR6. one system text for sibling workers');
  {
    mock.reset(); swarm.reset();
    mock.brain = (r) => {
      if (r.who === 'lead') return r.step === 0 ? { calls: [c('team_start', { plan: 'Three parts.', managers: [{ name: 'Parts', task: 'Make three parts.', done_when: ['a.txt, b.txt and c.txt exist'], files: ['a.txt', 'b.txt', 'c.txt'] }] })] } : waitLoop(r, 'Done.');
      if (r.name === 'Parts') return r.step === 0 ? { calls: ['a', 'b', 'c'].map((k) => c('subagent_spawn', { name: 'Part ' + k, task: 'Write ' + k + '.txt.', done_when: [k + '.txt exists'], files: [k + '.txt'] })) } : waitLoop(r, 'Parts done.');
      if (/^Part /.test(r.name || '')) return r.step === 0 ? { calls: [c('write', { path: r.name.slice(-1) + '.txt', content: 'x\n' })] } : { text: 'written.' };
      return { text: 'ok' };
    };
    const evR6 = await turn([{ role: 'user', content: 'make three parts' }], 'session-r6', {});
    const firstOf = (name) => mock.log.find((x) => x.name === name) || { sys: '', messages: [{ content: '' }] };
    const sibs = ['Part a', 'Part b', 'Part c'].map(firstOf), briefs = sibs.map((e) => String(e.messages[0].content));
    const shared = (x) => x.slice(0, x.indexOf('# Who you are\n'));
    check('sibling workers get the same system text, and their briefs the same start up to who each is; the task comes last',
      !errorOf(evR6) && sibs.every((e) => e.sys.length > 2000) && sibs.every((e) => e.sys === sibs[0].sys) && !/Part a|m1\.w/.test(sibs[0].sys) &&
      shared(briefs[0]).length > 200 && briefs.every((x) => shared(x) === shared(briefs[0])) && /^# What the user asked/.test(briefs[0]) &&
      /# Who you are\nYou are “Part a” \(m1\.w\d\), a worker of m1 “Parts”\./.test(briefs[0]) && /\n# Your task\nFrom m1 “Parts”:\n\nWrite a\.txt\.[\s\S]*# Time\n[^#]*$/.test(briefs[0]),
      errorOf(evR6) + ' | ' + briefs.map((x) => x.length + '/' + shared(x).length).join(' ') + ' | ' + JSON.stringify(briefs[0].slice(0, 300)));
  }

  /* ---------- S. a turn that breaks before its first request ends with an error, not with a chat stuck on "thinking" ---------- */
  console.log('\nS. a turn that cannot start');
  const goodRoster = catalog.roster;
  catalog.roster = async () => { throw new Error('the model list is not reachable'); };
  swarm.reset(); mock.reset();
  const evT = await Promise.race([turn([{ role: 'user', content: 'build me something' }], 'session-t', {}), sleep(8000).then(() => null)]);
  catalog.roster = goodRoster;
  check('a failure before the turn\'s own handling ends the job with its message', evT !== null && /not reachable/.test(errorOf(evT)), evT === null ? 'the turn never ended' : errorOf(evT));

  /* ---------- U. the user's standing instructions are the first thing every agent reads ---------- */
  console.log('\nU. standing instructions');
  const standing = require('../app/instructions.cjs');
  standing.set('Always answer in German. Never use emojis.');
  swarm.reset(); mock.reset();
  mock.brain = (r) => {
    if (r.who === 'lead') {
      if (r.step === 0) return { calls: [c('team_start', { plan: 'One manager, one worker.', managers: [{ name: 'Builder', role: 'builder', task: 'Build it with one worker.', done_when: ['x.txt exists'], files: ['x.txt'] }] })] };
      return waitLoop(r, 'Built.');
    }
    if (r.name === 'Builder') {
      if (r.step === 0) return { calls: [c('subagent_spawn', { name: 'Typist', task: 'Write x.txt.', done_when: ['x.txt exists'], files: ['x.txt'] })] };
      const w = json(r.last);
      return w && w.all_finished === true ? { text: 'Built.' } : { calls: [c('subagent_wait', { timeout: 30 })] };
    }
    if (r.name === 'Typist') {
      if (r.step === 0) { standing.set('Always answer in French.'); return { delay: 300, calls: [c('write', { path: 'x.txt', content: 'x' })] }; }
      return { text: 'Wrote x.txt.' };
    }
    return { text: 'ok' };
  };
  const evU = await turn([{ role: 'user', content: 'build x' }], 'session-u', {});
  const firstSys = (who, name) => { const e = mock.log.find((x) => x.who === who && (!name || x.name === name)); return e ? e.sys : ''; };
  const starts = (sys) => sys.indexOf('The user\'s standing instructions') === 0 && sys.indexOf('<standing_instructions>\nAlways answer in German. Never use emojis.\n</standing_instructions>') > 0;
  check('the lead, a manager and a worker each read the standing instructions before anything else',
    !errorOf(evU) && starts(firstSys('lead')) && starts(firstSys('m1', 'Builder')) && starts(firstSys('m1.w1', 'Typist')),
    ['lead', 'm1', 'm1.w1'].map((w) => firstSys(w).slice(0, 60).replace(/\n/g, ' ')).join(' | '));
  const typistLater = mock.log.filter((x) => x.name === 'Typist').pop();
  const heardChange = typistLater ? typistLater.messages.filter((m) => m.role === 'user' && /changed their standing instructions/.test(m.content) && /Always answer in French/.test(m.content)) : [];
  check('a change made while agents work reaches them before their next step', heardChange.length >= 1, typistLater ? typistLater.messages.map((m) => m.role + ':' + String(m.content).slice(0, 50)).join(' | ') : 'no worker');
  check('the instructions are saved where the next launch finds them', fs.readFileSync(path.join(tmp, 'userData', 'instructions.md'), 'utf8') === 'Always answer in French.');
  standing.set('');
  mock.reset(); swarm.reset();
  mock.brain = () => ({ text: 'ok' });
  await turn([{ role: 'user', content: 'hello' }], 'session-u2', {});
  check('without instructions nothing is added to the prompt', !/standing instructions/.test(firstSys('lead')), firstSys('lead').slice(0, 80));

  /* ---------- T. keeping a long conversation small: the checkpoint and the trimming of old tool output ---------- */
  console.log('\nT. compaction');
  mock.reset();
  mock.brain = () => ({ text: '## Request and intent\n- build a deck\n\n## Next step\n- (none)' });
  const cp = await chat.compact({ model: LEAD, messages: [{ role: 'user', content: 'make a deck' }, { role: 'assistant', content: 'Started the team.' }] });
  const cpEntry = mock.log[mock.log.length - 1] || { sys: '', messages: [] };
  const cpReq = { sys: cpEntry.sys, last: String((cpEntry.messages[cpEntry.messages.length - 1] || {}).content || '') };
  check('/compact asks for a structured checkpoint that merges an earlier one',
    cp && /Request and intent/.test(cp.summary || '') && /## Work State/.test(cpReq.sys) && /## Next Move/.test(cpReq.sys) && /<checkpoint> block/.test(cpReq.sys) && /Write the checkpoint now/.test(cpReq.last),
    [/Request and intent/.test(cp.summary || ''), /## Work State/.test(cpReq.sys), /## Next Move/.test(cpReq.sys), /<checkpoint> block/.test(cpReq.sys), /Write the checkpoint now/.test(cpReq.last)].join(',') + ' | last=' + String(cpReq.last).slice(0, 80));
  const long = 'HEAD-LINE\n' + 'x'.repeat(5000) + '\nTAIL: 3 passed, 0 failed';
  const msgsT = [{ role: 'system', content: 's' }, { role: 'assistant', content: '', tool_calls: [{ id: 'a', type: 'function', function: { name: 'shell', arguments: '{}' } }] }, { role: 'tool', tool_call_id: 'a', content: long }];
  for (let k = 0; k < 9; k++) msgsT.push({ role: 'tool', tool_call_id: 'b' + k, content: 'recent ' + k });
  engine.compact(msgsT, true);
  check('an old tool result keeps its head and its tail (the verdict is at the end), and is smaller',
    /HEAD-LINE/.test(msgsT[2].content) && /3 passed, 0 failed/.test(msgsT[2].content) && /middle of an older tool output cut/.test(msgsT[2].content) && msgsT[2].content.length < long.length / 2,
    msgsT[2].content.length + ' ' + msgsT[2].content.slice(-80));

  /* ---------- V. the team works side by side: no agent is started, waited for, and only then followed by the next ---------- */
  console.log('\nV. several agents at work at once');
  const lastAt = (who) => { const e = mock.log.filter((x) => x.who === who).pop(); return e ? e.t : 0; };
  const leadStart = (name) => (r) => (r.step === 0
    ? { calls: [c('team_start', { plan: 'One manager builds the parts with workers.', managers: [{ name, role: 'builder', task: 'Build the parts with workers.', done_when: ['the parts exist'], files: ['parts/'] }] })] }
    : waitLoop(r, 'Built.'));
  const part = (r) => {
    const n = String(r.name).replace(/^Part /, '').toLowerCase();
    return r.step === 0 ? { delay: n === 'one' ? 700 : 100, calls: [c('write', { path: 'parts/' + n + '.txt', content: n })] } : { text: 'Wrote parts/' + n + '.txt.' };
  };
  const spawnPart = (n, item) => c('subagent_spawn', { name: 'Part ' + n, task: 'Do ' + item + ' in the list.', done_when: ['parts/' + n.toLowerCase() + '.txt exists'], files: ['parts/' + n.toLowerCase() + '.txt'] });
  chat.configure({ root: () => ws2 });
  harness.setSink(chat.onHarnessEvent);

  // Brain mode: the manager's list shows which pieces nobody has, when it spawns and again before it waits
  swarm.reset(); mock.reset();
  mock.brain = (r) => {
    if (r.who === 'lead') return leadStart('Part builder')(r);
    if (r.name === 'Part builder') {
      if (r.step === 0) return { calls: [c('brain_task', { action: 'add', items: [{ text: 'Part one' }, { text: 'Part two' }, { text: 'Part three' }] })] };
      if (r.step === 1) return { calls: [spawnPart('one', 'T2')] };
      if (r.step === 2) return { calls: [c('subagent_wait', { timeout: 30 })] };
      if (r.step === 3) return { calls: [spawnPart('two', 'T3'), spawnPart('three', 'T4')] };
      const w = json(r.last);
      return w && w.all_finished === true ? { text: 'Built.' } : { calls: [c('subagent_wait', { timeout: 30 })] };
    }
    return /^Part /.test(r.name) ? part(r) : { text: 'unexpected agent' };
  };
  const evV = await turn([{ role: 'user', content: 'make three parts' }], 'session-v', { brain: true });
  const builderTools = toolTexts('m1');
  const firstSpawn = builderTools.map(json).find((x) => x && x.id === 'm1.w1');
  const nudged = builderTools.filter((t) => /Not waiting yet/.test(t));
  check('a manager that starts one worker is told what else is free, and how many run',
    !errorOf(evV) && firstSpawn && firstSpawn.running === 1 && /T3 Part two/.test(firstSpawn.free || '') && /T4 Part three/.test(firstSpawn.free || '') && !/T2/.test(firstSpawn.free || ''),
    errorOf(evV) + ' | ' + JSON.stringify(firstSpawn));
  check('a wait with free items in the list comes back at once, once, saying so',
    nudged.length === 1 && json(nudged[0]).all_finished === false && /Free to start now/.test(nudged[0]) && /T3, ?T4|T3 Part two; T4 Part three/.test(nudged[0]),
    nudged.join(' || ') || 'no nudge');
  check('the workers started after the nudge ran beside the first one, not after it',
    firstAt('m1.w2') > 0 && firstAt('m1.w3') > 0 && firstAt('m1.w2') < lastAt('m1.w1') && firstAt('m1.w3') < lastAt('m1.w1'),
    ['w1 ends ' + lastAt('m1.w1'), 'w2 starts ' + firstAt('m1.w2'), 'w3 starts ' + firstAt('m1.w3')].join(', '));
  check('all three parts were built', ['one', 'two', 'three'].every((n) => file2('parts/' + n + '.txt') === n), ['one', 'two', 'three'].map((n) => file2('parts/' + n + '.txt')).join(','));

  // a manager that waits again with the same items still free is not stopped a second time
  swarm.reset(); mock.reset();
  mock.brain = (r) => {
    if (r.who === 'lead') return leadStart('Part builder')(r);
    if (r.name === 'Part builder') {
      if (/still has open items/.test(r.last)) return { calls: [c('brain_task', { action: 'drop', ids: ['T3'], reason: 'not needed' })] };
      if (r.step === 0) return { calls: [c('brain_task', { action: 'add', items: [{ text: 'Part one' }, { text: 'Part two' }] })] };
      if (r.step === 1) return { calls: [spawnPart('one', 'T2')] };
      if (r.step === 2 || r.step === 3) return { calls: [c('subagent_wait', { timeout: 30 })] };
      return { text: 'Built.' };
    }
    return /^Part /.test(r.name) ? part(r) : { text: 'unexpected agent' };
  };
  const evV2 = await turn([{ role: 'user', content: 'make two parts' }], 'session-v2', { brain: true });
  const nudges2 = toolTexts('m1').filter((t) => /Not waiting yet/.test(t));
  const waits2 = toolTexts('m1').map(json).filter((x) => x && Array.isArray(x.finished) && x.finished.some((f) => f.id === 'm1.w1'));
  check('the same free items are pointed out once; the next wait goes on to wait', !errorOf(evV2) && nudges2.length === 1 && waits2.length >= 1, errorOf(evV2) + ' | nudges ' + nudges2.length + ' | reports ' + waits2.length);
  harness.setBrain(false);

  // without the brain there is no list to read: a spawn that began with nothing else running is pointed out the second time
  swarm.reset(); mock.reset();
  mock.brain = (r) => {
    if (r.who === 'lead') return leadStart('Part builder')(r);
    if (r.name === 'Part builder') {
      if (r.step === 0) return { calls: [spawnPart('one', 'T9')] };
      if (r.step === 1) return { calls: [c('subagent_wait', { timeout: 30 })] };
      if (r.step === 2) return { calls: [spawnPart('two', 'T9')] };
      const w = json(r.last);
      return w && w.all_finished === true ? { text: 'Built.' } : { calls: [c('subagent_wait', { timeout: 30 })] };
    }
    return /^Part /.test(r.name) ? part(r) : { text: 'unexpected agent' };
  };
  const evV3 = await turn([{ role: 'user', content: 'make two parts one after the other' }], 'session-v3', { brain: false });
  const spawns3 = toolTexts('m1').map(json).filter((x) => x && /^m1\.w\d$/.test(x.id || '') && x.running !== undefined);
  check('a second spawn that started beside nothing is told so; the first, and a spawn beside another, are not',
    !errorOf(evV3) && spawns3.length === 2 && !spawns3[0].note && /runs beside nothing/.test(spawns3[1].note || ''),
    errorOf(evV3) + ' | ' + JSON.stringify(spawns3));
  swarm.reset(); mock.reset();
  mock.brain = (r) => {
    if (r.who === 'lead') return leadStart('Part builder')(r);
    if (r.name === 'Part builder') {
      if (r.step === 0) return { calls: [spawnPart('one', 'T9'), spawnPart('two', 'T9')] };
      const w = json(r.last);
      return w && w.all_finished === true ? { text: 'Built.' } : { calls: [c('subagent_wait', { timeout: 30 })] };
    }
    return /^Part /.test(r.name) ? part(r) : { text: 'unexpected agent' };
  };
  const evV4 = await turn([{ role: 'user', content: 'make two parts together' }], 'session-v4', { brain: false });
  const spawns4 = toolTexts('m1').map(json).filter((x) => x && /^m1\.w\d$/.test(x.id || '') && x.running !== undefined);
  check('workers started in one step get no reproach, and the second shows it has company', !errorOf(evV4) && spawns4.length === 2 && spawns4.every((x) => !x.note) && spawns4[1].running === 2, errorOf(evV4) + ' | ' + JSON.stringify(spawns4));
  // the words that tell a model to do this
  check('the lead\'s and the manager\'s instructions and the spawn tool say: plan ahead, start together, never one then wait then one',
    /Think ahead and keep the team busy/.test(require('../app/harness/prompts.cjs').TEAM) && /never spawn one, wait for it, then spawn the next/.test(require('../app/harness/prompts.cjs').PARALLEL) &&
    /call it once per piece, all in the same step/i.test(require('../app/harness/tools.cjs').forRole('manager', { delegate: true }).find((t) => t.name === 'subagent_spawn').description),
    'prompts');
  // Antigravity's Orchestrator hands control back when its plan stops holding: the plan names when, the workers say so at once
  {
    const P = require('../app/harness/prompts.cjs');
    const plain = P.rulesFor(false), talking = P.rulesFor(true);
    check('the plan names when it must be rethought, and a worker says so at once in the mode it is in (team_message, or the thread in Brain mode)',
      /"Re-plan when:"/.test(P.TEAM) && /rewrite it with blueprint_write/.test(P.TEAM) &&
      /"Re-plan when:"[^\n]*team_message/.test(plain) && /"Re-plan when:"[^\n]*thread "Plan" \(brain_talk/.test(talking) && !/team_message/.test(talking) &&
      !/let its owner decide/.test(plain),
      'prompts');
  }

  /* ---------- W. pictures: attached by the user, looked at by an agent, described for a model that cannot see ---------- */
  console.log('\nW. pictures');
  const vision = require('../app/vision.cjs');
  const attachments = require('../app/attachments.cjs');
  const { nativeImage } = require('electron');
  const PNG1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const ws3 = path.join(tmp, 'ws3');
  fs.mkdirSync(ws3, { recursive: true });
  chat.configure({ root: () => ws3 });
  harness.setSink(chat.onHarnessEvent);
  harness.setBrain(false);
  harness.setRoot(ws3);
  const EYES = /eyes of an AI agent/;
  const TEXT_ONLY = { group: 'api', provider: 'mockA', id: 'deepseek-test', name: 'DeepSeek test' };
  const sawPicture = (messages) => JSON.stringify(messages).includes('"image_url"');
  catalog.models = async () => [{ key: 'mockA/claude-eyes', group: 'api', provider: 'mockA', providerName: 'mockA', id: 'claude-eyes', name: 'Eyes', level: 'low' }];
  vision.declare([{ id: 'mockA', models: [{ id: 'lead-1', vision: true }] }]);          // the lead of these tests sees: its provider says so

  // preparing: scaled down, passed through, converted
  const bigPng = nativeImage.createFromBitmap(Buffer.alloc(3000 * 2000 * 4, 200), { width: 3000, height: 2000 }).toPNG();
  const [pBig, pTiny, pSvg, pGif, pText] = await Promise.all([
    vision.prepare(bigPng), vision.prepare(PNG1),
    vision.prepare(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="red"/></svg>')),
    vision.prepare(Buffer.from('R0lGODlhAQABAIAAAP///wAAACwAAAAAAQABAAACAkQBADs=', 'base64')),
    vision.prepare(Buffer.from('hello world, this is not a picture')),
  ]);
  check('a large picture is scaled down to what providers take; a small one is passed through unchanged',
    pBig.ok && Math.max(pBig.width, pBig.height) === vision.MAX_SIDE && pBig.scaled && pBig.scaled.width === 3000 && pBig.height === Math.round(2000 * vision.MAX_SIDE / 3000) &&
    pTiny.ok && pTiny.data === PNG1.toString('base64') && !pTiny.scaled,
    JSON.stringify([pBig.error, pBig.width, pBig.height, pBig.scaled, pTiny.error]));
  check('an svg and a gif are drawn into a png; something that is not a picture is refused',
    pSvg.ok && pSvg.mediaType === 'image/png' && pSvg.width === 1024 && pSvg.height === 512 && pGif.ok && pGif.mediaType === 'image/png' && pGif.width === 1 && /not a picture/.test(pText.error || ''),
    JSON.stringify([pSvg.error, pSvg.width, pSvg.height, pGif.error, pGif.width, pText.error]));
  // The hidden window that draws them must not outlive its use: a window nobody sees keeps the app running after the main
  // window is closed, holding the single-instance lock, so that the next start of Zenith ends at once (found on the user's PC).
  const { BrowserWindow: BW } = require('electron');
  const windowsOpen = () => BW.getAllWindows().filter((w) => !w.isDestroyed()).length;
  const during = windowsOpen();
  check('the hidden window that draws an svg or a gif exists while it is used', vision.windowCount() === 1 && during >= 1, 'windows ' + during);
  await sleep(900);                                                  // ZENITH_VISION_IDLE_MS is 400 here
  check('and closes by itself a little after its last use, so no invisible window keeps the app alive', vision.windowCount() === 0 && windowsOpen() === during - 1, 'converter ' + vision.windowCount() + ', windows ' + windowsOpen() + ' of ' + during);
  await vision.prepare(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="20" height="10"/></svg>'));
  vision.dispose();
  check('and goes with the main window (dispose), at once', vision.windowCount() === 0 && windowsOpen() === during - 1, 'windows ' + windowsOpen());

  // attaching: saved in the project, named, checked again before use
  const a1 = attachments.add(ws3, { name: 'pic.png', data: PNG1 });
  const a2 = attachments.add(ws3, { name: 'pic.png', data: Buffer.concat([PNG1, Buffer.from('more')]) });
  const a3 = attachments.add(ws3, { name: 'pic.png', data: PNG1 });
  const a4 = attachments.add(ws3, { name: 'setup.exe', data: Buffer.from('MZ0000000000') });
  const a5 = attachments.add(ws3, { name: 'image.png', data: new Uint8Array(PNG1) });
  const a6 = attachments.add(ws3, { name: 'notes.txt', data: new Uint8Array(Buffer.from('hello')).buffer });
  const files = attachments.resolve(ws3, [{ path: a1.path }, { path: path.join(os.tmpdir(), 'outside.png') }, { path: 'relative.png' }, { path: a6.path }]);
  check('an attached file is saved in the project; the same name with other content gets a number, the same bytes are kept once',
    a1.ok && a1.path === path.join(ws3, '.zenith', 'attachments', 'pic.png') && a1.image === true && a2.name === 'pic-2.png' && a3.path === a1.path && fs.readdirSync(path.join(ws3, '.zenith', 'attachments')).filter((n) => /^pic/.test(n)).length === 2,
    JSON.stringify([a1, a2.name, a3.path]));
  check('a pasted picture gets a name of its own, a text file is a file, a program is refused',
    a5.ok && /^pasted-\d{14}\.png$/.test(a5.name) && a6.ok && a6.image === false && a4.ok === false, JSON.stringify([a5.name, a6, a4]));
  check('what a message says it carries is checked: only files of the project count, and the note names them',
    files.length === 2 && files[0].rel === '.zenith/attachments/pic.png' && files[0].image && !files[1].image && /view_image/.test(attachments.note(files)) && /read the other files with read/.test(attachments.note(files)),
    JSON.stringify(files.map((f) => f.rel)) + attachments.note(files));

  // a message with a picture, for a model that can see
  swarm.reset(); mock.reset();
  mock.brain = (r) => (EYES.test(r.sys) ? { text: 'DESC: a single red pixel.' } : r.who === 'lead' ? { text: 'It is a red pixel.' } : { text: 'unexpected ' + r.who });
  const evW = await turn([{ role: 'user', content: 'What is this?', attachments: [{ path: a1.path }] }], 'session-w', { work: 'agent' });
  const reqW = mock.log.find((e) => e.who === 'lead');
  const userW = reqW ? reqW.messages[reqW.messages.length - 1] : null;
  check('a picture the user attached reaches the model as a picture, with the file named in the text',
    !errorOf(evW) && userW && Array.isArray(userW.content) && userW.content.some((p) => p.type === 'image_url' && /^data:image\/png;base64,/.test(p.image_url.url)) &&
    /Attached by the user: \.zenith\/attachments\/pic\.png \(picture\)/.test(userW.content[0].text) && userW.content.some((p) => p.type === 'text' && /\[image: \.zenith\/attachments\/pic\.png/.test(p.text)),
    errorOf(evW) + ' | ' + JSON.stringify(userW && userW.content).slice(0, 400));
  check('no field of ours leaks into what providers receive', mock.log.every((e) => e.messages.every((m) => Object.keys(m).every((k) => ['role', 'content', 'tool_calls', 'tool_call_id', 'reasoning_content'].includes(k)))), JSON.stringify(mock.log.map((e) => e.messages.map((m) => Object.keys(m)))).slice(0, 300));
  // the next message of the same chat: the picture is not sent again, its name stays
  mock.reset();
  const evW2 = await turn([{ role: 'user', content: 'What is this?', attachments: [{ path: a1.path }] }, { role: 'assistant', content: 'It is a red pixel.' }, { role: 'user', content: 'And its colour?' }], 'session-w', { work: 'agent' });
  const reqW2 = mock.log.filter((e) => e.who === 'lead').pop();
  check('the picture is not carried along for ever: a later message of the chat names it and no longer sends it',
    !errorOf(evW2) && reqW2 && !sawPicture(reqW2.messages) && /removed from the history/.test(JSON.stringify(reqW2.messages)) && /pic\.png/.test(JSON.stringify(reqW2.messages)),
    errorOf(evW2) + ' | ' + (reqW2 ? JSON.stringify(reqW2.messages).slice(0, 400) : 'no request'));

  // a model that cannot see: a model that can writes it down
  swarm.reset(); mock.reset();
  mock.brain = (r) => (EYES.test(r.sys) ? { text: 'DESC: a single red pixel.' } : r.who === 'lead' ? { text: 'It is red.' } : { text: 'unexpected ' + r.who });
  const evW3 = await turn([{ role: 'user', content: 'What is this?', attachments: [{ path: a1.path }] }], 'session-w3', { work: 'agent', model: TEXT_ONLY });
  const leadW3 = mock.log.find((e) => e.who === 'lead');
  const eyesW3 = mock.log.find((e) => e.model === 'claude-eyes');
  const lastW3 = leadW3 ? leadW3.messages[leadW3.messages.length - 1] : null;
  check('a model that cannot see gets a description written by one that can, and never a picture',
    !errorOf(evW3) && lastW3 && typeof lastW3.content === 'string' && /Zenith looked at/.test(lastW3.content) && !/cannot see|can't see/i.test(lastW3.content) && /DESC: a single red pixel/.test(lastW3.content) && !sawPicture(leadW3.messages) &&
    eyesW3 && sawPicture(eyesW3.messages) && evW3.some((e) => e.type === 'step' && /Looking at the picture/.test(e.text || '')),
    errorOf(evW3) + ' | ' + (lastW3 ? String(lastW3.content).slice(-300) : 'no lead request'));

  // a team: the managers are told about the attached files too, in the request they are handed word for word
  swarm.reset(); mock.reset();
  mock.brain = (r) => {
    if (r.who === 'lead') return r.step === 0 ? { calls: [c('team_start', { plan: 'One manager works from the logo.', managers: [{ name: 'Logo check', role: 'checker', task: 'Check the logo.', done_when: ['said'], files: ['logo-check/'] }] })] } : waitLoop(r, 'Done.');
    return r.name === 'Logo check' ? { text: 'Looked.' } : { text: 'unexpected ' + r.who };
  };
  const evW9 = await turn([{ role: 'user', content: 'Make a page with this logo', attachments: [{ path: a1.path }] }], 'session-w9', {});
  const managerBrief = first(mock.log, 'm1');
  check('a manager is told which files the user attached, in the request it is handed word for word',
    !errorOf(evW9) && /Make a page with this logo/.test(managerBrief) && /Attached by the user: \.zenith\/attachments\/pic\.png \(picture\)/.test(managerBrief) && !sawPicture(mock.log.filter((e) => e.who === 'm1').map((e) => e.messages)),
    errorOf(evW9) + ' | ' + managerBrief.slice(-400));

  // markdown / text attachments: inlined right into the prompt, and readable even when no workspace folder is open
  const md1 = attachments.add(ws3, { name: 'brief.md', data: Buffer.from('# Spec\nUse dark ink.\n') });
  const bin1 = attachments.add(ws3, { name: 'blob.bin', data: Buffer.from([0x00, 0x01, 0x02, 0x03]) });
  const hugeMd = attachments.add(ws3, { name: 'huge.md', data: Buffer.from('Line\n'.repeat(15000)) });
  swarm.reset(); mock.reset();
  mock.brain = (r) => (r.who === 'lead' ? { text: 'Read brief.' } : { text: 'unexpected ' + r.who });
  const evW10 = await turn([{ role: 'user', content: 'Summarize', attachments: [{ path: md1.path }, { path: bin1.path }] }], 'session-w10', { work: 'agent' });
  const reqW10 = mock.log.find((e) => e.who === 'lead');
  const userW10 = reqW10 ? String(reqW10.messages[reqW10.messages.length - 1].content) : '';
  const hugeInline = attachments.inlineText(attachments.resolve(ws3, [{ path: hugeMd.path }]), { maxPerFile: 2000, maxTotal: 2000 });
  check('attached markdown/text files are inlined cleanly while binary attachments show metadata instead of garbage',
    !errorOf(evW10) && userW10.includes('[Attached file: .zenith/attachments/brief.md]') && userW10.includes('# Spec\nUse dark ink.') &&
    /blob\.bin \(binary file/.test(userW10) && !userW10.includes('\u0000') && /truncated at 2000 chars/.test(hugeInline),
    errorOf(evW10) + ' | ' + userW10.slice(-400));

  // no workspace open: attached files saved in userData/attachments are still readable via read and view_image
  const mdNoWs = attachments.add(null, { name: 'standalone.md', data: Buffer.from('# Standalone\nHello\n') });
  const picNoWs = attachments.add(null, { name: 'standalone.png', data: PNG1 });
  chat.configure({ root: () => null });
  harness.setRoot(null);
  const readNoWs = await harness.call('main', 'read', { path: mdNoWs.path });
  const imgNoWs = await harness.call('main', 'view_image', { path: picNoWs.path });
  swarm.reset(); mock.reset();
  mock.brain = (r) => (r.who === 'lead' ? { text: 'Saw standalone.' } : { text: 'unexpected ' + r.who });
  const evW11 = await turn([{ role: 'user', content: 'Check standalone', attachments: [{ path: mdNoWs.path }] }], 'session-w11', { work: 'agent' });
  const reqW11 = mock.log.find((e) => e.who === 'lead');
  const userW11 = reqW11 ? String(reqW11.messages[reqW11.messages.length - 1].content) : '';
  check('with no workspace open, attached files in userData/attachments are readable with read, view_image, and inline prompt text',
    typeof readNoWs === 'string' && /# Standalone/.test(readNoWs) && typeof imgNoWs === 'string' && /Shown: standalone\.png/.test(imgNoWs) &&
    !errorOf(evW11) && userW11.includes('# Standalone\nHello'),
    JSON.stringify([readNoWs, imgNoWs, errorOf(evW11), userW11.slice(-250)]));
  chat.configure({ root: () => ws3 });
  harness.setRoot(ws3);

  // CLI / connected models: non-vision CLI models get a vision description, and Codex gets -i for attached pictures
  {
    const clis = require('../app/clis.cjs');
    const wasCli = { pathOf: clis.pathOf, agySlug: clis.agySlug };
    const cliLog = path.join(tmp, 'cli-attach.log');
    const agyJs2 = path.join(tmp, 'fake-agy-attach.js');
    fs.writeFileSync(agyJs2, [
      "const fs = require('fs'); let buf = '';",
      "process.stdin.setEncoding('utf8');",
      "process.stdin.on('data', (d) => { buf += d; if (!buf.includes('\\n')) return; const line = buf.split('\\n')[0]; buf = '';",
      "  fs.appendFileSync(" + JSON.stringify(cliLog) + ", 'AGY:' + line + '\\n');",
      "  const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');",
      "  out({ event: 'init', conversation_id: 'agy-att-1' });",
      "  out({ event: 'step_update', step_update: { step_type: 'agent_response', step_index: 1, text_delta: 'Described.', state: 'DONE' } });",
      "  out({ event: 'result', result: { status: 'SUCCESS', response: 'Described.', conversation_id: 'agy-att-1' } });",
      "});",
    ].join('\n'));
    const codexJs2 = path.join(tmp, 'fake-codex-attach.js');
    fs.writeFileSync(codexJs2, [
      "const fs = require('fs'); let buf = '';",
      "process.stdin.setEncoding('utf8');",
      "process.stdin.on('data', (d) => { buf += d; });",
      "process.stdin.on('end', () => {",
      "  fs.appendFileSync(" + JSON.stringify(cliLog) + ", 'CODEX_ARGS:' + process.argv.slice(2).join(' ') + '::IN:' + buf + '\\n');",
      "  const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');",
      "  out({ type: 'thread.started', thread_id: 'codex-att-1' }); out({ type: 'turn.started' });",
      "  out({ type: 'item.completed', item: { type: 'agent_message', text: 'Saw codex files.' } });",
      "  out({ type: 'turn.completed', usage: { input_tokens: 100, output_tokens: 20 } });",
      "});",
    ].join('\n'));
    const wrap = (name, js) => {
      const bin = path.join(tmp, process.platform === 'win32' ? name + '.cmd' : name + '.sh');
      fs.writeFileSync(bin, process.platform === 'win32'
        ? '@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"' + process.execPath + '" "' + js + '" %*\r\n'
        : '#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec "' + process.execPath + '" "' + js + '" "$@"\n', { mode: 0o755 });
      return bin;
    };
    const agyBin2 = wrap('fake-agy2', agyJs2);
    const codexBin2 = wrap('fake-codex2', codexJs2);
    clis.pathOf = (id) => (id === 'agy' ? agyBin2 : id === 'codex' ? codexBin2 : wasCli.pathOf(id));
    clis.agySlug = async (id) => id;
    swarm.reset(); mock.reset();
    mock.brain = (r) => (EYES.test(r.sys) ? { text: 'DESC: red pixel for CLI.' } : { text: 'ok' });
    const evAgyTextOnly = await turn([{ role: 'user', content: 'See both', attachments: [{ path: a1.path }, { path: md1.path }] }], 'session-agy-att', {
      work: 'agent',
      model: { group: 'subs', provider: 'agy', id: 'gpt-oss-120b-medium', name: 'GPT OSS' },
    });
    const evCodexAttach = await turn([{ role: 'user', content: 'See both', attachments: [{ path: a1.path }, { path: md1.path }] }], 'session-codex-att', {
      work: 'agent',
      model: { group: 'subs', provider: 'codex', id: 'gpt-5.2', name: 'Codex' },
    });
    const cliLogged = fs.existsSync(cliLog) ? fs.readFileSync(cliLog, 'utf8') : '';
    check('non-vision CLI models receive described images and inlined markdown, and Codex receives -i <image> natively',
      !errorOf(evAgyTextOnly) && /AGY:.*DESC: red pixel for CLI/.test(cliLogged) && /AGY:.*# Spec/.test(cliLogged) &&
      !errorOf(evCodexAttach) && /CODEX_ARGS:[^\n]*-i [^\n]*pic\.png/.test(cliLogged) && /CODEX_ARGS:[\s\S]*# Spec/.test(cliLogged),
      [errorOf(evAgyTextOnly), errorOf(evCodexAttach), cliLogged.slice(-600)].join(' | '));
    clis.pathOf = wasCli.pathOf; clis.agySlug = wasCli.agySlug;
  }

  // view_image: an agent looks at a file
  fs.writeFileSync(path.join(ws3, 'shot.png'), PNG1);
  const looker = (r) => {
    if (EYES.test(r.sys)) return { text: 'DESC: a single red pixel.' };
    if (r.who !== 'lead') return { text: 'unexpected ' + r.who };
    return r.step === 0 ? { calls: [c('view_image', { path: 'shot.png', question: 'what colour is it?' })] } : { text: 'Looked.' };
  };
  swarm.reset(); mock.reset(); mock.brain = looker;
  const evW4 = await turn([{ role: 'user', content: 'look at shot.png' }], 'session-w4', { work: 'agent' });
  const secondW4 = mock.log.filter((e) => e.who === 'lead')[1];
  const toolW4 = secondW4 && secondW4.messages[secondW4.messages.length - 2], pictureW4 = secondW4 && secondW4.messages[secondW4.messages.length - 1];
  check('view_image: the result says what was shown, and the picture follows the tool results as a picture',
    !errorOf(evW4) && toolW4 && toolW4.role === 'tool' && /Shown: shot\.png \(1×1/.test(toolW4.content) && pictureW4 && pictureW4.role === 'user' && Array.isArray(pictureW4.content) && pictureW4.content.some((p) => p.type === 'image_url'),
    errorOf(evW4) + ' | ' + JSON.stringify([toolW4, pictureW4]).slice(0, 400));
  swarm.reset(); mock.reset(); mock.brain = looker;
  const evW5 = await turn([{ role: 'user', content: 'look at shot.png' }], 'session-w5', { work: 'agent', model: TEXT_ONLY });
  const secondW5 = mock.log.filter((e) => e.who === 'lead')[1];
  const lastW5 = secondW5 && secondW5.messages[secondW5.messages.length - 1];
  const eyesW5 = mock.log.find((e) => e.model === 'claude-eyes');
  check('view_image for a model that cannot see: a description comes instead, and the question reaches the describer',
    !errorOf(evW5) && lastW5 && typeof lastW5.content === 'string' && /DESC: a single red pixel/.test(lastW5.content) && !sawPicture(secondW5.messages) &&
    eyesW5 && /What the agent wants to know: what colour is it\?/.test(JSON.stringify(eyesW5.messages)),
    errorOf(evW5) + ' | ' + JSON.stringify(lastW5).slice(0, 300));
  const readPic = await harness.call('main', 'read', { path: 'shot.png' });
  const outsideRoot = await harness.call('main', 'view_image', { path: path.join(os.tmpdir(), 'x.png') });
  const noFile = await harness.call('main', 'view_image', { path: 'nothing.png' });
  const notAPicture = await harness.call('main', 'view_image', { path: 'pic-note.txt' });
  check('read sends a picture to view_image; a missing file and a text file are refused, and a picture outside the project is looked for (Turbo access) instead of being refused for its place',
    /view_image/.test(readPic.error || '') && /No such file/.test(outsideRoot.error || '') && !/outside the workspace/.test(outsideRoot.error || '') && /No such file/.test(noFile.error || '') && typeof notAPicture === 'object' && /No such file|not a picture/.test(notAPicture.error || ''),
    JSON.stringify([readPic, outsideRoot, noFile, notAPicture]));
  // a name written slightly wrong still finds its picture when it can only mean one; otherwise the names nearby are offered
  fs.writeFileSync(path.join(ws3, "it's.png"), PNG1); fs.writeFileSync(path.join(ws3, 'screenshot-2.png'), PNG1);
  const entityName = await harness.call('main', 'view_image', { path: 'it&#39;s.png' });
  const noEnding = await harness.call('main', 'view_image', { path: 'shot' });
  const nearName = await harness.call('main', 'view_image', { path: 'screenshot-1.png' });
  check('view_image: HTML entities in a name and a missing ending are put right, and a name that can mean several offers the pictures nearby',
    typeof entityName === 'string' && /Shown: it's\.png/.test(entityName) && typeof noEnding === 'string' && /Shown: shot\.png/.test(noEnding) && /No such file: screenshot-1\.png/.test(nearName.error || '') && /similar name: screenshot-2\.png/.test(nearName.error || ''),
    JSON.stringify([entityName, noEnding, nearName]));

  // a model that is said to see but cannot: the provider refuses, the picture becomes a description, the model is remembered
  swarm.reset(); mock.reset();
  mock.brain = (r) => {
    if (EYES.test(r.sys)) return { text: 'DESC: red.' };
    if (r.model === 'mystery-model' && sawPicture(r.messages)) return { status: 400, message: 'Failed to deserialize the JSON body into the target type: messages[1]: unknown variant `image_url`, expected `text`' };
    if (r.who !== 'lead') return { text: 'unexpected ' + r.who };
    return { text: 'It is red.' };
  };
  const MYSTERY = { group: 'api', provider: 'mockA', id: 'mystery-model', name: 'Mystery' };
  const evW6 = await turn([{ role: 'user', content: 'What is this?', attachments: [{ path: a1.path }] }], 'session-w6', { work: 'agent', model: MYSTERY });
  const mysteryReqs = mock.log.filter((e) => e.model === 'mystery-model');
  // (a model nobody has said anything about is checked with a picture of its own first, and a provider that refuses that is learned from it)
  const mysteryLead = mysteryReqs.filter((e) => e.who === 'lead');
  check('a model that is not known to see is checked with a real picture first; one whose provider refuses pictures gets a description, and is not tried again',
    !errorOf(evW6) && mysteryReqs.length >= 2 && sawPicture(mysteryReqs[0].messages) && mysteryLead.length === 1 && !sawPicture(mysteryLead[0].messages) && /DESC: (red|a single red pixel)\./.test(JSON.stringify(mysteryLead[0].messages)) &&
    vision.canSee({ provider: 'mockA', id: 'mystery-model' }) === 'no',
    errorOf(evW6) + ' | requests ' + mysteryReqs.length + ' (lead ' + mysteryLead.length + ') | ' + vision.canSee({ provider: 'mockA', id: 'mystery-model' }));

  // a model nobody has said anything about that reads the check picture sees: it is given pictures as pictures from then on, and is not checked again
  swarm.reset(); mock.reset();
  mock.brain = (r) => (/check whether you can see a picture/.test(r.sys) ? { text: r.model === 'reader-model' ? 'It says 1957.' : 'NONE' } : EYES.test(r.sys) ? { text: 'DESC: red.' } : r.who === 'lead' ? { text: 'It is red.' } : { text: 'unexpected ' + r.who });
  const READER = { group: 'api', provider: 'mockA', id: 'reader-model', name: 'Reader' };
  const readerSees = await vision.check(READER, null, '1957');
  const evW6b = await turn([{ role: 'user', content: 'What is this?', attachments: [{ path: a1.path }] }], 'session-w6b', { work: 'agent', model: READER });
  const readerLead = mock.log.filter((e) => e.model === 'reader-model' && e.who === 'lead');
  const checkReqs = mock.log.filter((e) => /check whether you can see a picture/.test(e.sys));
  check('a model that reads the check picture sees: it gets pictures as pictures from then on, and is not checked again',
    readerSees === true && vision.canSee(READER) === 'yes' && !errorOf(evW6b) && readerLead.length === 1 && sawPicture(readerLead[0].messages) && checkReqs.length === 1 && sawPicture(checkReqs[0].messages),
    errorOf(evW6b) + ' | checks ' + checkReqs.length + ' | lead requests ' + readerLead.length + ' | ' + readerSees);

  // a describer that refuses: the next model looks; every picture is described on its own; a picture nobody could look at is said not to have been seen
  {
    const { nativeImage } = require('electron');
    const solid = (b, g, r) => nativeImage.createFromBitmap(Buffer.from([b, g, r, 255]), { width: 1, height: 1 }).toPNG();
    fs.writeFileSync(path.join(ws3, 'blue.png'), solid(255, 0, 0)); fs.writeFileSync(path.join(ws3, 'green.png'), solid(0, 255, 0)); fs.writeFileSync(path.join(ws3, 'cyan.png'), solid(255, 255, 0));
    const savedModels = catalog.models;
    catalog.models = async () => [
      { key: 'mockA/claude-eyes', group: 'api', provider: 'mockA', providerName: 'mockA', id: 'claude-eyes', name: 'Eyes', level: 'low' },
      { key: 'mockA/gemini-eyes', group: 'api', provider: 'mockA', providerName: 'mockA', id: 'gemini-eyes', name: 'Eyes 2', level: 'medium' },
    ];
    const askerFor = (paths) => (r) => (r.who === 'lead' ? (r.step === 0 ? { calls: [c('view_image', { paths })] } : { text: 'Looked.' }) : { text: 'unexpected ' + r.who });
    // the first describer refuses blue.png only; the second describes whatever it is given
    swarm.reset(); mock.reset();
    mock.brain = (r) => {
      if (EYES.test(r.sys)) {
        const refuses = r.model === 'claude-eyes' && /blue\.png|\[image: blue/.test(JSON.stringify(r.messages));
        return { text: refuses ? "I'm sorry, but I can't help with describing that image." : 'DESC-' + r.model + ': one flat colour.' };
      }
      return askerFor(['blue.png', 'green.png'])(r);
    };
    const evW7 = await turn([{ role: 'user', content: 'look at two' }], 'session-w7', { work: 'agent', model: TEXT_ONLY });
    const lastW7 = mock.log.filter((e) => e.who === 'lead')[1];
    const textW7 = lastW7 ? lastW7.messages[lastW7.messages.length - 1].content : '';
    const eyesReqs = mock.log.filter((e) => EYES.test(e.sys));
    check('a vision model that refuses a picture is skipped for the next one: the picture is described by the second model, and each picture has its own request',
      !errorOf(evW7) && /\[blue\.png\] DESC-gemini-eyes: one flat colour\./.test(textW7) && /\[green\.png\] DESC-claude-eyes: one flat colour\./.test(textW7) &&
      eyesReqs.length === 3 && eyesReqs.every((e) => (JSON.stringify(e.messages).match(/\[image: /g) || []).length === 1),
      errorOf(evW7) + ' | ' + textW7.slice(0, 400) + ' | requests ' + eyesReqs.length);
    // every describer refuses: the agent is told the picture was not seen, and not to guess
    swarm.reset(); mock.reset();
    mock.brain = (r) => (EYES.test(r.sys) ? { text: 'I cannot assist with that request.' } : askerFor(['cyan.png'])(r));
    const evW8 = await turn([{ role: 'user', content: 'look at one' }], 'session-w8', { work: 'agent', model: TEXT_ONLY });
    const lastW8 = mock.log.filter((e) => e.who === 'lead')[1];
    const textW8 = lastW8 ? lastW8.messages[lastW8.messages.length - 1].content : '';
    check('when no vision model will look, the agent is told that cyan.png was not seen and not to guess what it shows',
      !errorOf(evW8) && /Zenith could not look at cyan\.png \(the vision model refused or could not look at it\)/.test(textW8) && /Do not guess what it shows/.test(textW8) && !/DESC/.test(textW8), errorOf(evW8) + ' | ' + textW8.slice(0, 400));
    catalog.models = savedModels;
  }

  // a page: page_check with screenshot shows it
  swarm.reset(); mock.reset();
  mock.brain = (r) => (r.who !== 'lead' ? { text: 'unexpected ' + r.who } : r.step === 0
    ? { calls: [c('page_check', { html: '<h1 style="color:red">Hello</h1>', screenshot: true, wait_ms: 200 })] } : { text: 'Seen.' });
  const evW7 = await turn([{ role: 'user', content: 'check a page' }], 'session-w7', { work: 'agent' });
  const secondW7 = mock.log.filter((e) => e.who === 'lead')[1];
  const lastW7 = secondW7 && secondW7.messages[secondW7.messages.length - 1];
  check('page_check with screenshot: the page itself is shown to the agent that asked',
    !errorOf(evW7) && lastW7 && Array.isArray(lastW7.content) && lastW7.content.some((p) => p.type === 'image_url') && lastW7.content.some((p) => p.type === 'text' && /screenshot of \(html\), \d{3,4}×\d{3,4}/.test(p.text)),
    errorOf(evW7) + ' | ' + JSON.stringify(lastW7).slice(0, 300));

  // the history stays small
  const msgsX = [{ role: 'system', content: 's' }, { role: 'user', content: vision.compose('Look at this.', [{ name: 'a.png', mediaType: 'image/png', data: 'A'.repeat(200000) }]) }];
  for (let k = 0; k < 6; k++) msgsX.push({ role: 'assistant', content: '', tool_calls: [{ id: 'x' + k, type: 'function', function: { name: 'shell', arguments: '{}' } }] }, { role: 'tool', tool_call_id: 'x' + k, content: 'ok ' + k });
  check('a picture counts by a fixed amount, and an old one is the first thing dropped when the history is compacted',
    engine.sizeOf(msgsX) < 20000 && engine.compact(msgsX, true) && !sawPicture(msgsX) && /a\.png/.test(JSON.stringify(msgsX[1])) && /look at them again with view_image/.test(JSON.stringify(msgsX[1])),
    engine.sizeOf(msgsX) + ' ' + JSON.stringify(msgsX[1]).slice(0, 200));

  /* ---------- X. the team talks in the brain: threads, a plan that is rewritten with its reason, what the user writes by hand ---------- */
  console.log('\nX. the team talks in the brain');
  const brainMod = require('../app/brain.cjs');
  const plansMod = require('../app/brain-plan.cjs');
  const ws4 = path.join(tmp, 'ws4');
  fs.mkdirSync(ws4, { recursive: true });
  chat.configure({ root: () => ws4 });
  harness.setSink(chat.onHarnessEvent);
  const brainOf4 = () => (fs.existsSync(path.join(ws4, 'Brains')) ? fs.readdirSync(path.join(ws4, 'Brains'))[0] : '');
  const note4 = (rel) => { try { return brainMod.read(brainOf4(), rel).body; } catch (e) { return ''; } };
  const file4 = (rel) => { try { return fs.readFileSync(path.join(ws4, rel), 'utf8'); } catch (e) { return null; } };
  swarm.reset(); mock.reset();
  mock.brain = (r) => {
    if (r.who === 'lead') {
      const w = json(r.last);
      if (r.step === 0) return { calls: [c('team_start', { plan: 'A page: Look picks the look, Page builds it.', managers: [
        { preset: 'design', name: 'Look', task: 'Pick the look.', done_when: ['look.css exists'], files: ['look.css'] },
        { name: 'Page', role: 'builder', task: 'Build the page.', done_when: ['index.html exists'], files: ['index.html'] },
      ] })] };
      // a question put to the lead arrives with the wait; the lead answers in the thread, to a manager that may have finished
      if (w && Array.isArray(w.messages) && w.messages.some((m) => /Talk · \[\[Title slide\]\]/.test(m))) return { calls: [c('brain_talk', { topic: 'Title slide', text: 'Yes, add a title slide.', to: 'Page', decide: true, key: 'title.slide' })] };
      return waitLoop(r, 'The page is built.');
    }
    const heardTalk = (re) => r.messages.some((m) => m.role === 'user' && re.test(String(m.content)));
    if (r.name === 'Look') {
      if (/have not answered/.test(r.last)) return { calls: [c('brain_talk', { topic: 'Fonts', text: 'System UI sans-serif.', to: 'Page', decide: true, key: 'font' })] };
      if (/^In \[\[Fonts\]\]/.test(r.last)) return { text: 'Answered the font question.' };
      if (r.step === 0) return { delay: 500, calls: [c('brain_talks', {})] };
      if (r.step === 1) return heardTalk(/Talk · \[\[Accent colour\]\] · m2/) ? { calls: [c('brain_talk', { topic: 'Accent colour', text: 'The accent is #7c5cff.', to: 'Page', decide: true, key: 'accent.colour' })] } : { text: 'nothing was asked' };
      if (r.step === 2) return { calls: [c('write', { path: 'look.css', content: ':root { --accent: #7c5cff; }\n' })] };
      return { text: 'The look is in look.css.' };
    }
    if (r.name === 'Page') {
      if (/Talk · \[\[Title slide\]\].*✔ decided/s.test(r.last)) return { text: 'Added the title slide.' };
      if (r.step === 0) return { calls: [
        c('brain_talk', { topic: 'Accent colour', text: 'Which accent colour should the page use?', to: 'Look' }),
        c('brain_talk', { topic: 'Fonts', text: 'Which font?', to: 'Look' }),
      ] };
      if (r.step === 1) return { delay: 1200, calls: [c('write', { path: 'index.html', content: '<p>page</p>' })] };
      if (r.step === 2) return { calls: [c('brain_talks', {}), c('brain_talks', { topic: 'Accent colour' })] };
      if (r.step === 3) return { calls: [c('brain_talk', { topic: 'Title slide', text: 'Is a title slide wanted?', to: 'lead' })] };
      return { text: 'Built index.html with the accent from the thread.' };
    }
    return { text: 'unexpected agent ' + r.name };
  };
  const evX = await turn([{ role: 'user', content: 'make a small page about tides' }], 'session-x', { brain: true });
  const leadXr = mock.log.find((e) => e.who === 'lead'), lookX = mock.log.find((e) => e.name === 'Look'), pageX = mock.log.find((e) => e.name === 'Page');
  const sawTool = (e, n) => Boolean(e && e.tools.includes(n));
  check('with Brain mode on every role has brain_talk and brain_talks, and no board, no team_message; team_wait stays',
    [leadXr, lookX, pageX].every((e) => sawTool(e, 'brain_talk') && sawTool(e, 'brain_talks') && !['board_post', 'board_read', 'team_message'].some((n) => sawTool(e, n))) && sawTool(pageX, 'team_wait'),
    [leadXr, lookX, pageX].map((e) => e && e.tools.filter((n) => /talk|board|message|wait/.test(n)).join(',')).join(' | '));
  check('the team rules and the role paragraphs say the team talks in the brain; the preset that named board_post names brain_talk',
    pageX && /The team talks in the brain, not in messages/.test(pageX.sys) && !/team_message|board_post/.test(pageX.sys) && /The team talks in the brain, and so do you/.test(leadXr.sys) &&
    lookX && /brain_talk, topic "design", decide: true/.test(lookX.sys) && !/board_post/.test(lookX.sys),
    pageX ? pageX.sys.slice(pageX.sys.indexOf('# Working in the team'), pageX.sys.indexOf('# Working in the team') + 500) : 'no page');
  const planName = plansMod.name();
  check('the blueprint is a note in Plan/, and every brief points to it and to the open threads',
    !errorOf(evX) && /make a small page about tides/.test(note4('Plan/' + planName + '.md')) && /## Plan\nA page: Look picks the look/.test(note4('Plan/' + planName + '.md')) && /the first plan; started m1 “Look”, m2 “Page”/.test(note4('Plan/' + planName + '.md')) &&
    pageX && pageX.messages[0].content.includes('[[' + planName + ']]') && /# The team talks in the brain/.test(pageX.messages[0].content),
    errorOf(evX) + ' | ' + planName + ' | ' + note4('Plan/' + planName + '.md').slice(0, 400));
  const thread = note4('Talk/Accent colour.md');
  check('a question put to a teammate is an entry in a thread; the answer is an entry of the other, with its decision and key',
    /Topic: Accent colour/.test(thread) && /- \d\d:\d\d m2 → @m1: Which accent colour should the page use\?/.test(thread) && /- \d\d:\d\d m1 → @m2 ✔ decided \{accent\.colour\}: The accent is #7c5cff\./.test(thread) && /Status: settled/.test(thread),
    thread);
  check('the asked agent hears the question at once, from whom, with how to answer',
    lookX && /Talk · \[\[Accent colour\]\] · m2 “Page” → you:\nWhich accent colour should the page use\?\n\(Answer in the thread: brain_talk, topic "Accent colour"\.\)/.test(heard(mock.log, 'm1')),
    heard(mock.log, 'm1').slice(0, 700));
  check('the asker hears the answer as a decision with its key; the answer to an answer is not a new question',
    /Talk · \[\[Accent colour\]\] · m1 “Look” → you ✔ decided \{accent\.colour\}:\nThe accent is #7c5cff\./.test(heard(mock.log, 'm2')) && !/have not answered:[^]*\[\[Accent colour\]\] m1/.test(heard(mock.log, 'm2')),
    heard(mock.log, 'm2').slice(-900));
  check('a decision is also a fact on the board, under its key, where every agent that starts later finds it',
    toolTexts('m2').some((t) => /# Board/.test(t) && /\{accent\.colour\}/.test(t) && /#7c5cff/.test(t)),
    toolTexts('m2').map((t) => t.slice(0, 200)).join(' || '));
  check('a question an agent was going to leave unanswered sends it back once; then the asker has the answer',
    mock.log.filter((e) => e.name === 'Look').some((e) => /have not answered/.test(e.messages[e.messages.length - 1].content) && /\[\[Fonts\]\]/.test(e.messages[e.messages.length - 1].content)) &&
    /✔ decided \{font\}: System UI sans-serif\./.test(note4('Talk/Fonts.md')) && /Status: settled/.test(note4('Talk/Fonts.md')),
    note4('Talk/Fonts.md'));
  const titleThread = note4('Talk/Title slide.md');
  const pageReqs = mock.log.filter((e) => e.name === 'Page');
  check('a question put to the lead reaches it with its wait; the lead answers in the thread, and the manager that had finished is brought back by it',
    !errorOf(evX) && /m2 → @lead: Is a title slide wanted\?/.test(titleThread) && /lead → @m2 ✔ decided \{title\.slide\}: Yes, add a title slide\./.test(titleThread) && /Status: settled/.test(titleThread) &&
    pageReqs.some((e) => /Talk · \[\[Title slide\]\] · the lead → you ✔ decided/.test(e.messages[e.messages.length - 1].content)) && swarm.list().find((a) => a.id === 'm2').status === 'done',
    titleThread + ' | ' + statuses());
  check('the threads are linked to the plan, so the graph shows the talk around it',
    /- part of \[\[/.test(thread) && thread.includes('[[' + planName + ']]') && /Talk/.test(file4('Brains/' + brainOf4() + '/.zenith/graph.json') || '') && /Plan/.test(file4('Brains/' + brainOf4() + '/.zenith/graph.json') || ''),
    file4('Brains/' + brainOf4() + '/.zenith/graph.json'));

  // the plan is rewritten with its reason; the user rewrites it and writes in a thread by hand; a teammate that finished does not read
  swarm.reset(); mock.reset();
  mock.brain = (r) => {
    if (r.who === 'lead') {
      if (r.step === 0) return { calls: [c('team_start', { plan: 'Old plan text.', managers: [
        { name: 'Quick', role: 'builder', task: 'Build nothing.', done_when: ['nothing'] },
        { name: 'Slow', role: 'builder', task: 'Build the page.', done_when: ['index.html exists'], files: ['index.html'] },
      ] })] };
      if (r.step === 1) return { calls: [c('blueprint_write', { text: 'Rewritten plan.' })] };
      if (r.step === 2) return { calls: [c('blueprint_write', { text: 'Rewritten plan.', note: 'Charts move to Slow: Quick found no data' })] };
      return waitLoop(r, 'The page is built.');
    }
    if (r.name === 'Quick') return { text: 'Nothing to build.' };
    if (r.name === 'Slow') {
      if (r.step === 0) return { delay: 600, calls: [c('brain_talk', { topic: 'Layout', text: 'Single column?', to: 'Quick' })] };
      if (r.step === 1) {
        const bn = brainOf4(), planPath = 'Plan/' + plansMod.name() + '.md';
        brainMod.write({ brain: bn, path: planPath, body: brainMod.read(bn, planPath).body.replace('Rewritten plan.', 'The user plan text.') });                    // the user, in the note window
        brainMod.write({ brain: bn, path: 'Talk/Layout.md', body: brainMod.read(bn, 'Talk/Layout.md').body.replace(/\s+$/, '') + '\n- use a dark background' });
        return { delay: 800, calls: [c('brain_talks', {})] };
      }
      if (r.step === 2) return { calls: [c('write', { path: 'index.html', content: '<p>dark</p>' })] };
      return { text: 'Built index.html.' };
    }
    return { text: 'unexpected agent ' + r.name };
  };
  const evX2 = await turn([{ role: 'user', content: 'make the tides chart page' }], 'session-x2', { brain: true });
  const plan2 = plansMod.name();
  const planNote2 = note4('Plan/' + plan2 + '.md');
  check('a rewrite of the plan must say what changed and why; the reason goes into the plan note\'s change log',
    !errorOf(evX2) && toolTexts('lead').some((t) => /Say what changed and why in note/.test(t)) && /- v2 \d\d:\d\d lead: Charts move to Slow: Quick found no data/.test(planNote2) && /- v1 \d\d:\d\d lead: the first plan; started m1 “Quick”, m2 “Slow”/.test(planNote2),
    errorOf(evX2) + ' | ' + planNote2);
  check('a word to someone who has finished is written down, not lost, and says it will not be read',
    toolTexts('m2').some((t) => /m1 “Quick” has finished and does not read the talk any more/.test(t)) && /m2 → @m1: Single column\?/.test(note4('Talk/Layout.md')) && require('../app/brain-talk.cjs').unanswered('m1').length === 0,
    toolTexts('m2').join(' | ') + ' || ' + note4('Talk/Layout.md'));
  check('the user rewrites the plan in the note window: the team is told, the plan in every brief is the new one, and the note says the user did it',
    /## Plan\nThe user plan text\./.test(planNote2) && /- v3 \d\d:\d\d user: the user rewrote the plan/.test(planNote2) && /Version: 3/.test(planNote2) &&
    /Note from the user, through Zenith: the user rewrote the plan by hand \(blueprint v3\)/.test(heard(mock.log, 'm2')) && toolTexts('m2').some((t) => /# Blueprint v3/.test(t) && /The user plan text\./.test(t)) && /Note from the user, through Zenith: the user rewrote the plan/.test(heard(mock.log, 'lead') + mock.log.filter((e) => e.who === 'lead').map((e) => JSON.stringify(e.messages)).join('')),
    planNote2 + ' | ' + heard(mock.log, 'm2').slice(-500));
  check('a line the user adds to a thread reaches those in it, and the lead',
    /Note from the user, through Zenith: the user wrote in \[\[Layout\]\]:\nuse a dark background/.test(heard(mock.log, 'm2')) && mock.log.filter((e) => e.who === 'lead').some((e) => /the user wrote in \[\[Layout\]\]/.test(JSON.stringify(e.messages))),
    heard(mock.log, 'm2').slice(-500));

  harness.setBrain(false);
  chat.configure({ root: () => ws });

  /* ---------- Y. ask_user interactive questions & chat prompts ---------- */
  console.log('\nY. ask_user tool and chat capability prompts');
  {
    const P = require('../app/harness/prompts.cjs');
    const names = (role, o) => harness.defsFor(role, o).map((d) => d.name);
    check('ask_user is offered to main (default, solo, plan) and never to managers, workers, or hooks',
      names('main').includes('ask_user') && names('main', { solo: true }).includes('ask_user') && names('main', { plan: true }).includes('ask_user') &&
      !names('manager').includes('ask_user') && !names('worker').includes('ask_user'),
      names('main').join(','));
    check('prompts tell the AI to write compact replies, charts, small scripts, and use ask_user',
      /compact and scannable/.test(P.BASE) && /```chart/.test(P.BASE) && /```py:script\.py/.test(P.BASE) &&
      /call ask_user/.test(P.TEAM) && /call ask_user/.test(P.SOLO) && /call ask_user/.test(P.PLAN));

    swarm.reset(); mock.reset();
    let askedPayload = null;
    mock.brain = (r) => {
      if (r.who === 'lead') {
        if (r.step === 0) return { calls: [c('ask_user', {
          title: 'Quick choices',
          questions: [{ id: 'lang', question: 'Which language?', options: [{ label: 'Python' }, { label: 'Bash' }] }],
        })] };
        const ans = json(r.last);
        return { text: 'Selected: ' + (ans && ans.answers && ans.answers.lang) };
      }
      return { text: 'ok' };
    };
    const evY = await new Promise((resolve) => {
      const events = [];
      const contents = {
        isDestroyed: () => false,
        send: (ch, ev) => {
          if (ch === 'chat:question' && ev && ev.key && !ev.gone) {
            askedPayload = ev;
            setTimeout(() => chat.answer(ev.key, { answered: true, answers: { lang: 'Python' } }), 20);
            return;
          }
          events.push(ev);
          if (ev && (ev.type === 'done' || ev.type === 'error')) resolve(events);
        },
      };
      chat.send(contents, { model: LEAD, messages: [{ role: 'user', content: 'write me a quick cleanup script' }], session: 'session-y1', access: 'turbo', effort: 'medium' });
    });
    const outY = evY.filter((e) => e.type === 'delta').map((e) => e.text).join('');
    check('ask_user sends chat:question, pauses for chat.answer, and returns the chosen option to the model',
      !errorOf(evY) && askedPayload && askedPayload.title === 'Quick choices' && askedPayload.questions.length === 1 && outY.includes('Selected: Python'),
      errorOf(evY) + ' | ' + outY);

    // Forgiving normalization: string options, single question object, or yes/no fallback when options are omitted.
    let askedNorm = null;
    harness.setQuestioner(async (p) => { askedNorm = p; return { answered: true, answers: { q1: 'Yes' } }; });
    const normRes = json(await harness.call('main', 'ask_user', { question: 'Proceed with cleanup?' }));
    check('ask_user normalizes top-level yes/no question without options into clickable Yes/No choices',
      askedNorm && askedNorm.questions.length === 1 && askedNorm.questions[0].options.map((o) => o.label).join(',') === 'Yes,No' && normRes && normRes.answers && normRes.answers.q1 === 'Yes',
      JSON.stringify(askedNorm));
    harness.setQuestioner(null);
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  await mock.close();
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  require('./tmpclean.cjs').cleanNow();           // the temp folders of this run (Electron's app.exit skips the exit event)
  app.exit(failed ? 1 : 0);
}).catch((e) => { console.error(e); app.exit(2); });
