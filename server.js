// Zero-dependency server: serves /public and exposes POST /api/analyze
const http = require('http');
const fs = require('fs');
const path = require('path');

// minimal .env loader
try {
  for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split('\n')) {
    const m = /^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
  }
} catch {}

const PORT = process.env.PORT || 3000;
const PUB = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.css': 'text/css' };

const { analyze } = require('./api/analyze');

http.createServer(async (req, res) => {
  if (req.method === 'POST' && req.url === '/api/analyze') {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 15e6) req.destroy(); });
    req.on('end', async () => {
      const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
      const want = process.env.APP_PASSCODE;
      if (want && req.headers['x-passcode'] !== want) return send(401, { error: 'Wrong passcode', code: 'passcode' });
      try { send(200, await analyze(JSON.parse(body))); }
      catch (e) { send(500, { error: e.message }); }
    });
    return;
  }
  const rel = req.url.split('?')[0];
  const file = path.normalize(path.join(PUB, rel === '/' ? 'index.html' : rel));
  if (!file.startsWith(PUB)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
}).listen(PORT, () => console.log(`Cal clone running → http://localhost:${PORT}`));
