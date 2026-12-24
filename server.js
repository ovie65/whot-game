const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

const SHAPES = ['circle', 'triangle', 'square', 'cross', 'star'];

// Random taunts when an opponent tries to bypass a forced pick / whot shape
const TAUNTS = [
  'Oga, pick that card! 😤',
  'Nne damn you, pick that card! 😭',
  'Nothing for you, pick that card! 🙅',
  'No whine me, pick that card lol! 😂',
];

const rooms = {};

function genRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

function buildDeck() {
  const deck = [];
  const suitNumbers = {
    circle:   [1, 2, 3, 4, 5, 7, 8, 10, 11, 12, 13, 14],
    triangle: [1, 2, 3, 4, 5, 7, 8, 10, 11, 12, 13, 14],
    square:   [1, 2, 3, 5, 7, 10, 11, 13, 14],
    cross:    [1, 2, 3, 5, 7, 10, 11, 13, 14],
    star:     [1, 2, 3, 4, 5, 7, 8],
  };
  for (const shape in suitNumbers) {
    for (const number of suitNumbers[shape]) {
      deck.push({ shape, number });
    }
  }
  for (let i = 0; i < 5; i++) deck.push({ shape: 'whot', number: 20 });
  return deck;
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function newGame(roomId) {
  const deck = shuffle(buildDeck());
  const hands = [[], []];
  for (let i = 0; i < 5; i++) {
    hands[0].push(deck.pop());
    hands[1].push(deck.pop());
  }
  let first;
  do { first = deck.pop(); } while (first.shape === 'whot' || [1, 2, 5, 8, 14].includes(first.number));

  rooms[roomId].state = {
    deck,
    discard: [first],
    hands,
    currentTurn: 0,
    pendingShape: null,
    pendingPick: 0,
    pendingPickSource: null,
    winner: null,
    lastCardDeclared: [false, false],
  };
}

function drawCards(state, playerIdx, count) {
  for (let i = 0; i < count; i++) {
    if (state.deck.length === 0) {
      const top = state.discard.pop();
      state.deck = shuffle(state.discard);
      state.discard = [top];
    }
    if (state.deck.length > 0) state.hands[playerIdx].push(state.deck.pop());
  }
}

function canPlay(card, topDiscard, pendingShape) {
  if (card.shape === 'whot') return true;
  const referenceShape = pendingShape || topDiscard.shape;
  if (card.shape === referenceShape) return true;
  if (card.number === topDiscard.number) return true;
  return false;
}

function nextTurn(state) {
  state.currentTurn = (state.currentTurn + 1) % 2;
}

function emitCallout(roomId, text) {
  const room = rooms[roomId];
  if (!room) return;
  room.players.forEach(pid => io.to(pid).emit('callout', text));
}

function emitTaunt(roomId) {
  const room = rooms[roomId];
  if (!room) return;
  const text = TAUNTS[Math.floor(Math.random() * TAUNTS.length)];
  room.players.forEach(pid => io.to(pid).emit('taunt', text));
}

function broadcastState(roomId) {
  const room = rooms[roomId];
  if (!room) return;
  room.players.forEach((pid, idx) => {
    const me = idx;
    const opp = 1 - idx;
    io.to(pid).emit('state', {
      myHand: room.state.hands[me],
      oppHandCount: room.state.hands[opp].length,
      topDiscard: room.state.discard[room.state.discard.length - 1],
      deckCount: room.state.deck.length,
      myTurn: room.state.currentTurn === me,
      pendingShape: room.state.pendingShape,
      pendingPick: room.state.pendingPick,
      pendingPickSource: room.state.pendingPickSource,
      winner: room.state.winner,
      myIndex: me,
      lastCardDeclared: room.state.lastCardDeclared[me],
    });
  });
}

io.on('connection', (socket) => {
  socket.currentRoom = null;

  socket.on('create', (cb) => {
    let code;
    do { code = genRoomCode(); } while (rooms[code]);
    rooms[code] = { players: [socket.id], state: null };
    socket.currentRoom = code;
    cb({ ok: true, code });
  });

  socket.on('join', (code, cb) => {
    code = (code || '').toUpperCase();
    const room = rooms[code];
    if (!room) return cb({ ok: false, error: 'Room not found' });
    if (room.players.length >= 2) return cb({ ok: false, error: 'Room full' });
    room.players.push(socket.id);
    socket.currentRoom = code;
    cb({ ok: true, code });
    newGame(code);
    broadcastState(code);
  });

  socket.on('play', ({ cardIndex, chosenShape }) => {
    const room = rooms[socket.currentRoom];
    if (!room || !room.state) return;
    const me = room.players.indexOf(socket.id);
    if (me === -1 || room.state.currentTurn !== me) return;

    const hand = room.state.hands[me];
    const card = hand[cardIndex];
    if (!card) return;
    const top = room.state.discard[room.state.discard.length - 1];

    if (!canPlay(card, top, room.state.pendingShape)) return;

    // STRICT STACKING: must play matching source if a pick is pending
    if (room.state.pendingPick > 0) {
      const mustPlay = room.state.pendingPickSource === 'two' ? 2 : 5;
      if (card.number !== mustPlay) return;
    }

    const defending = room.state.pendingPick > 0;

    if (card.shape === 'whot') {
      if (!chosenShape || !SHAPES.includes(chosenShape)) return;
      room.state.pendingShape = chosenShape;
    } else {
      room.state.pendingShape = null;
    }

    hand.splice(cardIndex, 1);
    room.state.discard.push(card);

    if (hand.length === 0) {
      room.state.winner = me;
      emitCallout(socket.currentRoom, '🏆 LAST CARD!');
      broadcastState(socket.currentRoom);
      return;
    }

    const num = card.number;
    const shape = card.shape;

    if (shape === 'whot') {
      emitCallout(socket.currentRoom, `🃏 WHOT! → ${chosenShape.toUpperCase()}`);
    } else if (defending && num === 2) {
      emitCallout(socket.currentRoom, '🛡 DEFENDED! +2 STACKED');
    } else if (defending && num === 5) {
      emitCallout(socket.currentRoom, '🛡 DEFENDED! +3 STACKED');
    } else if (num === 1) {
      emitCallout(socket.currentRoom, '✋ HOLD ON!');
    } else if (num === 2) {
      emitCallout(socket.currentRoom, '⬇️ PICK TWO!');
    } else if (num === 5) {
      emitCallout(socket.currentRoom, '⬇️ PICK THREE!');
    } else if (num === 8) {
      emitCallout(socket.currentRoom, '⏸ SUSPENSION!');
    } else if (num === 14) {
      emitCallout(socket.currentRoom, '🛒 GENERAL MARKET!');
    }

    if (shape === 'whot') {
      nextTurn(room.state);
    } else if (num === 1) {
      // hold on: same player plays again
    } else if (num === 2) {
      room.state.pendingPick += 2;
      room.state.pendingPickSource = 'two';
      nextTurn(room.state);
    } else if (num === 5) {
      room.state.pendingPick += 3;
      room.state.pendingPickSource = 'five';
      nextTurn(room.state);
    } else if (num === 8) {
      nextTurn(room.state);
      nextTurn(room.state);
    } else if (num === 14) {
      drawCards(room.state, 1 - me, 1);
    } else {
      nextTurn(room.state);
    }

    broadcastState(socket.currentRoom);
  });

  // Opponent tried to tap a card they were NOT allowed to tap (bypass a pick / whot shape)
  socket.on('illegalBypass', () => {
    if (socket.currentRoom) emitTaunt(socket.currentRoom);
  });

  socket.on('declareLastCard', () => {
    const room = rooms[socket.currentRoom];
    if (!room || !room.state) return;
    const me = room.players.indexOf(socket.id);
    if (me === -1) return;
    if (room.state.hands[me].length === 1) {
      room.state.lastCardDeclared[me] = true;
      broadcastState(socket.currentRoom);
    }
  });

  socket.on('draw', () => {
    const room = rooms[socket.currentRoom];
    if (!room || !room.state) return;
    const me = room.players.indexOf(socket.id);
    if (me === -1 || room.state.currentTurn !== me) return;

    const toDraw = room.state.pendingPick > 0 ? room.state.pendingPick : 1;
    if (toDraw > 1) emitCallout(socket.currentRoom, `😖 PICKED ${toDraw} CARDS!`);

    drawCards(room.state, me, toDraw);
    room.state.pendingPick = 0;
    room.state.pendingPickSource = null;
    nextTurn(room.state);
    broadcastState(socket.currentRoom);
  });

  socket.on('chat', (msg) => {
    const room = rooms[socket.currentRoom];
    if (room) {
      room.players.forEach(pid => io.to(pid).emit('chat', { sender: socket.id, msg }));
    }
  });

  socket.on('disconnect', () => {
    const code = socket.currentRoom;
    if (!code || !rooms[code]) return;
    io.to(code).emit('opponentLeft');
    delete rooms[code];
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Whot Neon running on http://localhost:${PORT}`));