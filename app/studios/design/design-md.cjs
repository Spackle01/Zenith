'use strict';
/**
 * Thin wrapper over Rust `zenith_studios::codesign_design_md` (`studios.codesign.design_md_*`).
 */
const rust = require('../../rust-bridge.cjs');

const parseDesignMd = (raw) => rust.callSync('studios.codesign.design_md_parse', { raw: String(raw || '') });
const validateDesignMd = (raw) => rust.callSync('studios.codesign.design_md_validate', { raw: String(raw || '') });
const serializeDesignMd = (frontmatter, bodySections) => rust.callSync('studios.codesign.design_md_serialize', {
  frontmatter: frontmatter || {},
  sections: Array.isArray(bodySections) ? bodySections : [],
});
const formatDesignMdForPrompt = (raw) => rust.callSync('studios.codesign.design_md_format_prompt', { raw: String(raw || '') });
const extractSummaryFromDesignMd = (raw) => rust.callSync('studios.codesign.design_md_summary', { raw: String(raw || '') });
const extractFromCssVars = (cssText) => rust.callSync('studios.codesign.design_md_css_vars', { css: String(cssText || '') });

module.exports = {
  parseDesignMd,
  validateDesignMd,
  serializeDesignMd,
  formatDesignMdForPrompt,
  extractSummaryFromDesignMd,
  extractFromCssVars,
};
