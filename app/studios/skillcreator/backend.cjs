'use strict';
const library = require('../../harness/library.cjs');
const rust = require('../../rust-bridge.cjs');

const GH_HEADERS = { 'User-Agent': 'Zenith-Skillcreator/1.0', Accept: 'application/vnd.github+json' };
const COMPANION_DIRS = new Set(['references', 'scripts', 'assets']);
const SKIP_FILES = new Set(['readme.md', 'changelog.md', 'license', 'license.md', 'contributing.md', '.ds_store']);

function toKebabId(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 40) || 'imported-skill';
}

function toTitle(id) {
  return id.split('-').filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ').slice(0, 60) || 'Imported Skill';
}

function parseGithubUrl(rawUrl) {
  let u;
  try { u = new URL(String(rawUrl || '').trim()); } catch (_e) { return null; }
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split('/').filter(Boolean);
  if (host === 'raw.githubusercontent.com' && parts.length >= 4) {
    const [owner, repo, branch, ...rest] = parts;
    return { kind: 'raw', owner, repo, branch, path: rest.join('/') };
  }
  if ((host === 'github.com' || host === 'www.github.com') && parts.length >= 2) {
    const owner = parts[0];
    const repo = parts[1].replace(/\.git$/i, '');
    if (parts.length === 2) return { kind: 'repo', owner, repo, branch: '', path: '' };
    if ((parts[2] === 'blob' || parts[2] === 'tree') && parts.length >= 4) {
      return { kind: parts[2], owner, repo, branch: parts[3], path: parts.slice(4).join('/') };
    }
    return { kind: 'repo', owner, repo, branch: '', path: parts.slice(2).join('/') };
  }
  return null;
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: GH_HEADERS, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`GitHub API ${res.status} for ${url}`);
  return res.json();
}

