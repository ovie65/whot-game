const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

const SHAPES = ['circle', 'triangle', 'square', 'cross', 'star'];
const ACTION_CARDS = [1, 2, 5, 8, 14];

const TAUNTS = [
  'Oga, pick that card! 😤',
  'Nne damn you, pick that card! 😭',
  'Nothing for you, pick that card! 🙅',
  'No whine me, pick that card lol! 😂',
];

// Server-side playlist (index order MUST match client)
const PLAYLIST = [
  { file: 'Chris_Brown_ft._DaVido_-_Blow_My_Mind.mp3', name: 'Blow My Mind - Chris Brown ft. Davido' },
  { file: 'Ckay_ft._Joeboy_Kuami_Eugene_-_Love_Nwantinti_Remix.mp3', name: 'Love Nwantinti Remix - CKay ft. Joeboy' },
  { file: 'CKay-By-Now.mp3', name: 'By Now - CKay' },
  { file: 'Rema-Soundgasm.mp3', name: 'Soundgasm - Rema' }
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

// Tell both players which song to play (keeps them in sync)
function emitMusic(roomId) {
  const room = rooms[roomId];
  if (!room || !room.state) return;
  const idx = room.state.musicOrder[room.state.musicIndex];
  const song = PLAYLIST[idx];
  room.players.forEach(pid => {
    if (pid) io.to(pid).emit('music', { index: room.state.musicIndex, file: song.file, name: song.name });
  });
}

function newGame(roomId) {
  const deck = shuffle(buildDeck());
  const hands = [[], []];
  for (let i = 0; i < 5; i++) {
    hands[0].push(deck.pop());
    hands[1].push(deck.pop());
  }
  let first;
  do { first = deck.pop(); } while (first.shape === 'whot' || ACTION_CARDS.includes(first.number));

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
    musicOrder: shuffle([0, 1, 2, 3]),
    musicIndex: 0,
  };
  rooms[roomId].pendingRestart = null;
  rooms[roomId].pendingRematch = null;

  // Music starts here = only when both players are in the room
  emitMusic(roomId);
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
  room.players.forEach(pid => { if(pid) io.to(pid).emit('callout', text); });
}

function emitTaunt(roomId) {
  const room = rooms[roomId];
  if (!room) return;
  const text = TAUNTS[Math.floor(Math.random() * TAUNTS.length)];
  room.players.forEach(pid => { if(pid) io.to(pid).emit('taunt', text); });
}

