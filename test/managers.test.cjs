'use strict';
require('./tmpclean.cjs');

const { app } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zenith-managers-'));
app.setPath('userData', path.join(tmp, 'userData'));
process.env.ZENITH_PLAN_CHECK = '0';
process.env.ZENITH_GOAL_GATE = '0';
process.env.ZENITH_SETTLE_MS = '50';

const managers = require('../app/managers.cjs');
const library = require('../app/harness/library.cjs');
const managerTools = require('../app/harness/manager-tools.cjs');
const harness = require('../app/harness/index.cjs');
const P = require('../app/harness/prompts.cjs');
const swarm = require('../app/swarm.cjs');

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { console.log('  ok   ', name); pass++; }
  else { console.error('  FAIL ', name, detail || ''); fail++; }
}

app.whenReady().then(async () => {
  // Make a sample workspace file & folder for File/Folder node inspection.
  const sampleDir = path.join(tmp, 'sample-ws');
  fs.mkdirSync(path.join(sampleDir, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(sampleDir, 'docs', 'spec.md'), '# Security Spec\nAlways validate inputs.');

  // 1. Default state lists all built-in managers across organized collapsible sections.
  const st0 = managers.listState();
  check('listState returns sections and built-in managers',
    st0.sections.length >= 4 && st0.managers.length >= 10 && st0.skills.length >= 20,
    `${st0.sections.length} sections, ${st0.managers.length} managers`);

  // 2. Main AI prompts instruct checking Managers first, and manager_* tools are exposed to main in both team and solo modes.
  const teamToolNames = harness.defsFor('main').map((d) => d.name);
  const soloToolNames = harness.defsFor('main', { solo: true }).map((d) => d.name);
  const workerToolNames = harness.defsFor('worker').map((d) => d.name);
  check('P.TEAM instructs checking Available Managers first & manager_* tools offered to main in both modes',
    /Available Managers list first/.test(P.TEAM) &&
    ['manager_list', 'manager_get', 'manager_save', 'manager_node', 'manager_section', 'manager_delete', 'manager_open'].every((n) => teamToolNames.includes(n) && soloToolNames.includes(n)) &&
    !workerToolNames.some((n) => n.startsWith('manager_')),
    teamToolNames.filter((n) => n.startsWith('manager_')).join(','));

  // 3. Create custom section, create custom manager via manager_save, add Prompt/Skill/File/Folder/Space via manager_node.
  const secRes = await managerTools.call('manager_section', { action: 'create', title: 'Security & Ops' });
  check('manager_section creates a custom collapsible section', secRes.ok && secRes.section.title === 'Security & Ops', secRes);

  const created = await managerTools.call('manager_save', {
    id: 'sec-auditor',
    title: 'Security Auditor',
    use: 'Pick this manager whenever reviewing auth, secrets, or API endpoints for vulnerabilities.',
    prompt: 'Audit every route and auth check thoroughly.',
    skills: ['clean-code'],
    worker_skills: ['test-and-verify'],
    files: [path.join(sampleDir, 'docs', 'spec.md'), path.join(sampleDir, 'docs')],
    level: 'high',
    effort: 'high',
    section_id: secRes.section.id,
  });
  check('manager_save creates custom manager with short selection instruction',
    created.saved && created.created && created.id === 'sec-auditor', created);

  // Verify main AI selection list sees its name AND selection instruction.
  const presetList = library.presetList();
  check('library.presetList includes custom manager id, title, and short selection instruction',
    /sec-auditor — Security Auditor/.test(presetList) && /reviewing auth, secrets/.test(presetList),
    presetList);

  // Verify swarm tool schema immediately sees custom manager enum via library.revision().
  const teamStartDef = swarm.toolsOf('main').find((d) => d.name === 'team_start');
  const presetEnum = teamStartDef && teamStartDef.parameters.properties.managers.items.properties.preset.enum;
  check('swarm.toolsOf(main) immediately reflects newly created manager preset id',
    Array.isArray(presetEnum) && presetEnum.includes('sec-auditor'), presetEnum);

  // Add a space and a wired custom prompt node via manager_node.
  const spAdd = await managerTools.call('manager_node', { id: 'sec-auditor', action: 'add_space', title: 'Audit Scope', x: 20, y: 20, w: 400, h: 320 });
  const pAdd = await managerTools.call('manager_node', { id: 'sec-auditor', action: 'add_node', node_type: 'prompt', title: 'OWASP Check', text: 'Check injection and SSRF.', to_port: 'prompt' });
  const full = await managerTools.call('manager_get', { id: 'sec-auditor' });
  check('manager_get returns compiled body with connected prompt, files/folders, and spaces',
    spAdd.ok && pAdd.ok &&
    full.skills.includes('clean-code') &&
    full.workerSkills.includes('test-and-verify') &&
    /Audit every route/.test(full.body) &&
    /Check injection and SSRF/.test(full.body) &&
    /Connected Files & Folders/.test(full.body) &&
    /Security Spec/.test(full.body) &&
    full.graph.spaces.some((s) => s.title === 'Audit Scope'),
    full && full.body);

  // 4. Test manager_open delegates cleanly to UI host and manager_delete cleans up.
  let openedTarget = null;
  managerTools.setHost({ open: (id) => { openedTarget = id; }, changed: () => {} });
  const openRes = await managerTools.call('manager_open', { id: 'sec-auditor' });
  check('manager_open invokes host.open with target manager id', openRes.opened && openedTarget === 'sec-auditor', { openRes, openedTarget });

  const delRes = await managerTools.call('manager_delete', { id: 'sec-auditor' });
  check('manager_delete removes custom manager and updates library', delRes.ok && !library.preset('sec-auditor'), delRes);

  // 5. Built-in manager customization & revert back to default.
  const origDesignUse = library.preset('design').use;
  await managerTools.call('manager_save', { id: 'design', use: 'Custom Design Trigger Hint' });
  check('editing built-in manager updates its runtime selection instruction',
    library.preset('design').use === 'Custom Design Trigger Hint', library.preset('design').use);
  const revRes = await managerTools.call('manager_delete', { id: 'design' });
  check('manager_delete on customized built-in reverts it back to built-in default',
    revRes.reverted && library.preset('design').use === origDesignUse, revRes);

  // 6. Inline file creation helper for Node Studio right-click / Create window
  const createdFile = managers.createFile({ managerId: 'qa-spec', name: 'checklist.md', content: '# Checklist\nVerify blur ramp.' });
  check('managers.createFile creates a real markdown file and inspects its preview',
    createdFile && createdFile.ok && createdFile.name === 'checklist.md' && createdFile.preview.includes('Verify blur ramp'),
    createdFile);

  // 7. Sub-skill node wired into a Skill node's subskills port & Skill Window document API
  await managerTools.call('manager_save', { id: 'qa-submgr', title: 'QA SubMgr', use: 'Use for QA with modular skills.' });
  const parentAdd = await managerTools.call('manager_node', {
    id: 'qa-submgr', action: 'add_node', node_type: 'skill', title: 'UI Audit', text: '# UI Audit\nRun checks and load matching sub-skills.',
  });
  const subAdd = await managerTools.call('manager_node', {
    id: 'qa-submgr', action: 'add_node', node_type: 'subskill', title: 'Contrast Rules', text: '# Contrast\nEnsure 4.5:1 ratio.', connect: false,
  });
  await managerTools.call('manager_node', {
    id: 'qa-submgr', action: 'update_node', node_id: subAdd.nodeId, title: 'Contrast Rules', text: '# Contrast\nEnsure 4.5:1 ratio.',
  });
  const subDocW = managers.skillDocWrite('qa-submgr', { path: subAdd.nodeId, title: 'Contrast Rules', body: '# Contrast\nRead when auditing contrast.' });
  await managerTools.call('manager_node', {
    id: 'qa-submgr', action: 'connect', from: subAdd.nodeId, to: parentAdd.nodeId, to_port: 'subskills',
  });
  const docList = managers.skillDocList('qa-submgr');
  const gotSubMgr = managers.getGraph('qa-submgr');
  const compiledParent = gotSubMgr && gotSubMgr.preset && gotSubMgr.preset.skills[0] ? library.skill(gotSubMgr.preset.skills[0]) : null;
  check('sub-skill connects to skill.subskills port, updates Skill Window tree & compiles conditional reference',
    Boolean(subDocW && subDocW.ok && docList.folders.includes('UI Audit') && compiledParent && compiledParent.body.includes('Contrast Rules')),
    { docList, compiledBody: compiledParent && compiledParent.body });

  // 8. End-to-end delivery through the real chat + swarm pipeline to Main AI, Manager AI, Sub-Skill lookup, and Worker AI
  const liveFile = path.join(sampleDir, 'docs', 'live-spec.md');
  const tokenFile = path.join(sampleDir, 'docs', 'tokens.css');
  const subFile = path.join(sampleDir, 'docs', 'contrast-ref.md');
  fs.writeFileSync(liveFile, 'V1_STALE_SPEC');
  fs.writeFileSync(tokenFile, ':root { --ink: #ffffff; --bg: #000000; }');
  fs.writeFileSync(subFile, '# Contrast Ref\nMin ratio 4.5:1 on surfaces.');

  await managerTools.call('manager_save', {
    id: 'brand-auditor',
    title: 'Brand Auditor',
    use: 'Pick whenever auditing brand tokens, contrast, or monochrome styles.',
    prompt: 'Initial prompt.',
  });
  // Modify liveFile on disk AFTER initial creation, then save node graph with fresh prompt, skill+file, subskill+file, draft TODO skill, and hub file
  fs.writeFileSync(liveFile, 'V2_LIVE_UPDATED_SPEC');
  const gBrand = {
    id: 'brand-auditor',
    pan: { x: 0, y: 0, k: 1 },
    spaces: [],
    nodes: [
      { id: 'hub', type: 'manager', x: 780, y: 160, title: 'Brand Auditor', use: 'Pick whenever auditing brand tokens, contrast, or monochrome styles.' },
      { id: 'p1', type: 'prompt', x: 80, y: 80, title: 'Core Rules', text: 'Audit monochrome rules and dark/light contrast before reporting.' },
      { id: 'sk1', type: 'skill', x: 420, y: 120, skillId: '', title: 'Brand Rules', use: 'Apply when reviewing brand tokens', text: 'Enforce strict monochrome palette and token usage.', dirty: true },
      { id: 'sub1', type: 'subskill', x: 160, y: 260, skillId: '', title: 'Dark Contrast', use: 'Auditing dark mode contrast thresholds', text: 'Contrast ratio must be >= 4.5:1 across all surfaces.', dirty: true },
      { id: 'skDraft', type: 'skill', x: 420, y: 340, skillId: '', title: 'Draft Checklist', use: 'Extra spacing check', text: 'TODO verify spacing grid later.', dirty: true },
      { id: 'fLive', type: 'file', x: 420, y: 500, path: liveFile, name: 'live-spec.md', isDir: false, preview: 'V1_STALE_SPEC', note: 'Live spec' },
      { id: 'fTok', type: 'file', x: 80, y: 420, path: tokenFile, name: 'tokens.css', isDir: false, preview: '', note: 'Palette tokens' },
      { id: 'fSub', type: 'file', x: -120, y: 260, path: subFile, name: 'contrast-ref.md', isDir: false, preview: '', note: 'Contrast ref doc' },
    ],
    edges: [
      { id: 'e1', from: 'p1', fromPort: 'out', to: 'hub', toPort: 'prompt' },
      { id: 'e2', from: 'sk1', fromPort: 'out', to: 'hub', toPort: 'skills' },
      { id: 'e3', from: 'skDraft', fromPort: 'out', to: 'hub', toPort: 'skills' },
      { id: 'e4', from: 'fLive', fromPort: 'out', to: 'hub', toPort: 'context' },
      { id: 'e5', from: 'fTok', fromPort: 'out', to: 'sk1', toPort: 'context' },
      { id: 'e6', from: 'sub1', fromPort: 'out', to: 'sk1', toPort: 'subskills' },
      { id: 'e7', from: 'fSub', fromPort: 'out', to: 'sub1', toPort: 'context' },
    ],
  };
  const savedBrand = managers.saveGraph('brand-auditor', gBrand);
  const compiledBrandSkillId = savedBrand.preset && savedBrand.preset.skills[0];
  const subNodeSaved = savedBrand.graph.nodes.find((n) => n.id === 'sub1');
  const compiledSubSkillId = subNodeSaved && subNodeSaved.skillId;

  const { start } = require('./mock-provider.cjs');
  const providers = require('../app/providers.cjs');
  const catalog = require('../app/catalog.cjs');
  const chat = require('../app/chat.cjs');
  const mock = await start();
  providers.chatTarget = () => ({ url: mock.url, key: 'test' });
  const m = (provider, id, level) => ({ key: provider + '/' + id, group: 'api', provider, providerName: provider, id, name: id, level, note: 'mock', billing: 'test', efforts: null });
  catalog.roster = async () => [m('mockA', 'good-h', 'high'), m('mockA', 'good-m', 'medium'), m('mockB', 'good-l', 'low')];
  catalog.effortsOf = async () => null;
  chat.configure({ root: () => sampleDir });

  let managerReadSubSkillResult = '';
  mock.brain = (r) => {
    if (r.who === 'lead') {
      if (r.step === 0) {
        return { calls: [{ name: 'team_start', args: {
          goal: 'Run Brand Auditor on sample-ws',
          success_when: ['Audit finishes cleanly'],
          plan: 'Use brand-auditor preset to audit sample-ws.',
          managers: [{ preset: 'brand-auditor', name: 'Brand Audit Lane', task: 'Run brand audit using all connected rules and skills.' }],
        } }] };
      }
      const w = (() => { try { return JSON.parse(r.last); } catch (e) { return null; } })();
      return w && w.all_finished === true ? { text: 'Brand audit complete.' } : { calls: [{ name: 'subagent_wait', args: { timeout: 15 } }] };
    }
    if (r.name === 'Brand Audit Lane') {
      if (r.step === 0) return { calls: [{ name: 'skill_get', args: { id: compiledSubSkillId } }] };
      if (r.step === 1) {
        managerReadSubSkillResult = String(r.last || '');
        return { calls: [{ name: 'subagent_spawn', args: { name: 'Token Check Worker', task: 'Verify token contrast', done_when: ['Tokens checked'] } }] };
      }
      const w = (() => { try { return JSON.parse(r.last); } catch (e) { return null; } })();
      return w && w.all_finished === true ? { text: 'Manager verified contrast and tokens.' } : { calls: [{ name: 'subagent_wait', args: { timeout: 15 } }] };
    }
    if (r.name === 'Token Check Worker') {
      return { text: 'Worker verified contrast >= 4.5:1.' };
    }
    return { text: 'ok' };
  };

  const events = await new Promise((resolve) => {
    const evs = [];
    const contents = { isDestroyed: () => false, send: (_ch, ev) => { evs.push(ev); if (ev.type === 'done' || ev.type === 'error') resolve(evs); } };
    chat.send(contents, {
      model: { group: 'api', provider: 'mockA', id: 'lead-1', name: 'Lead' },
      messages: [{ role: 'user', content: 'Audit brand tokens and contrast.' }],
      session: 's-mgr-e2e',
      access: 'turbo',
      effort: 'medium',
    });
  });

  const leadReq = mock.log.find((e) => e.who === 'lead');
  const mgrReq = mock.log.find((e) => e.name === 'Brand Audit Lane');
  const workerReq = mock.log.find((e) => e.name === 'Token Check Worker');
  const leadSawManager = Boolean(leadReq && /brand-auditor — Brand Auditor/.test(leadReq.sys));
  const mgrGotAllNodes = Boolean(
    mgrReq &&
    /Audit monochrome rules and dark\/light contrast/.test(mgrReq.sys) &&
    /V2_LIVE_UPDATED_SPEC/.test(mgrReq.sys) &&
    !/V1_STALE_SPEC/.test(mgrReq.sys) &&
    /TODO verify spacing grid later/.test(mgrReq.sys) &&
    /Enforce strict monochrome palette/.test(mgrReq.sys) &&
    /--ink: #ffffff/.test(mgrReq.sys) &&
    mgrReq.sys.includes(`skill_get({ id: "${compiledSubSkillId}" })`)
  );
  const subSkillLoadedCleanly = Boolean(
    /Contrast ratio must be >= 4\.5:1/.test(managerReadSubSkillResult) &&
    /Min ratio 4\.5:1 on surfaces/.test(managerReadSubSkillResult)
  );
  const workerInheritedSkills = Boolean(
    workerReq &&
    /Enforce strict monochrome palette/.test(workerReq.sys) &&
    /--ink: #ffffff/.test(workerReq.sys)
  );

  check('End-to-end AI pipeline: Lead sees manager, Manager receives Prompt/Live File/Draft Skill/Skill/Sub-Skill pointer, Sub-Skill loads via skill_get with attached file, and Worker inherits custom worker_skills',
    savedBrand.ok && Boolean(compiledBrandSkillId) && Boolean(compiledSubSkillId) &&
    leadSawManager && mgrGotAllNodes && subSkillLoadedCleanly && workerInheritedSkills &&
    events.some((e) => e.type === 'done'),
    {
      leadSawManager, mgrGotAllNodes, subSkillLoadedCleanly, workerInheritedSkills,
      compiledBrandSkillId, compiledSubSkillId,
      mgrSysTail: mgrReq ? mgrReq.sys.slice(-1500) : 'NONE',
      workerSys: workerReq ? workerReq.sys.slice(0, 1200) : 'NONE',
      subRes: managerReadSubSkillResult,
    });
  try { mock.close(); } catch (e) {}

  // 9. Direct AI node-graph engineering: plan readDefs, hub update, skill/subskill use+size, managed file creation, direct `to` wiring, update_space, and active manager reporting
  const planToolNames = harness.defsFor('main', { plan: true }).map((d) => d.name);
  check('plan mode exposes manager_list and manager_get for inspecting managers',
    planToolNames.includes('manager_list') && planToolNames.includes('manager_get') && !planToolNames.includes('manager_node'),
    planToolNames);

  await managerTools.call('manager_save', { id: 'node-eng', title: 'Node Engineer', use: 'Initial use.', prompt: 'Initial.', skills: ['clean-code'] });
  const initEng = await managerTools.call('manager_get', { id: 'node-eng' });
  const engHub = initEng.graph.nodes.find((n) => n.type === 'manager');

  const addCustomSk = await managerTools.call('manager_node', {
    id: 'node-eng', action: 'add_node', node_type: 'skill',
    title: 'API Contracts', use: 'Read before designing HTTP endpoints', text: '# API Contracts\nVersion every route.',
    w: 360, h: 220,
  });
  const addSubDirect = await managerTools.call('manager_node', {
    id: 'node-eng', action: 'add_node', node_type: 'subskill',
    title: 'Rate Limits', use: 'When endpoint handles auth or burst traffic', text: '# Rate Limits\nApply token bucket.',
    to: addCustomSk.nodeId,
  });
  const addCreatedFile = await managerTools.call('manager_node', {
    id: 'node-eng', action: 'add_node', node_type: 'file',
    name: 'contract-notes.md', text: '# Contract Notes\nStrict JSON schemas only.',
    to: addCustomSk.nodeId,
  });
  await managerTools.call('manager_node', {
    id: 'node-eng', action: 'update_node', node_id: addCustomSk.nodeId,
    use: 'Updated trigger: read for every backend API contract',
  });
  await managerTools.call('manager_node', {
    id: 'node-eng', action: 'update_node', node_id: engHub.id,
    title: 'Node Engineer Pro', use: 'Updated manager trigger.', phase: 'design', level: 'high', w: 340,
  });
  const spCreated = await managerTools.call('manager_node', { id: 'node-eng', action: 'add_space', title: 'Draft Space', x: 10, y: 10, w: 300, h: 200 });
  await managerTools.call('manager_node', { id: 'node-eng', action: 'update_space', space_id: spCreated.spaceId, title: 'API Group', w: 480, h: 360 });
  // Ensure manager_save preserves custom skills/files instead of wiping them or duplicating files
  await managerTools.call('manager_save', { id: 'node-eng', skills: ['clean-code', 'test-and-verify'], files: [liveFile] });
  await managerTools.call('manager_save', { id: 'node-eng', files: [liveFile] });

  let openNodeTarget = null;
  managerTools.setHost({ open: (id, opts) => { openNodeTarget = { id, opts }; }, active: () => 'node-eng', changed: () => {} });
  const listWithSkills = await managerTools.call('manager_list', { include_skills: true });
  await managerTools.call('manager_open', { id: 'node-eng', node_id: addCustomSk.nodeId });

  const afterEng = await managerTools.call('manager_get', { id: 'node-eng' });
  const skNodeAfter = afterEng.graph.nodes.find((n) => n.id === addCustomSk.nodeId);
  const subEdgeAfter = afterEng.graph.edges.find((e) => e.from === addSubDirect.nodeId && e.to === addCustomSk.nodeId && e.toPort === 'subskills');
  const fileEdgeAfter = afterEng.graph.edges.find((e) => e.from === addCreatedFile.nodeId && e.to === addCustomSk.nodeId && e.toPort === 'context');
  const fileNodeAfter = afterEng.graph.nodes.find((n) => n.id === addCreatedFile.nodeId);
  const hubAfter = afterEng.graph.nodes.find((n) => n.type === 'manager');
  const spAfter = afterEng.graph.spaces.find((s) => s.id === spCreated.spaceId);
  const liveFileNodes = afterEng.graph.nodes.filter((n) => n.type === 'file' && String(n.path).toLowerCase() === liveFile.toLowerCase());
  const savedSk = skNodeAfter && skNodeAfter.skillId ? library.skill(skNodeAfter.skillId) : null;

  check('Direct AI node tools: scale nodes (w/h), update skill use & persist, auto-wire subskill/file to skill, create managed file, edit hub & space, deduplicate files, and report active UI manager',
    addCustomSk.ok && addSubDirect.ok && addCreatedFile.ok &&
    Boolean(skNodeAfter && skNodeAfter.w === 360 && skNodeAfter.h === 220) &&
    Boolean(savedSk && /Updated trigger/.test(savedSk.use)) &&
    Boolean(subEdgeAfter) &&
    Boolean(fileEdgeAfter && fileNodeAfter && fileNodeAfter.preview.includes('Strict JSON schemas only')) &&
    Boolean(hubAfter && hubAfter.title === 'Node Engineer Pro' && hubAfter.phase === 'design' && hubAfter.w === 340) &&
    Boolean(spAfter && spAfter.title === 'API Group' && spAfter.w === 480 && spAfter.h === 360) &&
    liveFileNodes.length === 1 &&
    listWithSkills.activeManagerId === 'node-eng' && Array.isArray(listWithSkills.skills) && listWithSkills.skills.length > 0 &&
    Boolean(openNodeTarget && openNodeTarget.id === 'node-eng' && openNodeTarget.opts && openNodeTarget.opts.nodeId === addCustomSk.nodeId),
    {
      skW: skNodeAfter && skNodeAfter.w, savedUse: savedSk && savedSk.use,
      subEdgeAfter, fileEdgeAfter, liveFileCount: liveFileNodes.length,
      hubAfter, spAfter, openNodeTarget, activeManagerId: listWithSkills.activeManagerId,
    });

  if (fail) { console.error(fail + ' failed'); app.exit(1); }
  else { console.log(pass + ' passed, 0 failed'); app.exit(0); }
});
