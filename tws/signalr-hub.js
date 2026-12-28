'use strict';
/**
 * Lightweight SignalR JSON Hub Protocol v1 Server & hubContext for TWS Indicator Sessions.
 *
 * Supports:
 * - POST /hubs/session/negotiate (and /signalr/negotiate) -> SignalR negotiate v1 payload
 * - WebSocket transport (RFC 6455, zero external deps) Speaking SignalR JSON framing (\x1e)
 * - RegisterSession(indicatorName, customerId) hub invocation
 * - hubContext.notifySessionKilled(...) to push "SessionKilled" to the displaced client
 * - Optional webhook relay via SIGNALR_WEBHOOK_URL if an external SignalR hub is also used
 */
const crypto = require('crypto');

const RS = '\x1e'; // SignalR JSON record separator
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function parseQuery(reqUrl) {
  try {
    return new URL(reqUrl, 'http://localhost').searchParams;
  } catch {
    return new URLSearchParams();
  }
}

function encodeWsFrame(text) {
  const payload = Buffer.from(String(text), 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81; // FIN + text opcode
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeUInt32BE(0, 2);
    header.writeUInt32BE(len, 6);
  }
  return Buffer.concat([header, payload]);
}

function encodeWsPong(payload) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.alloc(0);
  const header = Buffer.alloc(2);
  header[0] = 0x8a; // FIN + pong
  header[1] = Math.min(125, data.length);
  return Buffer.concat([header, data.slice(0, 125)]);
}

function decodeWsFrames(buffer) {
  const messages = [];
  let offset = 0;
  while (offset + 2 <= buffer.length) {
    const b1 = buffer[offset];
    const b2 = buffer[offset + 1];
    const opcode = b1 & 0x0f;
    const masked = (b2 & 0x80) !== 0;
    let len = b2 & 0x7f;
    let pos = offset + 2;
    if (len === 126) {
      if (pos + 2 > buffer.length) break;
      len = buffer.readUInt16BE(pos);
      pos += 2;
    } else if (len === 127) {
      if (pos + 8 > buffer.length) break;
      const hi = buffer.readUInt32BE(pos);
      const lo = buffer.readUInt32BE(pos + 4);
      len = hi * 4294967296 + lo;
      pos += 8;
    }
    const maskLen = masked ? 4 : 0;
    if (pos + maskLen + len > buffer.length) break;
    const maskKey = masked ? buffer.subarray(pos, pos + 4) : null;
    pos += maskLen;
    const data = Buffer.from(buffer.subarray(pos, pos + len));
    if (masked && maskKey) {
      for (let i = 0; i < data.length; i++) data[i] ^= maskKey[i % 4];
    }
    messages.push({ opcode, data });
    offset = pos + len;
  }
  return { messages, remaining: buffer.subarray(offset) };
}

