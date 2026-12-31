// Expo SDK 52 uses a transpiled default import. tar 8 exposes named exports.
const fsPromises = require('node:fs/promises');
const tar = require('tar-current');

function createWin32SafeFs() {
  return {
    ...fsPromises,
    async open(path, flags, mode) {
      const handle = await fsPromises.open(path, flags, mode);
      const origStat = handle.stat.bind(handle);
      handle.stat = async (opts) => {
        const st = await origStat(opts);
        return Object.assign(Object.create(Object.getPrototypeOf(st)), st, { dev: 0 });
      };
      return handle;
    },
    async lstat(path, opts) {
      const st = await fsPromises.lstat(path, opts);
      return Object.assign(Object.create(Object.getPrototypeOf(st)), st, { dev: 0 });
    },
  };
}

function wrapCreate(fn) {
  return function createPatched(opts, fileList, cb) {
    if (process.platform === 'win32' && opts && typeof opts === 'object' && !opts.fs && !opts.sync) {
      return fn({ ...opts, fs: createWin32SafeFs() }, fileList, cb);
    }
    return fn(opts, fileList, cb);
  };
}

const create = wrapCreate(tar.create);
module.exports = { ...tar, create, c: create };
