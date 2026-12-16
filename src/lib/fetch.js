"use strict";
module.exports = globalThis.fetch ? globalThis.fetch.bind(globalThis) : require('node-fetch');
