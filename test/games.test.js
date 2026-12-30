'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'raccfo-'));
process.env.CONFIG_DIR = dir;
const { server, describeLocal } = require('../server.js');

const put = (file, body, when) => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), body);
  if (when) fs.utimesSync(path.join(dir, file), when, when);
};
put('apps.json', JSON.stringify({ apps: [{ slug: 'storm', name: 'Storm' }, { slug: 'empty', name: 'Empty' }] }));
put('games/storm/Storm-0.23-windows.zip', '0123456789', new Date('2026-12-27'));
put('games/storm/Storm-0.22-windows.zip', 'old', new Date('2026-12-01'));
put('games/storm/Storm-0.23-linux.zip', 'linux');
put('games/storm/notes.txt', 'private');
put('games/storm/.hidden.zip', 'private');
put('games/unlisted/Unlisted.zip', 'private');

let base;
test.before(() => new Promise((ok) => server.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; ok(); })));
test.after(() => { server.close(); server.closeAllConnections(); fs.rmSync(dir, { recursive: true }); });

test('a zip is a Windows game unless its name says otherwise', () => {
  assert.equal(describeLocal('CityBuilder.zip').platform, 'windows');
  assert.equal(describeLocal('Trail-SteamDeck.zip').platform, 'linux');
  assert.equal(describeLocal('Machine-1.0.zip').platform, 'windows');
  assert.equal(describeLocal('Trail-mac.zip').platform, 'mac');
  assert.equal(describeLocal('save.json'), null);
});

test('the games folder is offered: newest build per platform, with its version', async () => {
  const { apps } = await (await fetch(`${base}/api/downloads`)).json();
  assert.deepEqual(apps.storm.files.map((f) => f.name).sort(), ['Storm-0.23-linux.zip', 'Storm-0.23-windows.zip']);
  assert.equal(apps.storm.files[0].version, '0.23');
  assert.equal(apps.empty, undefined);
  assert.equal(apps.unlisted, undefined);
});

test('a game downloads whole, or from where it stopped', async () => {
  const url = `${base}/files/storm/Storm-0.23-windows.zip`;
  const whole = await fetch(url);
  assert.equal(await whole.text(), '0123456789');
  assert.match(whole.headers.get('content-disposition'), /^attachment/);
  const etag = whole.headers.get('etag');
  const rest = await fetch(url, { headers: { Range: 'bytes=4-', 'If-Range': etag } });
  assert.equal(rest.status, 206);
  assert.equal(rest.headers.get('content-range'), 'bytes 4-9/10');
  assert.equal(await rest.text(), '456789');
  assert.equal((await fetch(url, { headers: { Range: 'bytes=4-', 'If-Range': '"older"' } })).status, 200);
  assert.equal((await fetch(url, { headers: { Range: 'bytes=50-' } })).status, 416);
});

test('nothing else in the folder can be fetched', async () => {
  for (const p of ['storm/notes.txt', 'storm/.hidden.zip', 'unlisted/Unlisted.zip', 'storm/..%2F..%2Fapps.json', '..%2Fstorm/Storm-0.23-windows.zip', 'storm/none.zip']) {
    assert.equal((await fetch(`${base}/files/${p}`)).status, 404, p);
  }
});
