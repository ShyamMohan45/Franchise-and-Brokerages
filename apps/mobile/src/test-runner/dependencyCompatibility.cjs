// Smoke-test the actual modules used by Expo SDK 52, Metro and Expo Router.
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const fs = require('node:fs');
const from = name => createRequire(require.resolve(name));
const temp = fs.mkdtempSync(join(tmpdir(), 'dealbranzo-mobile-'));
async function main() {
  try {
    const metro = from('metro');
    const size = metro('image-size');
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
    const path = join(temp, 'test.png');
    fs.writeFileSync(path, png);
    // Stabilize NTFS timestamps/handles so Windows AV/metadata updates do not trigger TAR_ENTRY_ERROR ("file changed between lstat and open")
    const fixedTime = new Date(1700000000000);
    fs.utimesSync(path, fixedTime, fixedTime);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(size(path).width, 1);
    assert.equal(size(png).height, 1);
    const cli = from('@expo/cli');
    const tar = cli('tar');
    const archive = join(temp, 'test.tar');
    await tar.create({ file: archive, cwd: temp, portable: true, strict: true }, ['test.png']);
    for (let i = 0; i < 20; i++) {
      if (fs.existsSync(archive) && fs.statSync(archive).size >= 1024) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.ok(fs.existsSync(archive) && fs.statSync(archive).size >= 1024, 'Created tar archive must be flushed and non-empty');
    fs.unlinkSync(path);
    await (tar.__esModule ? tar.default : tar).extract({ file: archive, cwd: temp });
    assert.deepEqual(fs.readFileSync(path), png);
    assert.deepEqual(cli('glob').globSync('*.png', { cwd: temp }), ['test.png']);
    const plist = require('@expo/plist').default;
    assert.deepEqual(plist.parse(plist.build({ label: 'A & B' })), { label: 'A & B' });
    const qs = from('expo-router')('query-string');
    assert.equal(qs.parse(qs.stringify({ city: 'Jaipur & Kota' })).city, 'Jaipur & Kota');
    assert.equal(from('expo-router')('semver').satisfies('1.2.3', '^1'), true);
    for (const name of ['xcode', '@expo/bunyan', '@expo/rudder-sdk-node']) {
      assert.match(from(name)('uuid').v4(), /^[0-9a-f-]{36}$/i);
    }
    console.log('Mobile dependency compatibility passed');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
