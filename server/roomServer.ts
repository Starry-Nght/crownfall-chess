import http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { RoomManager } from './roomEngine.ts';
import type {
  ClientToServerMessage,
  ServerToClientMessage,
} from '../src/net/roomProtocol.ts';

interface SocketBinding {
  roomCode: string;
  playerToken: string;
}

const PORT = Number(process.env.ROOM_SERVER_PORT || process.env.PORT || 8787);
const HOST = process.env.ROOM_SERVER_HOST || '0.0.0.0';

const manager = new RoomManager();
const bindings = new Map<WebSocket, SocketBinding>();
const roomSockets = new Map<string, Set<WebSocket>>();

function send(ws: WebSocket, payload: ServerToClientMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcast(roomCode: string, payload: ServerToClientMessage): void {
  const set = roomSockets.get(roomCode);
  if (!set) return;
  const raw = JSON.stringify(payload);
  for (const ws of set) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(raw);
    }
  }
}

function bindSocket(ws: WebSocket, roomCode: string, playerToken: string): void {
  unbindSocket(ws, false);
  bindings.set(ws, { roomCode, playerToken });
  let set = roomSockets.get(roomCode);
  if (!set) {
    set = new Set<WebSocket>();
    roomSockets.set(roomCode, set);
  }
  set.add(ws);
}

function unbindSocket(ws: WebSocket, markDisconnect: boolean): void {
  const binding = bindings.get(ws);
  if (!binding) return;
  bindings.delete(ws);

  const set = roomSockets.get(binding.roomCode);
  if (set) {
    set.delete(ws);
    if (set.size === 0) roomSockets.delete(binding.roomCode);
  }

  if (markDisconnect) {
    // Only mark disconnected if no other active socket holds this exact playerToken
    const stillActive = Array.from(bindings.values()).some(
      (b) => b.roomCode === binding.roomCode && b.playerToken === binding.playerToken
    );
    if (!stillActive) {
      const updated = manager.markDisconnected(binding.roomCode, binding.playerToken);
      if (updated) {
        broadcast(binding.roomCode, { type: 'room_state', room: updated });
      }
    }
  }
}

const httpServer = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: manager.getActiveRoomCount() }));
    return;
  }
  res.writeHead(404);
  res.end('Not found');
});

const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

