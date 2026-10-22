'use strict';

/**
 * A very small Express-compatible layer built on Node's http module.
 *
 * Why this exists: the sandbox this app is developed in periodically wipes
 * node_modules, which took the server down mid-session (twice) and left the
 * user clicking a dead page. The app only ever used three Express features —
 * routing, JSON bodies, static files — so they are implemented here against
 * the standard library. Zero dependencies means nothing can be wiped.
 *
 * Supports: app.get/post/put/patch/delete, app.use (plain, mounted, and
 * 4-arity error handlers), :param routes, express.json(), express.static(),
 * res.json/status/send/redirect/append/set, req.body/query/params/get().
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

function compile(pattern) {
  const keys = [];
  const source = pattern
    .replace(/[.*+?^${}()|[\]\\]/g, (m) => (m === '*' ? '.*' : `\\${m}`))
    .replace(/\\?:([A-Za-z0-9_]+)/g, (_, key) => {
      keys.push(key);
      return '([^/]+)';
    });
  return { regex: new RegExp(`^${source}/?$`), keys };
}

function decorate(req, res) {
  const parsed = new URL(req.url, 'http://placeholder.local');
  req.path = parsed.pathname;
  req.originalUrl = req.url;
  req.query = {};
  for (const [key, value] of parsed.searchParams) req.query[key] = value;

  req.get = (name) => {
    const value = req.headers[String(name).toLowerCase()];
    return Array.isArray(value) ? value[0] : value;
  };
  req.protocol = (req.headers['x-forwarded-proto'] || '').split(',')[0] || (req.socket && req.socket.encrypted ? 'https' : 'http');
  req.secure = req.protocol === 'https';
  req.params = {};

  let status = 200;
  const originalWriteHead = res.writeHead.bind(res);

  res.status = (code) => {
    status = code;
    res.statusCode = code;
    return res;
  };
  res.set = (name, value) => {
    res.setHeader(name, value);
    return res;
  };
  res.append = (name, value) => {
    const existing = res.getHeader(name);
    if (existing === undefined) res.setHeader(name, value);
    else res.setHeader(name, [].concat(existing, value));
    return res;
  };
  res.json = (payload) => {
    if (res.writableEnded) return res;
    const body = JSON.stringify(payload);
    if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Length', Buffer.byteLength(body));
    res.statusCode = status;
    res.end(body);
    return res;
  };
  res.send = (payload) => {
    if (res.writableEnded) return res;
    if (payload === undefined || payload === null) return res.end();
    if (Buffer.isBuffer(payload)) {
      res.setHeader('Content-Length', payload.length);
      return res.end(payload);
    }
    if (typeof payload === 'object') return res.json(payload);
    res.statusCode = status;
    if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Length', Buffer.byteLength(String(payload)));
    return res.end(String(payload));
  };
  res.redirect = (location, code = 302) => {
    if (res.writableEnded) return res;
    res.statusCode = code;
    res.setHeader('Location', location);
    res.end();
    return res;
  };
}

function run(handler, req, res, next) {
  let called = false;
  const done = (err) => {
    if (called) return;
    called = true;
    next(err);
  };
  try {
    if (handler.length >= 4) return handler(req, res, done);
    const result = handler(req, res, done);
    if (result && typeof result.then === 'function') {
      result.catch(done);
    } else if (!res.writableEnded && handler.length < 3) {
      // A 2-arity handler that didn't respond is a bug, but hanging is worse.
      done();
    }
    return result;
  } catch (err) {
    return done(err);
  }
}

function express() {
  const layers = [];
  let notFound = null;
  let errorHandler = null;
  let listenArgs = null;

  const app = {};

  function add(method, pattern, handlers) {
    const { regex, keys } = compile(pattern);
    handlers.forEach((handler) => {
      layers.push({ kind: 'route', method, regex, keys, handler });
    });
  }

  ['get', 'post', 'put', 'patch', 'delete', 'options', 'head'].forEach((method) => {
    app[method] = (pattern, ...handlers) => add(method.toUpperCase(), pattern, handlers);
  });

  app.set = (key, value) => {
    if (key === 'trust proxy') app._trustProxy = value;
    return app;
  };

  app.use = (...args) => {
    if (typeof args[0] === 'string') {
      const prefix = args[0].replace(/\/$/, '');
      const handler = args[1];
      layers.push({
        kind: 'mount',
        prefix,
        handler,
        isError: handler.length >= 4,
      });
      return app;
    }
    const handler = args[0];
    layers.push({ kind: 'use', handler, isError: handler.length >= 4 });
    return app;
  };

  /** Call this from a platform that hands you (req, res) — see api/index.js. */
  app.handle = (req, res) => handle(req, res);

  app.listen = (port, host, callback) => {
    const server = http.createServer((req, res) => handle(req, res));
    listenArgs = { port, host, callback };
    server.listen(port, host, callback);
    server.on('error', (err) => {
      // EADDRINUSE must exit, not linger: run.sh then retries with a clean slate.
      console.error('[server] ' + err.message);
      process.exit(1);
    });
    return server;
  };

  async function handle(req, res) {
    decorate(req, res);
    let index = 0;

    const next = (err) => {
      if (res.writableEnded) return;

      if (err) {
        // Error path: skip to the nearest 4-arity handler.
        while (index < layers.length) {
          const layer = layers[index++];
          if (layer.isError) {
            const target = layer.kind === 'mount'
              ? pathToMatch(layer, req)
              : null;
            if (layer.kind === 'mount' && !target) continue;
            return run(layer.handler, req, res, errorHandler ? errorHandler : () => finish(err));
          }
        }
        return finish(err);
      }

      while (index < layers.length) {
        const layer = layers[index++];

        if (layer.isError) continue;

        if (layer.kind === 'use') {
          let advanced = false;
          const before = index;
          run(layer.handler, req, res, (e) => {
            advanced = true;
            next(e);
          });
          if (!res.writableEnded && !advanced) {
            if (index === before) return; // async handler still running
            continue;
          }
          return;
        }

        if (layer.kind === 'mount') {
          const matched = pathToMatch(layer, req);
          if (!matched) continue;
          let advanced = false;
          const before = index;
          run(layer.handler, req, res, (e) => {
            advanced = true;
            next(e);
          });
          if (!res.writableEnded && !advanced) {
            if (index === before) return;
            continue;
          }
          return;
        }

        // route
        if (layer.method !== req.method) continue;
        const match = layer.regex.exec(req.path);
        if (!match) continue;

        const params = {};
        layer.keys.forEach((key, i) => {
          params[key] = decodeURIComponent(match[i + 1] || '');
        });
        const previous = req.params;
        req.params = { ...previous, ...params };
        let advanced = false;
        const before = index;
        run(layer.handler, req, res, (e) => {
          advanced = true;
          next(e);
        });
        if (!res.writableEnded && !advanced) {
          if (index === before) return;
          continue;
        }
        return;
      }

      if (!res.writableEnded) {
        res.status(404).json({ error: 'Not found.' });
      }
    };

    function finish(err) {
      if (res.writableEnded) return;
      const status = err.status || err.statusCode || 500;
      if (status >= 500) console.error(err);
      res.status(status).json({ error: err.message || 'Something went wrong.' });
    }

    next();
  }

  return app;
}

