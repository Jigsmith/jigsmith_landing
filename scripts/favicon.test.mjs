import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

const root = new URL('..', import.meta.url);
const read = (name) => readFileSync(new URL(name, root));
const html = read('index.html').toString('utf8');

test('the homepage offers raster favicons for search engines', () => {
  const icons = [...html.matchAll(/<link rel="icon"[^>]*>/g)].map(([tag]) => tag);
  const hrefs = icons.map((tag) => tag.match(/href="([^"]+)"/)[1]);
  for (const size of [32, 48, 96, 144]) {
    assert.ok(hrefs.includes(`art/jigsmith-favicon-${size}.png`), `missing ${size}px PNG`);
  }
  assert.ok(hrefs.includes('favicon.ico'));
  assert.ok(hrefs.includes('art/jigsmith-favicon.svg'));
  for (const href of hrefs) {
    if (!/^https?:/.test(href)) assert.ok(existsSync(fileURLToPath(new URL(href, root))), href);
  }
});

function decodePng(png) {
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  let offset = 8;
  const data = [];
  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const kind = png.subarray(offset + 4, offset + 8).toString('ascii');
    if (kind === 'IDAT') data.push(png.subarray(offset + 8, offset + 8 + length));
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(data));
  assert.equal(raw.length, height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    assert.equal(raw[y * (1 + width * 4)], 0, 'unexpected PNG filter');
  }
  const at = (x, y) => {
    const start = y * (1 + width * 4) + 1 + x * 4;
    return [...raw.subarray(start, start + 4)];
  };
  return { width, height, at };
}

test('PNG icons have their declared dimensions and artifact-icon pixels', () => {
  for (const size of [32, 48, 96, 144]) {
    const { width, height, at } = decodePng(read(`art/jigsmith-favicon-${size}.png`));
    assert.equal(width, size);
    assert.equal(height, size);
    const step = size / 16;
    const cell = (gx, gy) => at(gx * step, gy * step);
    assert.deepEqual(cell(0, 0), [0x1f, 0x2a, 0x1c, 0xff]);
    assert.deepEqual(cell(1, 1), [0xd9, 0x43, 0x2b, 0xff]);
    assert.deepEqual(cell(10, 1), [0xf6, 0xef, 0xdc, 0xff]);
    assert.deepEqual(cell(10, 5), [0x2f, 0x6f, 0xc4, 0xff]);
    assert.deepEqual(cell(1, 13), [0xf2, 0xb6, 0x3c, 0xff]);
    assert.deepEqual(cell(9, 4), [0x1f, 0x2a, 0x1c, 0xff]);
  }
});

test('favicon.ico contains 16, 32 and 48 px icons', () => {
  const ico = read('favicon.ico');
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), 3);
  const sizes = [];
  for (let i = 0; i < 3; i++) {
    const offset = 6 + i * 16;
    const width = ico[offset] || 256;
    const height = ico[offset + 1] || 256;
    assert.equal(width, height);
    assert.ok(ico.readUInt32LE(offset + 12) > 0);
    sizes.push(width);
  }
  assert.deepEqual(sizes, [16, 32, 48]);
});

test('generated favicon assets match the artifact icon grid', () => {
  const script = fileURLToPath(new URL('generate-favicons.py', import.meta.url));
  const run = spawnSync('python3', [script, '--check'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr || run.stdout);
});

test('the container copies the raster favicon files', () => {
  const dockerfile = read('Dockerfile').toString();
  assert.match(dockerfile, /\bfavicon\.ico\b/);
  assert.match(dockerfile, /art\/\*\.png/);
});
