'use strict';

const fs = require('fs');
const path = require('path');

const bundledPath = path.join(__dirname, 'index.bundled.cjs');
const app = fs.existsSync(bundledPath)
  ? require(bundledPath)
  : require('../legacy/server.js');

module.exports = app;