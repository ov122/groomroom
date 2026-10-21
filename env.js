'use strict';

/**
 * Minimal .env loader (no dependency).
 * Reads <project>/.env if it exists and fills in process.env without
 * overwriting variables that were already set in the real environment.
 */

const fs = require('fs');
const path = require('path');

const ENV_PATH = path.join(__dirname, '.env');
let loaded = false;

if (fs.existsSync(ENV_PATH)) {
  const text = fs.readFileSync(ENV_PATH, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    // strip matching quotes
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
  loaded = true;
}

module.exports = { ENV_PATH, loaded };
