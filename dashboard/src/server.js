const http = require('http');
const fs = require('fs');
const path = require('path');
const { ParkingMqttClient } = require('./mqttClient');

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

const mqttClient = new ParkingMqttClient();
const sseClients = new Set();

function sendJson(res, statusCode, body) {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function broadcastSse(eventName, data) {
  const frame = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    res.write(frame);
  }
}

mqttClient.on('update', (update) => {
  broadcastSse('update', update);
});

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk.toString('utf8');
      if (raw.length > 16 * 1024) {
        reject(new Error('Request body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (_err) {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(reqPath, res) {
  const normalized = reqPath === '/' ? '/index.html' : reqPath;
  const resolved = path.resolve(PUBLIC_DIR, `.${normalized}`);

  // Prevent directory traversal outside public/
  if (!resolved.startsWith(PUBLIC_DIR)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  fs.readFile(resolved, (err, content) => {
    if (err) {
      res.writeHead(err.code === 'ENOENT' ? 404 : 500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(err.code === 'ENOENT' ? 'Not Found' : 'Internal Server Error');
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(content);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);

  if (req.method === 'GET' && url.pathname === '/api/state') {
    sendJson(res, 200, mqttClient.getSnapshot());
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });
    sseClients.add(res);
    res.write(`event: snapshot\ndata: ${JSON.stringify({ reason: 'initial', state: mqttClient.getSnapshot() })}\n\n`);

    req.on('close', () => {
      sseClients.delete(res);
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/control') {
    try {
      const body = await readJsonBody(req);
      const { kind, payload } = body || {};
      if (!kind || !payload || typeof payload !== 'object') {
        sendJson(res, 400, { ok: false, error: 'Expected { kind, payload }' });
        return;
      }
      const published = await mqttClient.publishCommand(kind, payload);
      sendJson(res, 200, { ok: true, ...published });
    } catch (err) {
      const status = err.message.includes('not connected') ? 503 : 400;
      sendJson(res, status, { ok: false, error: err.message });
    }
    return;
  }

  if (req.method === 'GET') {
    serveStatic(url.pathname, res);
    return;
  }

  res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Method Not Allowed');
});

const keepaliveTimer = setInterval(() => {
  for (const res of sseClients) {
    res.write(': keepalive\n\n');
  }
}, 15000);

mqttClient.connect();

server.listen(PORT, HOST, () => {
  console.log(`[dashboard] HTTP server listening on http://${HOST}:${PORT}`);
  console.log(`[dashboard] Connecting to MQTT broker at ${mqttClient.brokerUrl}`);
});

async function shutdown() {
  clearInterval(keepaliveTimer);
  for (const res of sseClients) {
    res.end();
  }
  sseClients.clear();
  await mqttClient.close();
  server.close(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