function broadcastState(roomId) {
  const room = rooms[roomId];
  if (!room) return;
  room.players.forEach((pid, idx) => {
    if (!pid) return;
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
    rooms[code] = { players: [socket.id, null], state: null, pendingRestart: null, pendingRematch: null };
    socket.currentRoom = code;
    cb({ ok: true, code });
  });

  socket.on('join', (code, cb) => {
    code = (code || '').toUpperCase();
    const room = rooms[code];
    if (!room) return cb({ ok: false, error: 'Room not found' });
    if (room.players[1] !== null) return cb({ ok: false, error: 'Room full' });

    room.players[1] = socket.id;
    socket.currentRoom = code;
    cb({ ok: true, code });

    if (!room.state) newGame(code);
    broadcastState(code);
  });

  socket.on('rejoin', ({ code, index }, cb) => {
    code = (code || '').toUpperCase();
    const room = rooms[code];
    if (!room || room.players[index] !== null) {
      return cb ? cb({ ok: false }) : null;
    }

    room.players[index] = socket.id;
    socket.currentRoom = code;
    clearTimeout(room.cleanupTimer);

    if (cb) cb({ ok: true });

    const opp = 1 - index;
    if (room.players[opp]) io.to(room.players[opp]).emit('opponentRejoined');

    const me = index;
    const oppIdx = 1 - index;
    io.to(socket.id).emit('state', {
      myHand: room.state.hands[me],
      oppHandCount: room.state.hands[oppIdx].length,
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

  // ---- MUSIC SYNC ----
  socket.on('musicEnded', ({ index }) => {
    const room = rooms[socket.currentRoom];
    if (!room || !room.state) return;
    // Only advance if the ended song matches the current one (prevents double-advance)
    if (index === room.state.musicIndex) {
      room.state.musicIndex = (room.state.musicIndex + 1) % room.state.musicOrder.length;
      emitMusic(socket.currentRoom);
    }
  });

  // ---- IN-GAME RESTART (during play) ----
  socket.on('requestRestart', () => {
    const room = rooms[socket.currentRoom];
    if (!room || !room.state) return;
    const me = room.players.indexOf(socket.id);
    if (me === -1) return;

    room.pendingRestart = me;
    const opp = 1 - me;
    if (room.players[opp]) {
      io.to(room.players[opp]).emit('restartRequested', { from: me });
    }
  });

  socket.on('respondRestart', ({ accept }) => {
    const room = rooms[socket.currentRoom];
    if (!room || room.pendingRestart === null) return;

    const requester = room.pendingRestart;
    const responder = room.players.indexOf(socket.id);
    if (responder === -1 || responder === requester) return;

    if (accept) {
      room.pendingRestart = null;
      newGame(socket.currentRoom);
      io.to(socket.currentRoom).emit('restartAccepted');
      broadcastState(socket.currentRoom);
    } else {
      room.pendingRestart = null;
      room.state.winner = responder;
      io.to(room.players[requester]).emit('forfeitDeclared');
      broadcastState(socket.currentRoom);
    }
  });

  // ---- POST-GAME REMATCH ----
  socket.on('requestRematch', () => {
    const room = rooms[socket.currentRoom];
    if (!room || !room.state) return;
    const me = room.players.indexOf(socket.id);
    if (me === -1) return;

    room.pendingRematch = me;
    const opp = 1 - me;
    if (room.players[opp]) {
      io.to(room.players[opp]).emit('rematchRequested', { from: me });
    }
  });

  socket.on('respondRematch', ({ accept }) => {
    const room = rooms[socket.currentRoom];
    if (!room || room.pendingRematch === null) return;

    const requester = room.pendingRematch;
    const responder = room.players.indexOf(socket.id);
    if (responder === -1 || responder === requester) return;

    room.pendingRematch = null;

    if (accept) {
      newGame(socket.currentRoom);
      io.to(socket.currentRoom).emit('rematchAccepted');
      broadcastState(socket.currentRoom);
    } else {
      // Declined -> BOTH players return to lobby
      room.state.winner = null;
      room.state = null;
      room.players.forEach(pid => {
        if (pid) io.to(pid).emit('rematchDeclined');
      });
    }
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

    if (hand.length === 1) {
      if (ACTION_CARDS.includes(card.number) || card.shape === 'whot') {
        return;
      }
    }

    if (!canPlay(card, top, room.state.pendingShape)) return;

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
      emitCallout(socket.currentRoom, '🛡 PICK 2 CANCELLED!');
    } else if (defending && num === 5) {
      emitCallout(socket.currentRoom, '🛡 PICK 3 CANCELLED!');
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
      // hold on
    } else if (num === 2) {
      if (defending) {
        room.state.pendingPick = 0;
        room.state.pendingPickSource = null;
      } else {
        room.state.pendingPick = 2;
        room.state.pendingPickSource = 'two';
      }
      nextTurn(room.state);
    } else if (num === 5) {
      if (defending) {
        room.state.pendingPick = 0;
        room.state.pendingPickSource = null;
      } else {
        room.state.pendingPick = 3;
        room.state.pendingPickSource = 'five';
      }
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
      room.players.forEach(pid => { if(pid) io.to(pid).emit('chat', { sender: socket.id, msg }); });
    }
  });

  socket.on('disconnect', () => {
    const code = socket.currentRoom;
    if (!code || !rooms[code]) return;

    const idx = rooms[code].players.indexOf(socket.id);
    if (idx !== -1) {
      rooms[code].players[idx] = null;
      const opp = 1 - idx;
      if (rooms[code].players[opp]) {
        io.to(rooms[code].players[opp]).emit('opponentLeft');
      }

      rooms[code].cleanupTimer = setTimeout(() => {
        if (rooms[code] && !rooms[code].players[0] && !rooms[code].players[1]) {
          delete rooms[code];
        }
      }, 20 * 60 * 1000);
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Whot Neon running on http://localhost:${PORT}`));