// query-string 7 expects the decoder itself from require().
const decoder = require('decode-uri-component-current');
module.exports = decoder.default || decoder;
