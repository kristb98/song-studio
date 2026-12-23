/* server.js — zero-dependency static server + local audio proxy for Song Studio.
   Run: node server.js   (or: npm start)
   No npm packages, no node_modules. Hard cap: 700,000 bytes (700 KB) per proxied file. */

'use strict';

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 3000;
const MAX_PROXY_BYTES = 700000; // 700 KB hard limit
const MAX_URL_LEN = 4096;
const TIMEOUT_MS = 12000;
const MAX_REDIRECTS = 5;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.webm': 'audio/webm',
};

function sendJSON(res, status, obj) {
  if (res.headersSent) { try { res.destroy(); } catch (e) {} return; }
  const body = Buffer.from(JSON.stringify(obj));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

/* Block private / loopback / link-local addresses (SSRF protection). */
function blockedHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;

  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
    const p = h.split('.').map(Number);
    if (p.some(n => n > 255)) return true;
    if (p[0] === 0 || p[0] === 10 || p[0] === 127) return true;
    if (p[0] === 169 && p[1] === 254) return true;
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
    if (p[0] === 192 && p[1] === 168) return true;
    if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true;
    return false;
  }

  if (h === '::1' || h === '::') return true;
  if (h.startsWith('::ffff:')) return blockedHost(h.slice(7));
  if (/^f[cd]|^(fe[89ab])/i.test(h)) return true; // fc00::/7, fe80::/10
  return false;
}

function parseTarget(raw) {
  if (!raw || raw.length > MAX_URL_LEN) throw new Error('Invalid or too-long audio URL');
  let u;
  try { u = new URL(raw); } catch (e) { throw new Error('Invalid audio URL'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Only http/https links are supported');
  if (blockedHost(u.hostname)) throw new Error('Private or local addresses are not allowed');
  return u;
}

function proxyOnce(u, redirectsLeft, res) {
  const mod = u.protocol === 'https:' ? https : http;
  const req = mod.get(u, {
    headers: {
      'User-Agent': 'SongStudio/1.0',
      'Accept': 'audio/*,*/*;q=0.8',
    },
  }, upstream => {
    const status = upstream.statusCode || 502;
    if (status >= 300 && status < 400 && upstream.headers.location) {
      upstream.resume();
      if (redirectsLeft <= 0) return sendJSON(res, 502, { error: 'Too many redirects' });
      let next;
      try { next = parseTarget(new URL(upstream.headers.location, u).href); }
      catch (e) { return sendJSON(res, 400, { error: e.message }); }
      return proxyOnce(next, redirectsLeft - 1, res);
    }
    if (status < 200 || status >= 300) {
      upstream.resume();
      return sendJSON(res, 502, { error: 'Audio host returned HTTP ' + status });
    }
    const declared = Number(upstream.headers['content-length']);
    if (declared > MAX_PROXY_BYTES) {
      upstream.destroy();
      return sendJSON(res, 413, { error: 'File is larger than the 700 KB limit (' + Math.round(declared / 1000) + ' KB)' });
    }
    const headers = {
      'Content-Type': String(upstream.headers['content-type'] || 'application/octet-stream'),
      'Cache-Control': 'no-store',
      'X-Proxy-Limit': String(MAX_PROXY_BYTES),
    };
    if (Number.isFinite(declared) && declared > 0) headers['Content-Length'] = declared;
    res.writeHead(200, headers);
    let got = 0;
    upstream.on('data', chunk => {
      got += chunk.length;
      if (got > MAX_PROXY_BYTES) {
        upstream.destroy();
        return sendJSON(res, 413, { error: 'File is larger than the 700 KB limit' });
      }
      res.write(chunk);
    });
    upstream.on('end', () => { if (!res.writableEnded) res.end(); });
    upstream.on('error', () => { if (!res.writableEnded) res.destroy(); });
    res.on('close', () => { try { upstream.destroy(); } catch (e) {} });
  });

  req.setTimeout(TIMEOUT_MS, () => {
    try { req.destroy(); } catch (e) {}
    sendJSON(res, 504, { error: 'Download timed out (12s)' });
  });
  req.on('error', e => sendJSON(res, 502, { error: 'Could not reach audio host: ' + (e.message || 'network error') }));
}

function serveStatic(req, res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch (e) { return sendJSON(res, 400, { error: 'Bad path' }); }
  if (rel === '/' || rel.endsWith('/')) rel += 'index.html';
  const full = path.resolve(ROOT, '.' + rel);
  if (full !== ROOT && !full.startsWith(ROOT + path.sep)) return sendJSON(res, 403, { error: 'Forbidden' });
  fs.stat(full, (err, st) => {
    if (err || !st.isFile()) return sendJSON(res, 404, { error: 'Not found' });
    const headers = {
      'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size,
    };
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    const stream = fs.createReadStream(full);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  });
}

http.createServer((req, res) => {
  let u;
  try { u = new URL(req.url, 'http://localhost:' + PORT); }
  catch (e) { return sendJSON(res, 400, { error: 'Bad request' }); }

  if (u.pathname === '/health') {
    return sendJSON(res, 200, { ok: true, proxyBytesLimit: MAX_PROXY_BYTES, nodeModules: 0 });
  }
  if (u.pathname === '/proxy') {
    if (req.method !== 'GET') return sendJSON(res, 405, { error: 'Use GET' });
    let target;
    try { target = parseTarget(u.searchParams.get('url')); }
    catch (e) { return sendJSON(res, 400, { error: e.message }); }
    return proxyOnce(target, MAX_REDIRECTS, res);
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return sendJSON(res, 405, { error: 'Use GET' });
  serveStatic(req, res, u.pathname);
}).listen(PORT, () => {
  console.log('Song Studio ready at http://localhost:' + PORT);
  console.log('Zero dependencies; local audio proxy limit: ' + MAX_PROXY_BYTES + ' bytes (700 KB)');
});
