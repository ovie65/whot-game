const socket = io();
let myIndex = null;
let pendingPlay = null;
let lastCardTimer = null;
let dealDone = false;
let myRoomCode = null;

const $ = (id) => document.getElementById(id);

// --- MUSIC PLAYER LOGIC ---
const playlist = [
  { file: 'Chris_Brown_ft._DaVido_-_Blow_My_Mind.mp3', name: 'Blow My Mind - Chris Brown ft. Davido' },
  { file: 'Ckay_ft._Joeboy_Kuami_Eugene_-_Love_Nwantinti_Remix.mp3', name: 'Love Nwantinti Remix - CKay ft. Joeboy' },
  { file: 'CKay-By-Now.mp3', name: 'By Now - CKay' },
  { file: 'Rema-Soundgasm.mp3', name: 'Soundgasm - Rema' }
];

let shuffledPlaylist = [];
let currentSongIndex = 0;
const audio = document.getElementById('bgMusic');

function shufflePlaylist() {
  shuffledPlaylist = [...playlist].sort(() => Math.random() - 0.5);
  currentSongIndex = 0;
}

function playNextSong() {
  if (shuffledPlaylist.length === 0) return;
  const song = shuffledPlaylist[currentSongIndex];
  audio.src = `music/${song.file}`;
  document.getElementById('songName').textContent = song.name;
  document.getElementById('nowPlaying').classList.remove('hidden');
  
  audio.play().catch(e => console.log("Music waiting for user interaction", e));
}

audio.addEventListener('ended', () => {
  currentSongIndex = (currentSongIndex + 1) % shuffledPlaylist.length;
  playNextSong();
});

function startMusic() {
  if (shuffledPlaylist.length === 0) shufflePlaylist();
  playNextSong();
}

function stopMusic() {
  audio.pause();
  document.getElementById('nowPlaying').classList.add('hidden');
}
// ---------------------------

// --- SESSION MANAGEMENT ---
const SESSION_KEY = 'whot_neon_session';
const SESSION_DURATION = 20 * 60 * 1000;

function saveSession(code, index) {
  localStorage.setItem(SESSION_KEY, JSON.stringify({ code, index, time: Date.now() }));
}
function getSession() {
  const raw = localStorage.getItem(SESSION_KEY);
  if (!raw) return null;
  const session = JSON.parse(raw);
  if (Date.now() - session.time > SESSION_DURATION) {
    localStorage.removeItem(SESSION_KEY);
    return null;
  }
  return session;
}
function clearSession() {
  localStorage.removeItem(SESSION_KEY);
}

function goToLobby() {
  clearSession();
  myRoomCode = null;
  myIndex = null;
  dealDone = false;
  stopMusic(); 
  $('game').classList.add('hidden');
  $('lobby').classList.remove('hidden');
  $('winOverlay').classList.add('hidden');
  $('rematchPromptOverlay').classList.add('hidden');
  $('restartPromptOverlay').classList.add('hidden');
  $('lastCardOverlay').classList.add('hidden');
  $('roomInfo').textContent = '';
}

window.onload = () => {
  const session = getSession();
  if (session) {
    socket.emit('rejoin', { code: session.code, index: session.index }, (res) => {
      if (res && res.ok) {
        myRoomCode = session.code;
      } else {
        clearSession();
      }
    });
  }
};

// --- CHAT ---
const chatInput = $('chat-input');
const chatSend = $('chat-send');
const chatMessages = $('chat-messages');

function sendMessage() {
  const msg = chatInput.value.trim();
  if (msg) { socket.emit('chat', msg); chatInput.value = ''; }
}
chatSend.onclick = sendMessage;
chatInput.addEventListener('keypress', (e) => { if (e.key === 'Enter') sendMessage(); });

socket.on('chat', (data) => {
  const isMe = data.sender === socket.id;
  const div = document.createElement('div');
  div.className = `message ${isMe ? 'me' : 'opponent'}`;
  div.textContent = data.msg;
  chatMessages.appendChild(div);
  chatMessages.scrollTop = chatMessages.scrollHeight;
});

// --- CALLOUT / TAUNT BANNER ---
let bannerTimeout = null;
function showBanner(text, type) {
  const box = $('callout');
  const span = $('calloutText');
  box.classList.remove('hidden');
  box.classList.toggle('taunt', type === 'taunt');
  span.textContent = text;
  span.style.animation = 'none';
  void span.offsetWidth;
  span.style.animation = '';
  clearTimeout(bannerTimeout);
  bannerTimeout = setTimeout(() => box.classList.add('hidden'), 1800);
}
socket.on('callout', (text) => showBanner(text, 'callout'));
socket.on('taunt', (text) => showBanner(text, 'taunt'));

