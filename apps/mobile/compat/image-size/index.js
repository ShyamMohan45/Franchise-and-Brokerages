// Metro 0.81 uses the synchronous v1 API for file paths and buffers.
const { readFileSync } = require('node:fs');
const { imageSize } = require('image-size-current');
module.exports = input => imageSize(typeof input === 'string' ? readFileSync(input) : input);
