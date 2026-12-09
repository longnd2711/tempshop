import http from 'node:http';
import net from 'node:net';

const LISTEN_HOST = process.env.BRIDGE_HOST || '0.0.0.0';
const LISTEN_PORT = Number(process.env.BRIDGE_PORT || 9109);
const MAX_BODY_BYTES = 256 * 1024;
const TCP_TIMEOUT_MS = 5000;

function isValidIpv4(raw) {
  if (typeof raw !== 'string') return false;
  const match = raw.trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) return false;
  return match.slice(1).every((part) => {
    if (part.length > 1 && part.startsWith('0')) return false;
    const n = Number(part);
    return Number.isInteger(n) && n >= 0 && n <= 255;
  });
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(payload));
}

function sendTcpEscPos(ipAddress, port, dataBuffer) {
  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    let settled = false;

    const finish = (err) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err);
      else resolve();
    };

    socket.setTimeout(TCP_TIMEOUT_MS);
    socket.once('timeout', () => {
      finish(new Error(`Timeout ket noi may in ${ipAddress}:${port}`));
    });
    socket.once('error', (err) => {
      finish(err);
    });
    socket.connect(port, ipAddress, () => {
      socket.write(dataBuffer, (writeErr) => {
        if (writeErr) {
          finish(writeErr);
          return;
        }
        socket.end(() => finish());
      });
    });
  });
}

const server = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    res.end();
    return;
  }

  if (req.method === 'GET' && req.url === '/health') {
    sendJson(res, 200, { ok: true, service: 'lan-print-bridge' });
    return;
  }

  if (req.method !== 'POST' || req.url !== '/print') {
    sendJson(res, 404, { ok: false, error: 'Not found' });
    return;
  }

  let bodyLength = 0;
  const chunks = [];
  let aborted = false;

  req.on('data', (chunk) => {
    bodyLength += chunk.length;
    if (bodyLength > MAX_BODY_BYTES) {
      aborted = true;
      sendJson(res, 413, { ok: false, error: 'Payload too large' });
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });

  req.on('end', async () => {
    if (aborted) return;
    try {
      const rawJson = Buffer.concat(chunks).toString('utf8');
      const body = JSON.parse(rawJson);
      const ipAddress = typeof body.ipAddress === 'string' ? body.ipAddress.trim() : '';
      const port = Number(body.port || 9100);
      const dataBase64 = typeof body.dataBase64 === 'string' ? body.dataBase64.trim() : '';

      if (!isValidIpv4(ipAddress)) {
        sendJson(res, 400, { ok: false, error: 'Invalid printer IPv4 address' });
        return;
      }
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        sendJson(res, 400, { ok: false, error: 'Invalid printer TCP port' });
        return;
      }
      if (!dataBase64) {
        sendJson(res, 400, { ok: false, error: 'Missing ESC/POS dataBase64' });
        return;
      }

      const buffer = Buffer.from(dataBase64, 'base64');
      await sendTcpEscPos(ipAddress, port, buffer);
      sendJson(res, 200, {
        ok: true,
        ipAddress,
        port,
        bytesSent: buffer.length,
        orderCode: body.orderCode || null,
      });
    } catch (err) {
      sendJson(res, 502, {
        ok: false,
        error: err instanceof Error ? err.message : 'Print failed',
      });
    }
  });
});

server.listen(LISTEN_PORT, LISTEN_HOST, () => {
  console.log(
    `[LAN Print Bridge] Dang lang nghe tai http://${LISTEN_HOST}:${LISTEN_PORT}/print`,
  );
});