function createSignalRHub({ resolveBearerCustomer } = {}) {
  const connections = new Map(); // connectionId -> { id, userId, indicatorCode, customerId, sendFrame, sseRes, socket, handshakeDone, createdAt }
  const pendingTokens = new Map(); // connectionToken -> { connectionId, userId, indicatorCode, customerId, createdAt }
  const recentNotifications = [];
  const attachedServers = new WeakSet();

  function cleanExpiredPending() {
    const cutoff = Date.now() - 5 * 60 * 1000;
    for (const [tok, info] of pendingTokens.entries()) {
      if (info.createdAt < cutoff) pendingTokens.delete(tok);
    }
  }

  function bindConnectionMetadata(conn, { userId, indicatorCode, customerId }) {
    if (userId != null) conn.userId = userId;
    if (indicatorCode) conn.indicatorCode = String(indicatorCode).trim().toLowerCase();
    if (customerId) conn.customerId = String(customerId).trim();
  }

  function sendSignalRJson(conn, obj) {
    const raw = JSON.stringify(obj) + RS;
    if (typeof conn.sendFrame === 'function') {
      conn.sendFrame(raw);
      return true;
    }
    if (conn.sseRes && !conn.sseRes.writableEnded) {
      conn.sseRes.write(`data: ${JSON.stringify(obj)}\n\n`);
      return true;
    }
    return false;
  }

  function handleSignalRPayload(conn, chunkText) {
    const parts = String(chunkText || '').split(RS);
    for (const part of parts) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      let msg;
      try { msg = JSON.parse(trimmed); } catch { continue; }
      if (!conn.handshakeDone && msg && msg.protocol) {
        conn.handshakeDone = true;
        sendSignalRJson(conn, {});
        continue;
      }
      if (!msg || typeof msg !== 'object') continue;
      if (msg.type === 6) {
        sendSignalRJson(conn, { type: 6 });
        continue;
      }
      if (msg.type === 1 && typeof msg.target === 'string') {
        const target = msg.target.toLowerCase();
        const args = Array.isArray(msg.arguments) ? msg.arguments : [];
        if (target === 'registersession' || target === 'register') {
          bindConnectionMetadata(conn, {
            indicatorCode: args[0] != null ? String(args[0]) : conn.indicatorCode,
            customerId: args[1] != null ? String(args[1]) : conn.customerId,
          });
          if (msg.invocationId) {
            sendSignalRJson(conn, { type: 3, invocationId: msg.invocationId, result: { ok: true, connectionId: conn.id } });
          }
        }
      }
    }
  }

  async function authenticateSignalRRequest(authHeader, queryParams) {
    if (typeof resolveBearerCustomer !== 'function') return { required: false, auth: null, explicitToken: false };
    const hdr = String(authHeader || '').trim();
    const qsTok = String((queryParams && (queryParams.get('access_token') || queryParams.get('accessToken'))) || '').trim();
    const effectiveAuth = hdr || (qsTok ? `Bearer ${qsTok}` : '');
    if (!effectiveAuth) return { required: true, auth: null, explicitToken: false };
    const fakeReq = { get: h => (String(h || '').toLowerCase() === 'authorization' ? effectiveAuth : '') };
    const auth = await resolveBearerCustomer(fakeReq).catch(() => null);
    return { required: true, auth, explicitToken: true };
  }

  async function authorizeTransportConnection(authHeader, queryParams, pending, token) {
    const authRes = await authenticateSignalRRequest(authHeader, queryParams);
    if (!authRes.required) return { ok: true, userId: pending ? pending.userId : null };
    if (authRes.explicitToken && (!authRes.auth || !authRes.auth.user)) {
      if (pending) pendingTokens.delete(token);
      return { ok: false, error: 'Unauthorized. Valid customer Bearer access token required.' };
    }
    if (authRes.auth && authRes.auth.user) {
      if (pending && pending.userId != null && pending.userId !== authRes.auth.user.id) {
        return { ok: false, error: 'Unauthorized. Connection token does not match customer.' };
      }
      return { ok: true, userId: authRes.auth.user.id };
    }
    if (pending && pending.userId != null) {
      return { ok: true, userId: pending.userId };
    }
    return { ok: false, error: 'Unauthorized. Valid customer Bearer access token required.' };
  }

  function registerRoutes(app) {
    const negotiateHandler = async (req, res) => {
      try {
        res.set('Cache-Control', 'no-store');
        cleanExpiredPending();
        const qs = parseQuery(req.originalUrl || req.url);
        let userId = null;
        const authRes = await authenticateSignalRRequest(req.get('authorization'), qs);
        if (authRes.required) {
          if (!authRes.auth || !authRes.auth.user) {
            return res.status(401).json({ error: 'Unauthorized. Valid customer Bearer access token required.' });
          }
          userId = authRes.auth.user.id;
        }
        const connectionId = 'sr_' + crypto.randomBytes(10).toString('hex');
        const connectionToken = 'srt_' + crypto.randomBytes(16).toString('hex');
        pendingTokens.set(connectionToken, {
          connectionId,
          userId,
          indicatorCode: String(qs.get('indicator-name') || qs.get('indicator') || '').trim().toLowerCase(),
          customerId: String(qs.get('customer-id') || qs.get('customerId') || '').trim(),
          createdAt: Date.now(),
        });
        res.json({
          negotiateVersion: 1,
          connectionId,
          connectionToken,
          availableTransports: [
            { transport: 'WebSockets', transferFormats: ['Text'] },
            { transport: 'ServerSentEvents', transferFormats: ['Text'] },
          ],
        });
      } catch (e) {
        res.status(500).json({ error: (e && e.message) || 'SignalR negotiate failed' });
      }
    };

    app.post('/hubs/session/negotiate', negotiateHandler);
    app.post('/signalr/negotiate', negotiateHandler);

    // Server-Sent Events fallback for clients connecting without WebSocket upgrade
    const sseHandler = async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const qs = parseQuery(req.originalUrl || req.url);
      const token = String(qs.get('id') || '').trim();
      const pending = token ? pendingTokens.get(token) : null;
      const authCheck = await authorizeTransportConnection(req.get('authorization'), qs, pending, token);
      if (!authCheck.ok) return res.status(401).json({ error: authCheck.error });

      const userId = authCheck.userId;
      const connectionId = (pending && pending.connectionId) || ('sr_' + crypto.randomBytes(10).toString('hex'));
      if (pending) pendingTokens.delete(token);

      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      if (res.flushHeaders) res.flushHeaders();

      const conn = {
        id: connectionId,
        userId,
        indicatorCode: String((pending && pending.indicatorCode) || qs.get('indicator-name') || qs.get('indicator') || '').trim().toLowerCase(),
        customerId: String((pending && pending.customerId) || qs.get('customer-id') || qs.get('customerId') || '').trim(),
        sseRes: res,
        handshakeDone: true,
        createdAt: new Date().toISOString(),
      };
      connections.set(connectionId, conn);
      res.write(`data: ${JSON.stringify({ type: 6, connectionId })}\n\n`);
      req.on('close', () => { connections.delete(connectionId); });
    };

    app.get('/hubs/session', sseHandler);
    app.get('/signalr', sseHandler);
  }

  function attachServer(server) {
    if (!server || attachedServers.has(server)) return;
    attachedServers.add(server);
    server.on('upgrade', async (req, socket, head) => {
      const urlObj = (() => { try { return new URL(req.url, 'http://localhost'); } catch { return null; } })();
      const pathname = urlObj ? urlObj.pathname : '';
      if (pathname !== '/hubs/session' && pathname !== '/signalr') return;

      const wsKey = req.headers['sec-websocket-key'];
      if (!wsKey) {
        socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
        socket.destroy();
        return;
      }

      const qs = urlObj.searchParams;
      const token = String(qs.get('id') || '').trim();
      const pending = token ? pendingTokens.get(token) : null;
      const authCheck = await authorizeTransportConnection(req.headers.authorization, qs, pending, token);
      if (!authCheck.ok) {
        socket.write(`HTTP/1.1 401 Unauthorized\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n${JSON.stringify({ error: authCheck.error })}`);
        socket.destroy();
        return;
      }

      const userId = authCheck.userId;
      const connectionId = (pending && pending.connectionId) || ('sr_' + crypto.randomBytes(10).toString('hex'));
      if (pending) pendingTokens.delete(token);

      const acceptKey = crypto.createHash('sha1').update(wsKey + WS_GUID).digest('base64');
      socket.write([
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${acceptKey}`,
        '', '',
      ].join('\r\n'));

      const conn = {
        id: connectionId,
        userId,
        indicatorCode: String((pending && pending.indicatorCode) || qs.get('indicator-name') || qs.get('indicator') || '').trim().toLowerCase(),
        customerId: String((pending && pending.customerId) || qs.get('customer-id') || qs.get('customerId') || '').trim(),
        socket,
        handshakeDone: false,
        createdAt: new Date().toISOString(),
        sendFrame(text) {
          if (!socket.destroyed) socket.write(encodeWsFrame(text));
        },
      };
      connections.set(connectionId, conn);

      let rxBuf = Buffer.isBuffer(head) && head.length ? Buffer.from(head) : Buffer.alloc(0);
      const processBuf = () => {
        const { messages, remaining } = decodeWsFrames(rxBuf);
        rxBuf = Buffer.from(remaining);
        for (const m of messages) {
          if (m.opcode === 0x8) {
            connections.delete(connectionId);
            socket.end();
            return;
          }
          if (m.opcode === 0x9) {
            if (!socket.destroyed) socket.write(encodeWsPong(m.data));
            continue;
          }
          if (m.opcode === 0x1) {
            handleSignalRPayload(conn, m.data.toString('utf8'));
          }
        }
      };
      if (rxBuf.length) processBuf();
      socket.on('data', chunk => {
        rxBuf = Buffer.concat([rxBuf, chunk]);
        processBuf();
      });
      socket.on('close', () => { connections.delete(connectionId); });
      socket.on('error', () => { connections.delete(connectionId); });
    });
  }

  async function notifySessionKilled({ userId, indicator, killedCustomerId, killedConnectionId = '', newCustomerId = '', reason = 'replaced_by_new_session' }) {
    const normInd = String(indicator || '').trim().toLowerCase();
    const payload = {
      event: 'SessionKilled',
      userId,
      indicator: String(indicator || ''),
      indicatorCode: normInd,
      killedCustomerId: String(killedCustomerId || ''),
      killedConnectionId: String(killedConnectionId || ''),
      replacedByCustomerId: String(newCustomerId || ''),
      reason,
      timestamp: new Date().toISOString(),
    };
    const msg = { type: 1, target: 'SessionKilled', arguments: [payload] };
    let deliveredCount = 0;

    for (const conn of connections.values()) {
      const sameUser = userId != null && conn.userId != null && conn.userId === userId;
      const connMatches = sameUser && (
        (killedConnectionId && conn.id === killedConnectionId) ||
        (conn.customerId && conn.customerId === payload.killedCustomerId &&
          (!conn.indicatorCode || conn.indicatorCode === normInd))
      );
      if (connMatches) {
        if (sendSignalRJson(conn, msg)) deliveredCount++;
      }
    }

    const webhookUrl = String(process.env.SIGNALR_WEBHOOK_URL || '').trim();
    let webhookSent = false;
    if (/^https?:\/\//i.test(webhookUrl)) {
      try {
        const res = await fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(4000),
        });
        webhookSent = res.ok;
      } catch {
        webhookSent = false;
      }
    }

    const entry = Object.assign({ deliveredCount, webhookSent }, payload);
    recentNotifications.push(entry);
    if (recentNotifications.length > 200) recentNotifications.shift();
    return entry;
  }

  return {
    registerRoutes,
    attachServer,
    clients: {
      count: () => connections.size,
      list: () => Array.from(connections.values()).map(c => ({
        id: c.id,
        userId: c.userId,
        indicatorCode: c.indicatorCode,
        customerId: c.customerId,
      })),
    },
    notifySessionKilled,
    recentNotifications,
  };
}

module.exports = { createSignalRHub };
