'use strict';

/**
 * Entry point that works even when node_modules has been wiped.
 *
 * Dependencies are vendored in ./vendor (copied from node_modules at build
 * time). Node resolves NODE_PATH before node_modules, so the app boots either
 * way. Keeps the sandbox preview alive across workspace resets.
 */

const path = require('path');
const fs = require('fs');

const vendor = path.join(__dirname, 'vendor');
if (fs.existsSync(vendor)) {
  process.env.NODE_PATH = [vendor, process.env.NODE_PATH].filter(Boolean).join(path.delimiter);
  require('module').Module._initPaths();
}

require('./server');