// --- LOBBY ---
$('createBtn').onclick = () => socket.emit('create', (res) => {
  if (res.ok) {
    myRoomCode = res.code;
    saveSession(res.code, 0);
    $('roomInfo').innerHTML = `Room created! Share code: <b style="color:var(--neon-gold)">${res.code}</b><br/>Waiting for opponent…`;
    startMusic(); // Start music on user interaction
  }
});

$('joinBtn').onclick = () => {
  const code = $('codeInput').value.trim().toUpperCase();
  if (!code) return;
  socket.emit('join', code, (res) => { 
    if (res.ok) {
      myRoomCode = code;
      $('roomInfo').textContent = '';
      startMusic(); // Start music on user interaction
    } else {
      $('roomInfo').textContent = '❌ ' + res.error;
    }
  });
};

// --- LAST CARD ---
$('declareLastCardBtn').onclick = () => {
  socket.emit('declareLastCard');
  $('lastCardOverlay').classList.add('hidden');
  clearTimeout(lastCardTimer);
};
function startLastCardTimer() {
  let seconds = 5;
  $('lastCardTimer').textContent = `You have ${seconds} seconds...`;
  lastCardTimer = setInterval(() => {
    seconds--;
    $('lastCardTimer').textContent = `You have ${seconds} seconds...`;
    if (seconds <= 0) {
      clearInterval(lastCardTimer);
      $('lastCardOverlay').classList.add('hidden');
      socket.emit('draw');
    }
  }, 1000);
}

// --- DEAL ANIMATION ---
function runDeal() {
  const ov = $('dealOverlay');
  ov.classList.remove('hidden');
  setTimeout(() => {
    ov.classList.add('hidden');
    document.querySelectorAll('#myHand .card, #opponentHand .card').forEach((c, i) => {
      c.classList.add('deal-in');
      c.style.animationDelay = (i * 0.08) + 's';
    });
  }, 1300);
}

// --- IN-GAME RESTART ---
$('inGameRestartBtn').onclick = () => {
  socket.emit('requestRestart');
  showBanner('Restart requested...', 'callout');
};

$('acceptRestartBtn').onclick = () => {
  socket.emit('respondRestart', { accept: true });
  $('restartPromptOverlay').classList.add('hidden');
};

$('declineRestartBtn').onclick = () => {
  socket.emit('respondRestart', { accept: false });
  $('restartPromptOverlay').classList.add('hidden');
};

socket.on('restartRequested', () => {
  $('restartPromptOverlay').classList.remove('hidden');
});

socket.on('forfeitDeclared', () => {
  $('winOverlay').classList.remove('hidden');
  $('winMsg').textContent = '🏳️ YOU FORFEITED!';
  $('winMsg').style.color = 'var(--neon-magenta)';
  stopMusic(); // Stop music on forfeit
});

// --- POST-GAME REMATCH ---
$('restartBtn').onclick = () => {
  socket.emit('requestRematch');
  showBanner('Rematch requested...', 'callout');
};

socket.on('rematchRequested', () => {
  $('rematchPromptOverlay').classList.remove('hidden');
});

$('acceptRematchBtn').onclick = () => {
  socket.emit('respondRematch', { accept: true });
  $('rematchPromptOverlay').classList.add('hidden');
};

$('declineRematchBtn').onclick = () => {
  socket.emit('respondRematch', { accept: false });
  $('rematchPromptOverlay').classList.add('hidden');
};

socket.on('rematchAccepted', () => {
  dealDone = false;
  $('winOverlay').classList.add('hidden');
  $('rematchPromptOverlay').classList.add('hidden');
  shufflePlaylist(); // Reshuffle on rematch
  playNextSong();    // Start playing again
});

socket.on('rematchDeclined', () => {
  goToLobby();
});