async function fetchText(url) {
  const res = await fetch(url, { headers: { 'User-Agent': GH_HEADERS['User-Agent'] }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Fetch ${res.status} for ${url}`);
  return res.text();
}

function inferCategory(id, title, tags, useFor, explicit) {
  const cleanExplicit = String(explicit || '')
    .split('/')
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 2);
  if (cleanExplicit.length && !/^(custom|custom skills|customs|my skills)$/i.test(cleanExplicit[0])) {
    return cleanExplicit.join(' / ');
  }
  const hay = `${id} ${title} ${(tags || []).join(' ')} ${useFor}`.toLowerCase();
  if (/\b(brain|memory|vault|recall|wikilinks?|notes?)\b/.test(hay)) return 'Brain & Memory';
  if (/\b(remotion|motion|video|film|animat\w*|audio|3d|three|threejs|shaders?|webgl)\b/.test(hay)) return 'Design & Media / Motion & Video';
  if (/\b(slides?|decks?|demos?|stageshow|pptx|present\w*|mockups?)\b/.test(hay)) return 'Design & Media / Decks & Demos';
  if (/\b(design|ui|ux|css|colors?|typo\w*|fonts?|poster|brand|visual|a11y|accessib\w*|layout|components?|svg|icons?|canvas)\b/.test(hay)) return 'Design & Media / UI & Systems';
  if (/\b(debug\w*|tests?|testing|verif\w*|audit|security|qa|errors?|fix|bugs?)\b/.test(hay)) return 'Engineering / Debugging & QA';
  if (/\b(arch\w*|clean|refactor\w*|deepen\w*|code\w*|module|api|backend|data|sql|db|database|perf\w*|cli|git|scripts?|rust|python|typescript|javascript)\b/.test(hay)) return 'Engineering / Architecture & Code';
  if (/\b(skill-creator|skills?|author\w*|triggers?|eval\w*|prompts?|context-engineering|grill|spec|plan\w*|workflows?|usage|cost|tokens?|governance)\b/.test(hay)) return 'Workflow & Planning';
  if (/\b(writ\w*|edit\w*|docs?|copy\w*|research|report|summar\w*|slop|story|content)\b/.test(hay)) return 'Writing & Research';
  return 'General';
}

function normalizeSkillMarkdown(rawMd, fallbackId, sourceUrl) {
  const norm = String(rawMd || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  let head = {};
  let body = norm.trim();
  const m = norm.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (m) {
    const parsed = rust.callSync('knowledge.library.parse_frontmatter', { text: norm });
    if (parsed && parsed.head) {
      head = parsed.head;
      body = String(parsed.body || '').trim();
    }
  }
  const id = toKebabId(fallbackId || head.id || head.name || 'imported-skill');
  const title = (head.title || toTitle(id)).replace(/\s+/g, ' ').trim().slice(0, 60);
  let useFor = (head.use || head.description || '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
  if (!useFor) useFor = `Use when working on ${title.toLowerCase()} tasks or related workflows.`;
  if (!/^use when/i.test(useFor) && useFor.length < 200) {
    useFor = `Use when ${useFor.charAt(0).toLowerCase()}${useFor.slice(1)}`;
  }
  if (useFor.length > 220) useFor = useFor.slice(0, 217).trimEnd() + '...';

  const splitList = (v) => String(v || '').replace(/^\[|\]$/g, '').split(/[,\n]/).map((s) => s.replace(/^[-*\s"']+|["'\s]+$/g, '').trim()).filter(Boolean);
  let tags = splitList(head.tags);
  if (!tags.length) tags = [...new Set([...id.split('-').filter((w) => w.length >= 2), 'imported'])].slice(0, 6);
  let triggers = splitList(head.triggers);
  if (!triggers.length) triggers = [id.replace(/-/g, ' '), title.toLowerCase()].filter((v, i, a) => v && a.indexOf(v) === i);
  const category = inferCategory(id, title, tags, useFor, head.category || head.folder);

  const lines = [
    '---',
    `id: ${id}`,
    `title: ${title}`,
    `category: ${category}`,
    `use: ${useFor}`,
    `tags: ${tags.join(', ')}`,
    `triggers: ${triggers.join(', ')}`,
    `sources: ${String(sourceUrl || head.sources || '').replace(/\s+/g, ' ').slice(0, 240)}`,
    '---',
    body || `## Workflow\n- Follow the imported ${title} guidelines.`,
    '',
  ];
  return { id, category, markdown: lines.join('\n') };
}

async function collectCompanions(owner, repo, branch, dirPath) {
  const companions = [];
  const apiUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${dirPath ? encodeURI(dirPath) : ''}${branch ? `?ref=${encodeURIComponent(branch)}` : ''}`;
  let entries;
  try { entries = await fetchJson(apiUrl); } catch (_e) { return companions; }
  if (!Array.isArray(entries)) return companions;

  for (const item of entries) {
    if (!item || !item.name) continue;
    const lower = item.name.toLowerCase();
    if (item.type === 'dir' && COMPANION_DIRS.has(lower)) {
      try {
        const sub = await fetchJson(item.url);
        if (Array.isArray(sub)) {
          for (const child of sub.slice(0, 12)) {
            if (child.type === 'file' && child.download_url && (child.size || 0) <= 180000 && !SKIP_FILES.has(child.name.toLowerCase())) {
              companions.push({ rel: `${lower}/${child.name}`, downloadUrl: child.download_url });
            }
          }
        }
      } catch (_e) {}
    } else if (item.type === 'file' && lower !== 'skill.md' && !SKIP_FILES.has(lower) && item.download_url && (item.size || 0) <= 120000) {
      if (/\.(md|txt|json|yaml|yml|py|sh|js|cjs|mjs|ts)$/i.test(lower)) {
        const bucket = /\.(py|sh|js|cjs|mjs|ts)$/i.test(lower) ? 'scripts' : /\.json|\.ya?ml$/i.test(lower) ? 'assets' : 'references';
        companions.push({ rel: `${bucket}/${item.name}`, downloadUrl: item.download_url });
      }
    }
  }
  return companions.slice(0, 18);
}

async function importGithub(url, opts = {}) {
  const parsed = parseGithubUrl(url);
  if (!parsed) return { error: 'Enter a valid GitHub URL (repo, subdirectory, or SKILL.md link).' };

  const { owner, repo } = parsed;
  let branch = parsed.branch;
  let relPath = parsed.path.replace(/^\/+|\/+$/g, '');

  if (!branch) {
    try {
      const meta = await fetchJson(`https://api.github.com/repos/${owner}/${repo}`);
      branch = meta.default_branch || 'main';
    } catch (_e) {
      branch = 'main';
    }
  }

  let skillMdUrl = '';
  let skillDir = '';
  let inferredId = opts.id ? toKebabId(opts.id) : '';

  if (parsed.kind === 'raw' || (parsed.kind === 'blob' && /\.md$/i.test(relPath))) {
    skillMdUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${relPath}`;
    const parts = relPath.split('/');
    parts.pop();
    skillDir = parts.join('/');
    if (!inferredId) {
      inferredId = toKebabId(parts[parts.length - 1] || relPath.replace(/\.md$/i, '') || repo);
    }
  } else {
    // Directory or repo root: probe for SKILL.md
    skillDir = relPath;
    const baseApi = `https://api.github.com/repos/${owner}/${repo}/contents/${skillDir ? encodeURI(skillDir) : ''}?ref=${encodeURIComponent(branch)}`;
    let entries;
    try { entries = await fetchJson(baseApi); } catch (e) { return { error: `Could not inspect GitHub folder: ${e.message}` }; }
    if (!Array.isArray(entries)) return { error: 'GitHub path did not resolve to a directory or markdown file.' };
    const entryMd = entries.find((e) => e.type === 'file' && e.name.toLowerCase() === 'skill.md');
    if (entryMd && entryMd.download_url) {
      skillMdUrl = entryMd.download_url;
      if (!inferredId) inferredId = toKebabId(skillDir.split('/').pop() || repo);
    } else {
      // Check if there's a skills/ subfolder or a single .md file
      const skillsSub = entries.find((e) => e.type === 'dir' && e.name.toLowerCase() === 'skills');
      if (skillsSub) {
        try {
          const subEntries = await fetchJson(skillsSub.url);
          const dirs = Array.isArray(subEntries) ? subEntries.filter((e) => e.type === 'dir') : [];
          if (dirs.length === 1) {
            return importGithub(`https://github.com/${owner}/${repo}/tree/${branch}/${dirs[0].path}`, opts);
          }
          if (dirs.length > 1) {
            return {
              error: `Repository contains ${dirs.length} skills under skills/. Pass a specific skill folder URL.`,
              available: dirs.slice(0, 20).map((d) => ({
                name: d.name,
                url: `https://github.com/${owner}/${repo}/tree/${branch}/${d.path}`,
              })),
            };
          }
        } catch (_e) {}
      }
      const anyMd = entries.find((e) => e.type === 'file' && /\.md$/i.test(e.name) && !SKIP_FILES.has(e.name.toLowerCase()));
      if (anyMd && anyMd.download_url) {
        skillMdUrl = anyMd.download_url;
        if (!inferredId) inferredId = toKebabId(anyMd.name.replace(/\.md$/i, ''));
      } else {
        return { error: 'No SKILL.md found at that GitHub location. Link directly to a skill folder or SKILL.md file.' };
      }
    }
  }

  let rawMd;
  try { rawMd = await fetchText(skillMdUrl); } catch (e) { return { error: `Could not download SKILL.md: ${e.message}` }; }

  const cleanSource = `https://github.com/${owner}/${repo}${skillDir ? `/tree/${branch}/${skillDir}` : ''}`;
  const normalized = normalizeSkillMarkdown(rawMd, inferredId, cleanSource);
  const targetId = opts.id ? toKebabId(opts.id) : normalized.id;

  const mainWrite = library.writeSkillFile(targetId, 'SKILL.md', normalized.markdown, { silent: true });
  if (mainWrite && mainWrite.error) return mainWrite;

  const filesWritten = ['SKILL.md'];
  const companions = await collectCompanions(owner, repo, branch, skillDir);
  for (const c of companions) {
    try {
      const text = await fetchText(c.downloadUrl);
      const w = library.writeSkillFile(targetId, c.rel, text, { silent: true });
      if (w && w.ok) filesWritten.push(c.rel);
    } catch (_e) {}
  }

  library.reload();
  library.emitChange({ action: 'import', id: targetId, path: 'SKILL.md', files: filesWritten, source: opts.source || 'agent' });
  const validation = library.validateSkill(targetId);
  return {
    ok: true,
    id: targetId,
    sourceUrl: cleanSource,
    filesWritten,
    validation,
  };
}

