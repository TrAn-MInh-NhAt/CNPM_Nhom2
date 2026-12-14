/**
 * realtimeBus.js
 * Kênh đồng bộ thời gian thực (Server-Sent Events) giữa Giáo viên, Học sinh và Admin.
 */

const clients = new Set();

function attachClient(req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });

  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  const client = {
    res,
    userId: req.session && req.session.user ? req.session.user.MaNguoiDung : null,
    role: req.session && req.session.user ? req.session.user.VaiTro : null
  };
  clients.add(client);

  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, ts: Date.now() })}\n\n`);

  const keepAlive = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(keepAlive);
      clients.delete(client);
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(keepAlive);
    clients.delete(client);
  });
}

function broadcast(type, payload = {}) {
  if (clients.size === 0) return;
  const frame = `event: sync\ndata: ${JSON.stringify({ type, payload, ts: Date.now() })}\n\n`;
  for (const client of Array.from(clients)) {
    try {
      client.res.write(frame);
    } catch {
      clients.delete(client);
    }
  }
}

module.exports = { attachClient, broadcast };
