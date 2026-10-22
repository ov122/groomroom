'use strict';

/**
 * Vercel serverless entry point.
 *
 * Vercel hands functions a plain (req, res) pair and a read-only filesystem, so
 * the long-running server in server.js is not started here — the same app is
 * invoked directly. All traffic to /api/* is rewritten here by vercel.json;
 * everything else is served from public/ by the CDN.
 *
 * Because there is no process to keep alive:
 *   - background jobs run from /api/cron/jobs (Vercel Cron), not setInterval
 *   - SQLite is unavailable, so Supabase must be configured via env vars
 */

const app = require('../server');

module.exports = (req, res) => app.handle(req, res);
