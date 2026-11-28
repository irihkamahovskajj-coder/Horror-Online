const express = require("express");
const http = require("http");
const { WebSocketServer, WebSocket } = require("ws");
const crypto = require("crypto");

const PORT = process.env.PORT || 3000;
const app = express();
app.get("/health", (_req, res) => res.json({ ok: true, game: "Horror Online" }));
app.get("/", (_req, res) => res.send("Horror Online multiplayer server is running."));
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

const rooms = new Map();
const MAX_PLAYERS = 50;
const cleanName = (s) => String(s || "Игрок").replace(/[<>]/g, "").trim().slice(0, 18) || "Игрок";
const cleanRoom = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);

function send(ws, data) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
}
function roomSnapshot(room) {
  return [...room.players.values()].map(p => ({
    id: p.id, name: p.name, x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch
  }));
}
function broadcast(room, data, exceptId = null) {
  const payload = JSON.stringify(data);
  for (const p of room.players.values()) {
    if (p.id !== exceptId && p.ws.readyState === WebSocket.OPEN) p.ws.send(payload);
  }
}
function leaveRoom(ws) {
  const p = ws.player;
  if (!p || !p.room) return;
  const room = rooms.get(p.room);
  if (room) {
    room.players.delete(p.id);
    broadcast(room, { type: "player-left", id: p.id });
    if (room.players.size === 0) rooms.delete(p.room);
  }
  p.room = null;
}
function joinRoom(ws, roomCode, name) {
  let room = rooms.get(roomCode);
  if (!room) {
    room = { code: roomCode, players: new Map(), createdAt: Date.now() };
    rooms.set(roomCode, room);
  }
  if (room.players.size >= MAX_PLAYERS) {
    send(ws, { type: "error", message: "Сервер заполнен (максимум 50 игроков)." });
    return;
  }
  const p = ws.player;
  p.room = roomCode;
  p.name = cleanName(name);
  // Spawn positions are assigned independently; the client controls its own movement.
  const angle = Math.random() * Math.PI * 2;
  p.x = Math.cos(angle) * 2;
  p.y = 1.65;
  p.z = Math.sin(angle) * 2;
  p.yaw = 0;
  p.pitch = 0;
  room.players.set(p.id, p);
  send(ws, { type: "joined", id: p.id, room: roomCode, players: roomSnapshot(room) });
  broadcast(room, { type: "player-joined", player: {
    id: p.id, name: p.name, x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch
  } }, p.id);
}
wss.on("connection", (ws) => {
  ws.player = { id: crypto.randomUUID(), name: "Игрок", room: null, x: 0, y: 1.65, z: 0, yaw: 0, pitch: 0, ws };
  send(ws, { type: "hello", id: ws.player.id, maxPlayers: MAX_PLAYERS });
  ws.on("message", (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    const p = ws.player;
    if (msg.type === "create" || msg.type === "join") {
      leaveRoom(ws);
      const code = msg.type === "create"
        ? crypto.randomBytes(3).toString("hex").toUpperCase()
        : cleanRoom(msg.code);
      if (!code || code.length < 4) {
        send(ws, { type: "error", message: "Введите корректный код комнаты." });
        return;
      }
      joinRoom(ws, code, msg.name);
    } else if (msg.type === "move" && p.room) {
      const room = rooms.get(p.room);
      if (!room) return;
      const v = msg.position || {};
      // Basic validation and bounds prevent malformed or absurd coordinates.
      p.x = Number.isFinite(v.x) ? Math.max(-180, Math.min(180, v.x)) : p.x;
      p.y = 1.65;
      p.z = Number.isFinite(v.z) ? Math.max(-180, Math.min(180, v.z)) : p.z;
      p.yaw = Number.isFinite(v.yaw) ? v.yaw : p.yaw;
      p.pitch = Number.isFinite(v.pitch) ? Math.max(-1.5, Math.min(1.5, v.pitch)) : p.pitch;
    } else if (msg.type === "chat" && p.room) {
      const room = rooms.get(p.room);
      const text = String(msg.text || "").trim().slice(0, 180);
      if (room && text) broadcast(room, { type: "chat", id: p.id, name: p.name, text, at: Date.now() });
    } else if (msg.type === "ping") send(ws, { type: "pong", at: msg.at });
  });
  ws.on("close", () => leaveRoom(ws));
});
setInterval(() => {
  for (const room of rooms.values()) {
    broadcast(room, { type: "state", players: roomSnapshot(room) });
  }
}, 50);

server.listen(PORT, "0.0.0.0", () => console.log(`Horror Online server listening on ${PORT}`));