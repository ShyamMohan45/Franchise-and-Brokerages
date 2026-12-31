const fs = require('node:fs');
const path = require('node:path');
if (!process.env.EXPO_NO_METRO_WORKSPACE_ROOT) {
  process.env.EXPO_NO_METRO_WORKSPACE_ROOT = '1';
}
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const realDir = fs.realpathSync(__dirname);
if (realDir !== __dirname) {
  config.watchFolders = Array.from(new Set([...(config.watchFolders || []), realDir]));
}
config.resolver.unstable_enableSymlinks = true;
config.resolver.extraNodeModules = {
  ...(config.resolver.extraNodeModules || {}),
  'decode-uri-component': path.resolve(__dirname, 'compat/decode-uri-component'),
};

module.exports = config;
