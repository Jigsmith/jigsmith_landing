import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createHash } from 'node:crypto';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const source = readFileSync(new URL('../analytics.js', import.meta.url), 'utf8');
const [, revision, goatcounter] = html.match(/src="analytics.js\?v=(\w+)" data-goatcounter="([^"]+)"/);

function visits(hostname, { navigator = {}, framed = false, prerendering = false } = {}) {
  const calls = [];
  const window = {};
  window.top = framed ? {} : window;
  let activate;
  const document = {
    title: 'Jigsmith', referrer: 'https://example.org/private?example=1#frag',
    currentScript: { dataset: { goatcounter } }, prerendering,
    addEventListener(event, handler, options) {
      assert.equal(event, 'prerenderingchange');
      assert.equal(options.once, true);
      activate = handler;
    },
  };
  runInNewContext(source, {
    navigator, window, document, URL, location: { hostname, search: '?private=1' },
    fetch: async (url, options) => { calls.push({ url, options }); },
  });
  if (prerendering && activate) {
    assert.equal(calls.length, 0);
    activate();
  }
  return calls;
}

test('the homepage references the current analytics script', () => {
  assert.equal(revision, createHash('sha256').update(source).digest('hex').slice(0, 8));
});

test('count one landing visit without query strings, cookies or a full referrer', () => {
  for (const hostname of ['jigsmith.io','tryexhibit.dizzard.net','dizzard.net','momja.github.io','jigsmith.github.io','exhibit-launch-site.fly.dev']) {
    const calls = visits(hostname, { prerendering: hostname === 'jigsmith.io' });
    assert.equal(calls.length, 1, hostname);
    const [{url, options}] = calls;
    assert.equal(url.origin + url.pathname, 'https://dizzard.goatcounter.com/count');
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      p: hostname === 'jigsmith.io' ? '/jigsmith.io/' : '/exhibit_landing/',
      t: 'Jigsmith', r: 'https://example.org',
    });
    assert.equal(options.credentials, 'omit');
    assert.equal(options.referrerPolicy, 'origin');
  }
});

test('respect privacy choices and exclude frames, the app, and preview hosts', () => {
  for (const options of [{framed:true}, {navigator:{doNotTrack:'1'}}, {navigator:{globalPrivacyControl:true}}]) {
    assert.equal(visits('jigsmith.io', options).length, 0);
  }
  for (const host of ['app.jigsmith.io','localhost','preview.jigsmith.io']) assert.equal(visits(host).length, 0);
});
