'use strict';
/**
 * Thin wrapper over Rust `zenith_studios::codesign_editmode` (`studios.codesign.editmode_*`).
 */
const rust = require('../../rust-bridge.cjs');

const parseEditmodeBlock = (source) => rust.callSync('studios.codesign.editmode_parse', { source: String(source || '') });
const replaceEditmodeBlock = (source, newTokens) => rust.callSync('studios.codesign.editmode_replace', { source: String(source || ''), tokens: newTokens || {} });
const normalizeLegacyEditmodeBlock = (source) => rust.callSync('studios.codesign.editmode_normalize', { source: String(source || '') });
const parseTweakSchema = (source) => rust.callSync('studios.codesign.editmode_tweak_schema', { source: String(source || '') });
const replaceTweakSchema = (source, schema) => rust.callSync('studios.codesign.editmode_replace_schema', { source: String(source || ''), schema: schema || {} });
const inspectTweakSource = (source) => rust.callSync('studios.codesign.editmode_inspect', { source: String(source || '') });
const applyTweakPatchToFile = (absPath, patchTokens) => rust.callSync('studios.codesign.editmode_apply_file', { absPath: String(absPath || ''), patch: patchTokens || {} });

module.exports = {
  parseEditmodeBlock,
  replaceEditmodeBlock,
  normalizeLegacyEditmodeBlock,
  parseTweakSchema,
  replaceTweakSchema,
  inspectTweakSource,
  applyTweakPatchToFile,
};