async function githubSearch(query, opts = {}) {
  const raw = String(query || '').trim();
  if (!raw) return { error: 'query is required.' };
  const limit = Math.max(1, Math.min(12, Number(opts.limit) || 8));
  const q = opts.skillsOnly ? `${raw} (SKILL.md OR agent-skills OR claude-skills)` : raw;
  const apiUrl = `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=${limit}`;
  try {
    const data = await fetchJson(apiUrl);
    const items = Array.isArray(data && data.items) ? data.items : [];
    return {
      ok: true,
      query: raw,
      total: Number(data && data.total_count) || items.length,
      results: items.slice(0, limit).map((r) => ({
        fullName: r.full_name,
        stars: r.stargazers_count || 0,
        description: (r.description || '').slice(0, 220),
        url: r.html_url,
        defaultBranch: r.default_branch || 'main',
        topics: Array.isArray(r.topics) ? r.topics.slice(0, 6) : [],
        updatedAt: r.pushed_at || r.updated_at || '',
      })),
    };
  } catch (e) {
    return {
      error: `GitHub search failed (${e.message}). Fall back to web_search with "site:github.com ${raw}".`,
    };
  }
}

function tree() {
  library.reload();
  return library.skillTree();
}

function listSkills() {
  library.reload();
  return library.skills().map((k) => ({
    id: k.id,
    title: k.title,
    category: k.category || '',
    use: k.use || '',
    source: k.source || 'harness',
    plugin: k.plugin || null,
    isFolder: Boolean(k.isFolder),
    files: Array.isArray(k.files) ? k.files : ['SKILL.md'],
    tags: Array.isArray(k.tags) ? k.tags : [],
    triggers: Array.isArray(k.triggers) ? k.triggers : [],
    sources: k.sources || '',
    chars: (k.body || '').length,
    lines: (k.body || '').split('\n').length,
  }));
}