wss.on('connection', (ws) => {
  ws.on('message', (raw) => {
    let msg: ClientToServerMessage;
    try {
      msg = JSON.parse(raw.toString()) as ClientToServerMessage;
    } catch {
      send(ws, {
        type: 'room_error',
        code: 'INVALID_ACTION',
        message: 'Malformed JSON message.',
      });
      return;
    }

    if (msg.type === 'ping') {
      send(ws, { type: 'pong', serverNow: Date.now(), clientNow: msg.clientNow });
      return;
    }

    if (msg.type === 'create_room') {
      const created = manager.createRoom({
        displayName: msg.displayName,
        timeControlId: msg.timeControlId,
        hostColorChoice: msg.hostColorChoice,
        variant: msg.variant,
      });
      bindSocket(ws, created.identity.roomCode, created.identity.playerToken);
      send(ws, { type: 'room_joined', room: created.room, identity: created.identity });
      return;
    }

    if (msg.type === 'join_room') {
      const res = manager.joinRoom({
        roomCode: msg.roomCode,
        displayName: msg.displayName,
      });
      if (!res.ok) {
        send(ws, { type: 'room_error', code: res.code, message: res.message });
        return;
      }
      bindSocket(ws, res.identity.roomCode, res.identity.playerToken);
      send(ws, { type: 'room_joined', room: res.room, identity: res.identity });
      broadcast(res.identity.roomCode, { type: 'room_state', room: res.room });
      return;
    }

    if (msg.type === 'reconnect_room') {
      const res = manager.reconnectRoom({
        roomCode: msg.roomCode,
        playerToken: msg.playerToken,
      });
      if (!res.ok) {
        send(ws, { type: 'room_error', code: res.code, message: res.message });
        return;
      }
      bindSocket(ws, res.identity.roomCode, res.identity.playerToken);
      send(ws, { type: 'room_joined', room: res.room, identity: res.identity });
      broadcast(res.identity.roomCode, { type: 'room_state', room: res.room });
      return;
    }

    const binding = bindings.get(ws);
    if (!binding) {
      send(ws, {
        type: 'room_error',
        code: 'INVALID_ACTION',
        message: 'You are not connected to an active room.',
      });
      return;
    }

    switch (msg.type) {
      case 'set_ready': {
        const res = manager.setReady(binding.roomCode, binding.playerToken, msg.ready);
        if (!res.ok) send(ws, { type: 'room_error', code: res.code, message: res.message });
        else broadcast(binding.roomCode, { type: 'room_state', room: res.room });
        break;
      }
      case 'swap_colors': {
        const res = manager.swapColors(binding.roomCode, binding.playerToken);
        if (!res.ok) send(ws, { type: 'room_error', code: res.code, message: res.message });
        else broadcast(binding.roomCode, { type: 'room_state', room: res.room });
        break;
      }
      case 'set_variant': {
        const res = manager.setVariant(binding.roomCode, binding.playerToken, msg.variant);
        if (!res.ok) send(ws, { type: 'room_error', code: res.code, message: res.message });
        else broadcast(binding.roomCode, { type: 'room_state', room: res.room });
        break;
      }
      case 'start_match': {
        const res = manager.startMatch(binding.roomCode, binding.playerToken);
        if (!res.ok) send(ws, { type: 'room_error', code: res.code, message: res.message });
        else broadcast(binding.roomCode, { type: 'room_state', room: res.room });
        break;
      }
      case 'make_move': {
        const res = manager.applyMove(binding.roomCode, binding.playerToken, {
          from: msg.from,
          to: msg.to,
          promotion: msg.promotion,
          expectedPly: msg.expectedPly,
        });
        if (!res.ok) {
          send(ws, { type: 'room_error', code: res.code, message: res.message });
          const snap = manager.getRoomSnapshot(binding.roomCode);
          if (snap) send(ws, { type: 'room_state', room: snap });
        } else {
          broadcast(binding.roomCode, {
            type: 'move_applied',
            room: res.room,
            move: res.move,
          });
        }
        break;
      }
      case 'cast_skill': {
        const res = manager.castSkill(binding.roomCode, binding.playerToken, {
          skillId: msg.skillId,
          sourceSquare: msg.sourceSquare,
          targetSquare: msg.targetSquare,
          expectedPly: msg.expectedPly,
        });
        if (!res.ok) {
          send(ws, { type: 'room_error', code: res.code, message: res.message });
          const snap = manager.getRoomSnapshot(binding.roomCode);
          if (snap) send(ws, { type: 'room_state', room: snap });
        } else {
          broadcast(binding.roomCode, {
            type: 'skill_cast',
            room: res.room,
            cast: res.cast,
          });
        }
        break;
      }
      case 'offer_draw': {
        const res = manager.offerDraw(binding.roomCode, binding.playerToken);
        if (!res.ok) send(ws, { type: 'room_error', code: res.code, message: res.message });
        else broadcast(binding.roomCode, { type: 'room_state', room: res.room });
        break;
      }
      case 'respond_draw': {
        const res = manager.respondDraw(binding.roomCode, binding.playerToken, msg.accept);
        if (!res.ok) send(ws, { type: 'room_error', code: res.code, message: res.message });
        else broadcast(binding.roomCode, { type: 'room_state', room: res.room });
        break;
      }
      case 'resign': {
        const res = manager.resign(binding.roomCode, binding.playerToken);
        if (!res.ok) send(ws, { type: 'room_error', code: res.code, message: res.message });
        else broadcast(binding.roomCode, { type: 'room_state', room: res.room });
        break;
      }
      case 'request_rematch': {
        const res = manager.requestRematch(binding.roomCode, binding.playerToken);
        if (!res.ok) send(ws, { type: 'room_error', code: res.code, message: res.message });
        else broadcast(binding.roomCode, { type: 'room_state', room: res.room });
        break;
      }
      case 'leave_room': {
        const { roomCode, playerToken } = binding;
        unbindSocket(ws, false);
        const res = manager.leaveRoom(roomCode, playerToken);
        if (res.closed) {
          broadcast(roomCode, {
            type: 'room_closed',
            reason: 'The host closed the room.',
          });
          roomSockets.delete(roomCode);
        } else if (res.room) {
          broadcast(roomCode, { type: 'room_state', room: res.room });
        }
        break;
      }
    }
  });

  ws.on('close', () => {
    unbindSocket(ws, true);
  });
});

// 1s authoritative clock timeout, 30s disconnect-grace forfeit, and room sweep
const sweepInterval = setInterval(() => {
  const { changedRoomCodes, expiredRoomCodes } = manager.tick(Date.now());
  for (const code of changedRoomCodes) {
    const snap = manager.getRoomSnapshot(code);
    if (snap) broadcast(code, { type: 'room_state', room: snap });
  }
  for (const code of expiredRoomCodes) {
    broadcast(code, { type: 'room_closed', reason: 'Room expired due to inactivity.' });
    roomSockets.delete(code);
  }
}, 1000);

httpServer.listen(PORT, HOST, () => {
  console.log(`[crownfall-room-server] listening on ws://${HOST}:${PORT}/ws`);
});

const shutdown = () => {
  clearInterval(sweepInterval);
  wss.close();
  httpServer.close(() => process.exit(0));
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
