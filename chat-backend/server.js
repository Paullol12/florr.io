#!/usr/bin/env node

const http = require('http');
const { randomUUID } = require('crypto');
const { URL } = require('url');

const PORT = Number(process.env.PORT || 8080);
const MAX_MESSAGES_PER_ROOM = Number(process.env.MAX_MESSAGES_PER_ROOM || 200);

const state = {
  rooms: new Map(),
  clients: new Map(),
};

function getOrCreateRoom(roomId) {
  if (!state.rooms.has(roomId)) {
    state.rooms.set(roomId, {
      id: roomId,
      createdAt: new Date().toISOString(),
      messages: [],
      members: new Set(),
    });
  }
  return state.rooms.get(roomId);
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  });
  res.end(body);
}

function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1e6) {
        reject(new Error('Payload too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function broadcast(roomId, eventType, data) {
  const subscribers = state.clients.get(roomId);
  if (!subscribers || subscribers.size === 0) return;

  const eventChunk = `event: ${eventType}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of subscribers) {
    res.write(eventChunk);
  }
}

function addSseClient(roomId, res) {
  if (!state.clients.has(roomId)) {
    state.clients.set(roomId, new Set());
  }
  state.clients.get(roomId).add(res);

  res.on('close', () => {
    const subscribers = state.clients.get(roomId);
    if (!subscribers) return;
    subscribers.delete(res);
    if (subscribers.size === 0) {
      state.clients.delete(roomId);
    }
  });
}

function roomPublicSnapshot(room) {
  return {
    id: room.id,
    createdAt: room.createdAt,
    onlineMembers: room.members.size,
    messageCount: room.messages.length,
  };
}

const server = http.createServer(async (req, res) => {
  const requestUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = requestUrl.pathname;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    });
    return res.end();
  }

  if (req.method === 'GET' && pathname === '/health') {
    return sendJson(res, 200, {
      ok: true,
      uptimeSeconds: Math.round(process.uptime()),
      rooms: state.rooms.size,
    });
  }

  if (req.method === 'GET' && pathname === '/rooms') {
    const rooms = Array.from(state.rooms.values()).map(roomPublicSnapshot);
    return sendJson(res, 200, { rooms });
  }

  const roomMatch = pathname.match(/^\/rooms\/([a-zA-Z0-9_-]+)(?:\/(messages|events|join|leave))?$/);

  if (roomMatch) {
    const [, roomId, action] = roomMatch;
    const room = getOrCreateRoom(roomId);

    if (!action && req.method === 'GET') {
      return sendJson(res, 200, { room: roomPublicSnapshot(room) });
    }

    if (action === 'join' && req.method === 'POST') {
      const body = await parseJsonBody(req).catch((error) => {
        sendJson(res, 400, { error: error.message });
        return null;
      });
      if (!body) return;

      const username = String(body.username || '').trim();
      if (!username) return sendJson(res, 400, { error: 'username is required' });

      room.members.add(username);
      const systemMessage = {
        id: randomUUID(),
        roomId,
        author: 'system',
        kind: 'member_joined',
        text: `${username} joined`,
        createdAt: new Date().toISOString(),
      };
      room.messages.push(systemMessage);
      if (room.messages.length > MAX_MESSAGES_PER_ROOM) room.messages.shift();

      broadcast(roomId, 'presence', { username, state: 'joined' });
      broadcast(roomId, 'message', systemMessage);

      return sendJson(res, 201, { ok: true, room: roomPublicSnapshot(room) });
    }

    if (action === 'leave' && req.method === 'POST') {
      const body = await parseJsonBody(req).catch((error) => {
        sendJson(res, 400, { error: error.message });
        return null;
      });
      if (!body) return;

      const username = String(body.username || '').trim();
      if (!username) return sendJson(res, 400, { error: 'username is required' });

      room.members.delete(username);
      const systemMessage = {
        id: randomUUID(),
        roomId,
        author: 'system',
        kind: 'member_left',
        text: `${username} left`,
        createdAt: new Date().toISOString(),
      };
      room.messages.push(systemMessage);
      if (room.messages.length > MAX_MESSAGES_PER_ROOM) room.messages.shift();

      broadcast(roomId, 'presence', { username, state: 'left' });
      broadcast(roomId, 'message', systemMessage);

      return sendJson(res, 200, { ok: true, room: roomPublicSnapshot(room) });
    }

    if (action === 'messages' && req.method === 'GET') {
      return sendJson(res, 200, {
        room: roomPublicSnapshot(room),
        messages: room.messages,
      });
    }

    if (action === 'messages' && req.method === 'POST') {
      const body = await parseJsonBody(req).catch((error) => {
        sendJson(res, 400, { error: error.message });
        return null;
      });
      if (!body) return;

      const author = String(body.author || '').trim();
      const text = String(body.text || '').trim();

      if (!author || !text) {
        return sendJson(res, 400, { error: 'author and text are required' });
      }

      const message = {
        id: randomUUID(),
        roomId,
        author,
        text,
        createdAt: new Date().toISOString(),
      };

      room.messages.push(message);
      if (room.messages.length > MAX_MESSAGES_PER_ROOM) room.messages.shift();

      broadcast(roomId, 'message', message);

      return sendJson(res, 201, { message });
    }

    if (action === 'events' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        Connection: 'keep-alive',
        'Cache-Control': 'no-cache',
        'Access-Control-Allow-Origin': '*',
      });

      res.write(': connected\n\n');
      addSseClient(roomId, res);
      return;
    }
  }

  if (req.method === 'POST' && pathname === '/proxy') {
    const body = await parseJsonBody(req).catch((error) => {
      sendJson(res, 400, { error: error.message });
      return null;
    });
    if (!body) return;

    const target = String(body.target || '').trim();
    const method = String(body.method || 'POST').toUpperCase();
    const payload = body.payload ?? null;

    if (!target || !/^https?:\/\//.test(target)) {
      return sendJson(res, 400, { error: 'target must be a valid http(s) URL' });
    }

    try {
      const proxyRes = await fetch(target, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(body.headers || {}),
        },
        body: payload ? JSON.stringify(payload) : undefined,
      });

      const text = await proxyRes.text();
      return sendJson(res, 200, {
        status: proxyRes.status,
        ok: proxyRes.ok,
        body: text,
      });
    } catch (error) {
      return sendJson(res, 502, {
        error: 'proxy request failed',
        detail: error.message,
      });
    }
  }

  return sendJson(res, 404, {
    error: 'Route not found',
    hint: 'Use /health, /rooms, /rooms/:roomId/messages, /rooms/:roomId/events, /proxy',
  });
});

server.listen(PORT, () => {
  console.log(`chat-backend listening on http://localhost:${PORT}`);
});
