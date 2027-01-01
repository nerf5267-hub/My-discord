const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

app.use(express.static(path.join(__dirname, 'public')));

// Хранилище комнат: roomName -> Set of clients
const rooms = new Map();
// Хранилище пользователей: ws -> { id, username, room }
const users = new Map();

function broadcastRoomUsers(roomName) {
  const room = rooms.get(roomName);
  if (!room) return;
  const userList = Array.from(room).map(ws => ({
    id: users.get(ws).id,
    username: users.get(ws).username
  }));
  const msg = JSON.stringify({ type: 'room-users', users: userList });
  room.forEach(client => {
    if (client.readyState === WebSocket.OPEN) client.send(msg);
  });
}

wss.on('connection', (ws) => {
  const id = Math.random().toString(36).substring(2, 10);
  users.set(ws, { id, username: `User_${id.slice(0, 4)}`, room: null });

  ws.send(JSON.stringify({ type: 'init', id }));

  ws.on('message', (data) => {
    let msg;
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }

    const user = users.get(ws);

    if (msg.type === 'join') {
      // Выйти из старой комнаты
      if (user.room && rooms.has(user.room)) {
        rooms.get(user.room).delete(ws);
        broadcastRoomUsers(user.room);
      }

      user.username = msg.username || user.username;
      user.room = msg.room || 'general';

      if (!rooms.has(user.room)) rooms.set(user.room, new Set());
      rooms.get(user.room).add(ws);

      // Уведомляем остальных в комнате о новом участнике (для WebRTC)
      rooms.get(user.room).forEach(client => {
        if (client !== ws && client.readyState === WebSocket.OPEN) {
          client.send(JSON.stringify({
            type: 'user-joined',
            id: user.id,
            username: user.username
          }));
        }
      });

      broadcastRoomUsers(user.room);
    }

    // Текстовый чат
    if (msg.type === 'chat' && user.room && rooms.has(user.room)) {
      const chatMsg = JSON.stringify({
        type: 'chat',
        username: user.username,
        text: msg.text,
        time: new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
      });
      rooms.get(user.room).forEach(client => {
        if (client.readyState === WebSocket.OPEN) client.send(chatMsg);
      });
    }

    // Сигналинг WebRTC (offer, answer, ice-candidate)
    if (['offer', 'answer', 'ice-candidate'].includes(msg.type) && msg.target) {
      for (const [clientWs, clientUser] of users.entries()) {
        if (clientUser.id === msg.target && clientWs.readyState === WebSocket.OPEN) {
          clientWs.send(JSON.stringify({
            ...msg,
            sender: user.id,
            senderName: user.username
          }));
          break;
        }
      }
    }
  });

  ws.on('close', () => {
    const user = users.get(ws);
    if (user && user.room && rooms.has(user.room)) {
      const room = rooms.get(user.room);
      room.delete(ws);
      room.forEach(client => {
        if (client.readyState === WebSocket.OPEN) {
          client.send(JSON.stringify({ type: 'user-left', id: user.id }));
        }
      });
      broadcastRoomUsers(user.room);
    }
    users.delete(ws);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Сервер запущен: http://localhost:${PORT}`);
});
