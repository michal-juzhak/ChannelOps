import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { decode, encode } from 'fast-png';

// Independent, unfiltered PNG fixtures: do not generate test inputs through the app codec.
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  let crc = 0xffffffff;
  for (const byte of body) {
    crc ^= byte;
    for (let n = 0; n < 8; n++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  const length = Buffer.alloc(4), checksum = Buffer.alloc(4);
  length.writeUInt32BE(data.length); checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([length, body, checksum]);
}
function png(width, height, data, { depth = 8, type = 6, palette, transparency } = {}) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = depth; header[9] = type;
  const rows = [];
  const stride = data.length / height;
  for (let y = 0; y < height; y++) rows.push(Buffer.from([0]), Buffer.from(data.slice(y * stride, (y + 1) * stride)));
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', header),
    ...(palette ? [chunk('PLTE', Buffer.from(palette))] : []),
    ...(transparency ? [chunk('tRNS', Buffer.from(transparency))] : []),
    chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge', headless: true });
const page = await browser.newPage({ acceptDownloads: true });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
const downloads = [];
page.on('download', d => downloads.push(d));
let checks = 0;
const pass = name => { checks++; console.log('PASS ' + name); };
async function load(selector, name, buffer) {
  await page.locator(selector).setInputFiles({ name, mimeType: 'image/png', buffer });
}
async function mode(value, op) {
  await page.selectOption('#mode', value);
  if (op) await page.selectOption('#op', op);
}
async function result(download) {
  const data = decode(await readFile(await download.path()), { checkCrc: true });
  return { name: download.suggestedFilename(), width: data.width, height: data.height, data: Array.from(data.data) };
}
async function finish(from, count = 1) {
  await page.waitForFunction(() => document.querySelector('#statusPill').textContent === 'Done');
  for (let i = 0; downloads.length < from + count && i < 100; i++) await new Promise(r => setTimeout(r, 20));
  assert.equal(downloads.length, from + count, 'download count');
  return Promise.all(downloads.slice(from).map(result));
}
async function run(count = 1) {
  // Avoid Chromium's ten-downloads-per-second throttle during automated batches.
  await new Promise(resolve => setTimeout(resolve, 1100));
  const from = downloads.length;
  await page.click('#processBtn');
  return finish(from, count);
}
async function pauseReads() {
  await page.evaluate(() => {
    const original = Blob.prototype.arrayBuffer;
    window.readPaused = false;
    const gate = new Promise(resolve => { window.releaseRead = resolve; });
    Blob.prototype.arrayBuffer = async function () {
      window.readPaused = true;
      await gate;
      return original.call(this);
    };
    window.restoreReads = () => { Blob.prototype.arrayBuffer = original; window.releaseRead(); };
  });
}
const pixels = [123,87,201,0, 123,87,201,1, 15,64,129,128, 7,8,9,255];
try {
  await page.goto(pathToFileURL(fileURLToPath(new URL('../index.html', import.meta.url))).href);
  assert.equal(await page.locator('#processBtn').isDisabled(), true);
  assert.equal(await page.locator('#op option').count(), 2);
  await mode('pack', 'pack_custom');
  for (const c of 'RGBA') {
    await load('#pickPack' + c, 'source.png', png(4, 1, pixels));
    await page.selectOption('#chPack' + c, c.toLowerCase());
  }
  const [packed] = await run();
  assert.deepEqual(packed.data, pixels);
  pass('custom RGBA pack preserves RGB at alpha 0, 1, 128 and 255');

  await mode('unpack', 'unpack_all');
  await load('#filePicker', 'normal.png', png(4, 1, pixels));
  const unpacked = await run(4);
  for (let c = 0; c < 4; c++) {
    assert.equal(unpacked[c].name, 'normal_' + 'RGBA'[c] + '.png');
    assert.deepEqual(unpacked[c].data, Array.from({ length: 4 }, (_, p) => [pixels[p*4+c],pixels[p*4+c],pixels[p*4+c],255]).flat());
  }
  pass('unpack all preserves hidden RGB and gives normal.png neutral channel names');
  for (const name of ['platform.png', 'rock_ORM.png', 'ORM.png', 'rock-orm-2.png']) {
    await load('#filePicker', name, png(1, 1, [10,20,30,0]));
    const outputs = await run(4);
    assert.equal(outputs[0].name, name.slice(0,-4) + (name === 'platform.png' ? '_R.png' : '_AO.png'));
  }
  pass('ORM naming requires a separate token');

  await mode('pack', 'pack_add_alpha');
  await load('#pickBase', 'base.png', png(4,1,pixels));
  await load('#pickAlpha', 'mask.png', png(2,1,[0,0,0,0, 1,1,1,0]));
  const [alpha] = await run();
  assert.deepEqual(alpha.data, pixels.map((v,i) => i % 4 === 3 ? (i < 8 ? 0 : 1) : v));
  pass('add alpha preserves hidden RGB and resizes raw mask samples');
  await page.check('#invertAlpha');
  const [inverted] = await run();
  assert.deepEqual(inverted.data, pixels.map((v,i) => i % 4 === 3 ? (i < 8 ? 255 : 254) : v));
  pass('invert alpha');

  await mode('pack', 'pack_custom');
  await page.click('#clearPackAll');
  await load('#pickPackR', 'old.png', png(1,1,[10,20,30,0]));
  await page.selectOption('#chPackR','g');
  await page.check('#invPackR');
  await pauseReads();
  let from = downloads.length;
  await page.click('#processBtn');
  await page.waitForFunction(() => window.readPaused);
  assert.equal(await page.locator('#processBtn').isDisabled(),true);
  await load('#pickPackR', 'new.png', png(1,1,[200,210,220,0]));
  await page.selectOption('#chPackR','b');
  await page.uncheck('#invPackR');
  await mode('unpack', 'unpack_one');
  assert.equal(await page.locator('#processBtn').isDisabled(),true);
  // Dispatch directly to exercise the guard in addition to the disabled button.
  await page.locator('#processBtn').dispatchEvent('click');
  await page.evaluate(() => window.restoreReads());
  const [snapshot] = await finish(from);
  assert.equal(snapshot.name,'old_PACK.png');
  assert.deepEqual(snapshot.data,[235,0,0,255]);
  pass('running job snapshots files, options and mode; overlapping jobs are rejected');
  assert.equal(await page.locator('#processBtn').isDisabled(),false);

  await mode('pack','pack_add_alpha');
  await page.uncheck('#invertAlpha');
  await pauseReads();
  from = downloads.length;
  await page.click('#processBtn');
  await page.waitForFunction(() => window.readPaused);
  await page.check('#invertAlpha');
  await page.click('#clearAddAlpha');
  await page.evaluate(() => window.restoreReads());
  const [alphaSnapshot] = await finish(from);
  assert.deepEqual(alphaSnapshot.data,alpha.data);
  assert.equal(await page.locator('#processBtn').isDisabled(),true);
  pass('add alpha snapshots inversion and survives clearing inputs during a job');

  await mode('unpack','unpack_one');
  await page.selectOption('#singleChannel','r');
  const fixtures = [
    ['gray.png', png(2,1,[7,201],{type:0}), [7,201]],
    ['gray-alpha.png', png(2,1,[7,0,201,1],{type:4}), [7,201]],
    ['rgb.png', png(2,1,[7,8,9,201,202,203],{type:2}), [7,201]],
    ['indexed.png', png(2,1,[0,1],{type:3,palette:[7,8,9,201,202,203],transparency:[0,1]}), [7,201]],
    ['gray-1bit.png', png(3,2,[0xa0,0x40],{type:0,depth:1}), [255,0,255,0,255,0]],
    ['indexed-1bit.png', png(3,2,[0xa0,0x40],{type:3,depth:1,palette:[7,8,9,201,202,203],transparency:[0,1]}), [201,7,201,7,201,7]],
    ['interlaced.png', Buffer.from(encode({width:4,height:1,data:Uint8Array.from(pixels),channels:4},{interlace:'Adam7'})), [123,123,15,7]],
  ];
  for (const [name, bytes, expected] of fixtures) {
    await load('#filePicker',name,bytes);
    const [output] = await run();
    assert.deepEqual(output.data,expected.flatMap(v=>[v,v,v,255]),name);
  }
  pass('grayscale, RGB, gray-alpha, indexed, packed-bit rows and interlaced PNGs');

  await load('#filePicker','bad.png',Buffer.from('not PNG'));
  from=downloads.length;
  await page.click('#processBtn');
  await page.waitForFunction(() => document.querySelector('#statusPill').textContent === 'Error');
  assert.equal(await page.locator('#processBtn').isDisabled(),false);
  assert.equal(downloads.length,from);
  await load('#filePicker','16bit.png',png(1,1,[0,123,0,87,0,201,0,1],{depth:16}));
  await page.click('#processBtn');
  await page.waitForFunction(() => document.querySelector('#log').textContent.includes('16-bit PNGs are not supported'));
  assert.equal(downloads.length,from);
  await load('#filePicker','recovered.png',png(1,1,[11,22,33,0]));
  assert.deepEqual((await run())[0].data,[11,11,11,255]);
  pass('bad and unsupported inputs fail clearly; next valid job succeeds');

  const before=downloads.length;
  await page.focus('#singleChannel');
  await page.keyboard.press('Enter');
  assert.equal(downloads.length,before);
  await page.focus('#processBtn');
  await page.keyboard.press('Enter');
  await finish(before);
  pass('Enter on controls does not trigger duplicate processing');
  assert.deepEqual(errors,[]);
  console.log(`CHANNEL_OPS_CHECK_OK (${checks} checks, ${downloads.length} verified PNG downloads)`);
} finally {
  await browser.close();
}
