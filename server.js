const express = require("express");
app.use(express.static(__dirname));
const http = require("http");
const { Server } = require("socket.io");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);

const CLIENT_ORIGIN =
  process.env.CLIENT_ORIGIN || "http://localhost:3000";

const io = new Server(server, {
  cors: {
    origin: CLIENT_ORIGIN,
    methods: ["GET", "POST"]
  }
});

const PORT = process.env.PORT || 3001;

const rooms = new Map();
const matchmakingQueue = [];

function makeCode() {
  return crypto.randomBytes(3).toString("hex").toUpperCase();
}

function cleanName(name) {
  return String(name || "Speler").trim().slice(0, 16) || "Speler";
}

function getRoom(code) {
  return rooms.get(String(code || "").toUpperCase());
}

function publicRoom(room) {
  return {
    code: room.code,
    players: room.players.map(player => ({
      id: player.id,
      name: player.name,
      ready: player.ready,
      score: player.score
    })),
    hostId: room.hostId,
    started: room.started
  };
}

function updateRoom(room) {
  io.to(room.code).emit("room:update", publicRoom(room));
}

function removePlayer(socket) {
  const code = socket.data.roomCode;
  if (!code) return;

  const room = getRoom(code);
  socket.data.roomCode = null;

  if (!room) return;

  room.players = room.players.filter(
    player => player.id !== socket.id
  );

  socket.leave(code);

  if (room.players.length === 0) {
    rooms.delete(code);
    return;
  }

  if (room.hostId === socket.id) {
    room.hostId = room.players[0].id;
  }

  updateRoom(room);
}

function startIfReady(room) {
  if (
    room.started ||
    room.players.length < 2 ||
    !room.players.every(player => player.ready)
  ) {
    return;
  }

  room.started = true;

  io.to(room.code).emit("game:start", {
    code: room.code,
    players: publicRoom(room).players
  });

  updateRoom(room);
}

app.get("/", (req, res) => {
  res.send("KICKOFF multiplayer server is running!");
});

io.on("connection", socket => {
  console.log("Speler verbonden:", socket.id);

  socket.on("room:create", ({ name } = {}) => {
    removePlayer(socket);

    let code = makeCode();

    while (rooms.has(code)) {
      code = makeCode();
    }

    const player = {
      id: socket.id,
      name: cleanName(name),
      ready: false,
      score: 0
    };

    const room = {
      code,
      hostId: socket.id,
      players: [player],
      started: false
    };

    rooms.set(code, room);
    socket.join(code);
    socket.data.roomCode = code;

    socket.emit("room:created", {
      code,
      playerId: socket.id
    });

    updateRoom(room);
  });

  socket.on("room:join", ({ code, name } = {}) => {
    removePlayer(socket);

    const room = getRoom(code);

    if (!room) {
      socket.emit("error:message", "Deze kamer bestaat niet.");
      return;
    }

    if (room.started) {
      socket.emit("error:message", "Deze game is al gestart.");
      return;
    }

    if (room.players.length >= 8) {
      socket.emit("error:message", "Deze kamer zit vol.");
      return;
    }

    room.players.push({
      id: socket.id,
      name: cleanName(name),
      ready: false,
      score: 0
    });

    socket.join(room.code);
    socket.data.roomCode = room.code;

    updateRoom(room);
  });

  socket.on("player:ready", ready => {
    const room = getRoom(socket.data.roomCode);
    if (!room || room.started) return;

    const player = room.players.find(
      player => player.id === socket.id
    );

    if (!player) return;

    player.ready = Boolean(ready);

    updateRoom(room);
    startIfReady(room);
  });

  socket.on("matchmaking:join", ({ name } = {}) => {
    removePlayer(socket);

    matchmakingQueue.push({
      id: socket.id,
      name: cleanName(name)
    });

    socket.emit("matchmaking:waiting");

    while (matchmakingQueue.length >= 2) {
      const first = matchmakingQueue.shift();
      const second = matchmakingQueue.shift();

      const firstSocket = io.sockets.sockets.get(first.id);
      const secondSocket = io.sockets.sockets.get(second.id);

      if (!firstSocket || !secondSocket) continue;

      let code = makeCode();

      while (rooms.has(code)) {
        code = makeCode();
      }

      const room = {
        code,
        hostId: first.id,
        players: [
          {
            id: first.id,
            name: first.name,
            ready: true,
            score: 0
          },
          {
            id: second.id,
            name: second.name,
            ready: true,
            score: 0
          }
        ],
        started: false
      };

      rooms.set(code, room);

      firstSocket.join(code);
      secondSocket.join(code);

      firstSocket.data.roomCode = code;
      secondSocket.data.roomCode = code;

      firstSocket.emit("matchmaking:found", {
        code,
        players: publicRoom(room).players
      });

      secondSocket.emit("matchmaking:found", {
        code,
        players: publicRoom(room).players
      });

      updateRoom(room);
      startIfReady(room);
    }
  });

  socket.on("game:score", ({ points } = {}) => {
    const room = getRoom(socket.data.roomCode);
    if (!room || !room.started) return;

    const player = room.players.find(
      player => player.id === socket.id
    );

    if (!player) return;

    const amount = Number(points);

    if (!Number.isFinite(amount)) return;

    player.score += Math.max(0, Math.min(amount, 1000));

    io.to(room.code).emit("game:score:update", {
      players: publicRoom(room).players
    });
  });

  socket.on("room:leave", () => {
    removePlayer(socket);
  });

  socket.on("disconnect", () => {
    removePlayer(socket);

    const index = matchmakingQueue.findIndex(
      player => player.id === socket.id
    );

    if (index !== -1) {
      matchmakingQueue.splice(index, 1);
    }

    console.log("Speler weg:", socket.id);
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`KICKOFF server draait op poort ${PORT}`);
});
// KICKOFF server update