function pathToMatch(layer, req) {
  const prefix = layer.prefix;
  if (req.path === prefix || req.path.startsWith(prefix + '/')) return true;
  return false;
}

express.json = (options = {}) => {
  const limit = options.limit || 1024 * 1024;
  return function jsonBody(req, res, next) {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    // Some platforms (Vercel) parse JSON before calling the handler. Reading a
    // already-drained stream would wait for 'end' forever, so trust theirs.
    if (req.body !== undefined && req.body !== null && typeof req.body === 'object') return next();
    const type = String(req.headers['content-type'] || '');
    if (!type.includes('application/json')) return next();

    let size = 0;
    const chunks = [];
    let finished = false;

    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        finished = true;
        req.destroy();
        const err = new Error('Payload too large.');
        err.status = 413;
        next(err);
      } else {
        chunks.push(chunk);
      }
    });

    req.on('end', () => {
      if (finished) return;
      finished = true;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        req.body = {};
        return next();
      }
      try {
        req.body = JSON.parse(raw);
        next();
      } catch {
        const err = new Error('Malformed request.');
        err.status = 400;
        err.type = 'entity.parse.failed';
        next(err);
      }
    });

    req.on('error', (err) => {
      if (!finished) {
        finished = true;
        next(err);
      }
    });
  };
};

express.static = (root, options = {}) => {
  const base = path.resolve(root);
  return function staticFiles(req, res, next) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();

    let relative;
    try {
      relative = decodeURIComponent(req.path);
    } catch {
      return next();
    }
    if (relative.includes('\0')) return next();
    if (relative.endsWith('/')) relative += 'index.html';

    const filePath = path.resolve(base, '.' + relative);
    if (filePath !== base && !filePath.startsWith(base + path.sep)) return next();

    fs.stat(filePath, (err, stat) => {
      if (err) return next();
      if (stat.isDirectory()) {
        const index = path.join(filePath, 'index.html');
        return fs.stat(index, (e2, s2) => (e2 || !s2.isFile() ? next() : sendFile(index, s2)));
      }
      if (!stat.isFile()) return next();
      sendFile(filePath, stat);
    });

    function sendFile(file, stat) {
      const ext = path.extname(file).toLowerCase();
      if (!res.getHeader('Content-Type')) {
        res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
      }
      if (options.setHeaders) options.setHeaders(res, file);
      if (options.maxAge) res.setHeader('Cache-Control', `public, max-age=${Math.floor(options.maxAge / 1000)}`);
      res.setHeader('Content-Length', stat.size);
      res.statusCode = 200;

      if (req.method === 'HEAD') return res.end();

      const stream = fs.createReadStream(file);
      stream.on('error', () => {
        if (!res.writableEnded) res.end();
      });
      stream.pipe(res);
    }
  };
};

module.exports = express;
module.exports.default = express;
