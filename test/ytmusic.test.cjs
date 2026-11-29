'use strict';

// YouTube Music panel (app/ytmusic.cjs): which pages stay in the panel and the ad request filter.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { inPanel, BLOCKED, cssColor, signInPage } = require('../app/ytmusic.cjs');

test('inPanel: YouTube, Google sign-in and consent stay in the panel', () => {
  for (const u of [
    'https://music.youtube.com/watch?v=x', 'https://www.youtube.com/signin?next=/', 'https://consent.youtube.com/m?continue=x',
    'https://accounts.google.com/v3/signin/identifier', 'https://accounts.google.de/ServiceLogin', 'https://consent.google.com/',
    'https://myaccount.google.co.uk/', 'https://www.google.com.br/accounts',
  ]) assert.equal(inPanel(u), true, u);
});

test('inPanel: other sites, look-alike hosts and plain http go to the system browser', () => {
  for (const u of [
    'https://example.com/', 'https://youtube.com.evil.example/', 'https://notyoutube.com/', 'https://google.com.evil.example/',
    'https://evilgoogle.com/', 'http://music.youtube.com/', 'javascript:alert(1)', 'not a url', '',
  ]) assert.equal(inPanel(u), false, u);
});

test('signInPage: only Google sign-in hosts get the Firefox user agent', () => {
  for (const u of ['https://accounts.google.com/v3/signin/identifier', 'https://accounts.google.de/ServiceLogin', 'https://accounts.youtube.com/accounts/SetSID', 'https://accounts.google.co.uk/']) {
    assert.equal(signInPage(u), true, u);
  }
  for (const u of ['https://music.youtube.com/', 'https://www.youtube.com/signin', 'https://myaccount.google.com/', 'https://accounts.google.com.evil.example/', 'http://accounts.google.com/', 'not a url']) {
    assert.equal(signInPage(u), false, u);
  }
});

test('cssColor: colours as getComputedStyle writes them pass, anything that could leave the rule is refused', () => {
  for (const c of ['#0a0a0a', 'rgb(16, 16, 16)', 'rgba(0, 0, 0, 0.5)', 'color(srgb 0.0627451 0.0627451 0.0627451)', 'color(srgb 1 1 1 / 0.5)']) {
    assert.equal(cssColor(c), c, c);
  }
  for (const c of ['red; } body { display: none', 'rgb(1,1,1)} html{x:1', 'url(x)', 'var(--x)', 'color(srgb 0 0 0) !important; }', '', null, 42]) {
    assert.equal(cssColor(c), '', String(c));
  }
});

test('BLOCKED: every entry is a scheme://host/path match pattern and none touches sign-in or playback', () => {
  assert.ok(BLOCKED.length >= 10);
  for (const p of BLOCKED) {
    assert.match(p, /^\*:\/\/(\*\.)?[a-z0-9.-]+\/\S*$/, p);
    assert.doesNotMatch(p, /accounts\.google|googlevideo|ytimg|youtubei\/v1\/(player|next|browse)\b(?!\/ad_break)/, p);
  }
});