function getSkill(id) {
  library.reload();
  return library.skill(String(id || '')) || null;
}

function searchSkills(query, opts = {}) {
  return library.smartSearchSkills(String(query || ''), {
    tags: Array.isArray(opts.tags) ? opts.tags : [],
    brain: Boolean(opts.brain),
    limit: Math.max(1, Math.min(20, Number(opts.limit) || 12)),
  });
}

const readFile = (id, relPath) => library.readSkillFile(id, relPath || 'SKILL.md');
const writeFile = (id, relPath, content, opts) => library.writeSkillFile(id, relPath || 'SKILL.md', content, opts);
const patchFile = (id, relPath, oldStr, newStr, replaceAll, opts) => library.patchSkillFile(id, relPath || 'SKILL.md', oldStr, newStr, replaceAll, opts);
const renameEntry = (req, opts) => library.renameSkillEntry(req, opts);
const deleteEntry = (id, relPath, opts) => library.deleteSkillEntry(id, relPath, opts);
const validate = (id) => library.validateSkill(id);

function saveSkill(spec, replace) {
  return library.saveSkill(spec || {}, Boolean(replace));
}

function scaffoldDraft(opts = {}) {
  return rust.callSync('studios.skillcreator.scaffold', {
    id: String(opts.id || ''),
    title: String(opts.title || ''),
    domain: String(opts.domain || ''),
  });
}

module.exports = {
  tree,
  listSkills,
  getSkill,
  searchSkills,
  readFile,
  writeFile,
  patchFile,
  renameEntry,
  deleteEntry,
  validate,
  saveSkill,
  scaffoldDraft,
  importGithub,
  githubSearch,
  parseGithubUrl,
  normalizeSkillMarkdown,
};