// --- GAME STATE ---
socket.on('state', (s) => {
  $('lobby').classList.add('hidden');
  $('game').classList.remove('hidden');
  myIndex = s.myIndex;

  if (myRoomCode) saveSession(myRoomCode, s.myIndex);

  $('oppCount').textContent = s.oppHandCount;
  $('deckCount').textContent = s.deckCount;

  const turnInd = $('turnIndicator');
  if (s.myTurn) {
    turnInd.textContent = "🟢 YOUR TURN";
    turnInd.style.color = "var(--neon-green)";
    turnInd.style.borderColor = "var(--neon-green)";
  } else {
    turnInd.textContent = "⏳ OPPONENT'S TURN";
    turnInd.style.color = "var(--neon-magenta)";
    turnInd.style.borderColor = "var(--neon-magenta)";
  }

  const opp = $('opponentHand');
  opp.innerHTML = '';
  for (let i = 0; i < s.oppHandCount; i++) {
    const c = document.createElement('div');
    c.className = 'card back';
    opp.appendChild(c);
  }

  const dp = $('discardPile');
  dp.innerHTML = '';
  if (s.topDiscard) {
    const c = document.createElement('div');
    c.className = `card ${s.topDiscard.shape}`;
    c.innerHTML = cardHTML(s.topDiscard);
    dp.appendChild(c);
  }

  const psi = $('pendingShapeIndicator');
  if (s.pendingShape && s.topDiscard && s.topDiscard.shape === 'whot') {
    psi.className = s.pendingShape;
    psi.innerHTML = `<span class="shape ${s.pendingShape}-glyph">${shapeGlyph(s.pendingShape)}</span>`;
    psi.classList.remove('hidden');
  } else {
    psi.classList.add('hidden');
  }

  const mh = $('myHand');
  mh.innerHTML = '';

  const sortedHand = s.myHand.map((card, idx) => ({ card, idx }));
  sortedHand.sort((a, b) => {
    if (a.card.shape === 'whot' && b.card.shape !== 'whot') return 1;
    if (a.card.shape !== 'whot' && b.card.shape === 'whot') return -1;
    if (a.card.shape !== b.card.shape) return a.card.shape.localeCompare(b.card.shape);
    return a.card.number - b.card.number;
  });

  const hasObligation = s.pendingPick > 0 || (s.pendingShape && s.topDiscard && s.topDiscard.shape === 'whot');
  const handLength = s.myHand.length;

  sortedHand.forEach(({ card, idx }) => {
    const c = document.createElement('div');
    c.className = `card ${card.shape}`;
    c.innerHTML = cardHTML(card);

    const legal = s.myTurn && canPlayClient(card, s.topDiscard, s.pendingShape, s.pendingPick, s.pendingPickSource, handLength);

    if (legal) {
      c.classList.add('playable');
      c.onclick = () => tryPlay(idx, card);
    } else if (s.myTurn) {
      c.onclick = () => {
        if (hasObligation) {
          socket.emit('illegalBypass');
          c.classList.add('shake');
          setTimeout(() => c.classList.remove('shake'), 400);
        }
      };
    }
    mh.appendChild(c);
  });

  $('drawPile').onclick = () => { if (s.myTurn) socket.emit('draw'); };

  if (s.winner !== null) {
    $('winOverlay').classList.remove('hidden');
    $('winMsg').textContent = s.winner === myIndex ? '🏆 YOU WON!' : '😢 YOU LOST';
    $('winMsg').style.color = s.winner === myIndex ? 'var(--neon-gold)' : 'var(--neon-magenta)';
    stopMusic(); // Stop music when game ends
  }

  if (s.myHand.length === 1 && !s.lastCardDeclared && !s.myTurn) {
    $('lastCardOverlay').classList.remove('hidden');
    startLastCardTimer();
  }

  if (!dealDone) { dealDone = true; runDeal(); }
});

socket.on('opponentLeft', () => { });
socket.on('opponentRejoined', () => { showBanner('Opponent Reconnected!', 'callout'); });

// --- HELPERS ---
function cardHTML(card) {
  if (card.shape === 'whot') {
    return `<div class="whot-text">WHOT</div><div class="whot-number">20</div><div class="shape star-glyph">★</div>`;
  }
  return `<div class="num">${card.number}</div><div class="shape ${card.shape}-glyph">${shapeGlyph(card.shape)}</div>`;
}

function shapeGlyph(s) {
  return { circle: '●', triangle: '▲', square: '■', cross: '✖', star: '★', whot: 'W' }[s] || '';
}

function canPlayClient(card, top, pendingShape, pendingPick, pendingPickSource, handLength) {
  if (handLength === 1) {
    if ([1, 2, 5, 8, 14].includes(card.number) || card.shape === 'whot') return false;
  }

  if (!top) return true;
  
  if (pendingPick > 0) {
    const mustPlay = pendingPickSource === 'two' ? 2 : 5;
    return card.number === mustPlay;
  }
  
  if (card.shape === 'whot') return true;
  const ref = pendingShape || top.shape;
  if (card.shape === ref) return true;
  if (card.number === top.number) return true;
  return false;
}

function tryPlay(idx, card) {
  if (card.shape === 'whot') {
    pendingPlay = { cardIndex: idx };
    $('shapePicker').classList.remove('hidden');
  } else {
    socket.emit('play', { cardIndex: idx });
  }
}

document.querySelectorAll('.shape-btn').forEach((btn) => {
  btn.onclick = () => {
    const chosen = btn.dataset.shape;
    $('shapePicker').classList.add('hidden');
    if (pendingPlay) {
      socket.emit('play', { cardIndex: pendingPlay.cardIndex, chosenShape: chosen });
      pendingPlay = null;
    }
  };
});