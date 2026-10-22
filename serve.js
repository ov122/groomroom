'use strict';

/**
 * Local entry point — starts a real HTTP server.
 *
 * Deps: node_modules is optional (see micro-http.js), so nothing here needs
 * installing. On Vercel this file is not used at all: the platform imports
 * server.js and calls the exported handler per request.
 */

const http = require('http');
const path = require('path');
const fs = require('fs');

// Optional vendored deps, kept for the SQLite fallback path.
const vendor = path.join(__dirname, 'vendor');
if (fs.existsSync(vendor)) {
  process.env.NODE_PATH = [vendor, process.env.NODE_PATH].filter(Boolean).join(path.delimiter);
  require('module').Module._initPaths();
}

const handler = require('./server');

const PORT = process.env.PORT || 3000;

// server.js deliberately does not listen when imported (Vercel owns that), so
// the local server is started here.
const server = http.createServer((req, res) => handler(req, res));

server.on('error', (err) => {
  console.error('[server] ' + err.message);
  process.exit(1);
});

server.listen(PORT, '0.0.0.0', () => {
  const store = require('./store');
  const { todayStr } = require('./dates');
  console.log(`GroomRoom running at http://localhost:${PORT}  (owner PIN: ${process.env.OWNER_PIN || '1234'})`);
  console.log(`Data: ${store.driver}${store.driver === 'supabase' ? ` → ${process.env.SUPABASE_URL}` : ''}`);
  console.log(`Timezone: ${process.env.TZ} — today is ${todayStr()}`);
});
