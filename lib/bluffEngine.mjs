// Authoritative multiplayer Bluff card game engine (3–12 friends, NO bots, NO Jokers, 1–4 decks).

export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
export const SUITS = [
  { key: 'S', sym: '♠', color: '#0f172a', name: 'Spades' },
  { key: 'H', sym: '♥', color: '#dc2626', name: 'Hearts' },
  { key: 'D', sym: '♦', color: '#e11d48', name: 'Diamonds' },
  { key: 'C', sym: '♣', color: '#1e293b', name: 'Clubs' },
];

export const MAX_PLAYERS = 12;
export const MIN_PLAYERS = 3;

export const DECK_THEMES = [
  {
    id: 'crimson',
    name: 'Crimson Red',
    base: '#9f1239',
    accent: '#fb7185',
    trim: '#fde68a',
    pattern: 'repeating-linear-gradient(45deg, rgba(255,255,255,0.14) 0 4px, transparent 4px 10px), repeating-linear-gradient(-45deg, rgba(253,230,138,0.16) 0 4px, transparent 4px 10px), radial-gradient(circle at 50% 50%, #e11d48 0%, #881337 100%)',
  },
  {
    id: 'sapphire',
    name: 'Royal Blue',
    base: '#1e3a8a',
    accent: '#38bdf8',
    trim: '#e0f2fe',
    pattern: 'repeating-linear-gradient(45deg, rgba(125,211,252,0.18) 0 4px, transparent 4px 10px), repeating-linear-gradient(-45deg, rgba(255,255,255,0.12) 0 4px, transparent 4px 10px), radial-gradient(circle at 50% 50%, #2563eb 0%, #172554 100%)',
  },
  {
    id: 'emerald',
    name: 'Emerald Green',
    base: '#065f46',
    accent: '#34d399',
    trim: '#fef08a',
    pattern: 'repeating-linear-gradient(45deg, rgba(254,240,138,0.14) 0 4px, transparent 4px 10px), repeating-linear-gradient(-45deg, rgba(110,231,183,0.16) 0 4px, transparent 4px 10px), radial-gradient(circle at 50% 50%, #059669 0%, #022c22 100%)',
  },
  {
    id: 'obsidian',
    name: 'Midnight Gold',
    base: '#1e293b',
    accent: '#f59e0b',
    trim: '#fde68a',
    pattern: 'repeating-linear-gradient(45deg, rgba(245,158,11,0.2) 0 4px, transparent 4px 10px), repeating-linear-gradient(-45deg, rgba(255,255,255,0.08) 0 4px, transparent 4px 10px), radial-gradient(circle at 50% 50%, #334155 0%, #090d16 100%)',
  },
];

export const SEAT_COLORS = [
  '#38bdf8', '#fb7185', '#34d399', '#fbbf24',
  '#a78bfa', '#fb923c', '#2dd4bf', '#f472b6',
  '#84cc16', '#f87171', '#60a5fa', '#e879f9',
];

export const QUICK_EMOJIS = ['🤨', '😂', '🔥', '🧢', '😱', '😎'];
export const QUICK_TAUNTS = [
  'कसम से सच है!',
  'पक्का ब्लफ!',
  'चेक कर ले!',
  'Nice try!',
  'बड़े खिलाड़ी!',
  'पकड़ा गया!',
];

export function getDeckTheme(id) {
  return DECK_THEMES.find((t) => t.id === id) || DECK_THEMES[0];
}

export function cleanPlayerName(raw) {
  return String(raw || '').replace(/[<>]/g, '').trim().slice(0, 14) || 'Player';
}

export function clampDeckCount(n) {
  const num = Math.round(Number(n));
  if (!Number.isFinite(num)) return 1;
  return Math.max(1, Math.min(4, num));
}

function makeShuffledDeck(deckCount) {
  const cards = [];
  let seq = 0;
  for (let d = 0; d < deckCount; d++) {
    for (let s = 0; s < 4; s++) {
      for (let r = 0; r < 13; r++) {
        cards.push({ id: `c${seq++}`, r, s, d });
      }
    }
  }
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = cards[i];
    cards[i] = cards[j];
    cards[j] = tmp;
  }
  return cards;
}

function sortHand(hand) {
  return hand.slice().sort((a, b) => (a.r - b.r) || (a.s - b.s) || (a.d - b.d));
}

export class BluffRoom {
  constructor(code, opts = {}) {
    this.code = String(code || 'BLUF').toUpperCase();
    this.deckCount = clampDeckCount(opts.deckCount ?? 1);
    this.deckTheme = getDeckTheme(opts.deckTheme).id;
    this.phase = 'lobby'; // 'lobby' | 'playing' | 'last_chance' | 'reveal' | 'finished'
    this.players = []; // { id, name, seat, color, isHost, hand: [], passed: false, bluffsCaught, bluffsCalled, timesCaught }
    this.hostId = null;
    this.pile = [];
    this.burnedCount = 0;
    this.roundNo = 0;
    this.currentRank = null; // 0..12 or null when starting a fresh round
    this.turnPlayerId = null;
    this.lastPlay = null; // { playerId, playerName, cards: [], rank }
    this.lastChance = null; // { playerId, playerName, count, rank, endsAt, allowedIds: [] }
    this.reveal = null; // { byId, byName, targetId, targetName, claimedRank, cards, wasBluff, loserId, loserName, pickedUp, winAfter, endsAt, nextTurnId }
    this.winnerId = null;
    this.log = [];
    this.fx = [];
    this.fxSeq = 1;
    this.ver = 1;
    this.lastActivity = Date.now();
  }

  touch() {
    this.ver++;
    this.lastActivity = Date.now();
  }

  pushLog(text) {
    this.log.unshift({ id: this.fxSeq++, text, ts: Date.now() });
    if (this.log.length > 10) this.log.length = 10;
  }

  addPlayer(id, name, isHost = false) {
    const existing = this.players.find((p) => p.id === id);
    if (existing) {
      existing.name = cleanPlayerName(name);
      this.touch();
      return { ok: true, player: existing };
    }
    if (this.phase !== 'lobby') {
      return { ok: false, error: 'Match already started. Wait for the host to return to lobby.' };
    }
    if (this.players.length >= MAX_PLAYERS) {
      return { ok: false, error: `Room is full (max ${MAX_PLAYERS} players).` };
    }
    const usedSeats = new Set(this.players.map((p) => p.seat));
    let seat = 0;
    while (usedSeats.has(seat) && seat < MAX_PLAYERS) seat++;
    const player = {
      id,
      name: cleanPlayerName(name),
      seat,
      color: SEAT_COLORS[seat % SEAT_COLORS.length],
      isHost: Boolean(isHost || this.players.length === 0),
      hand: [],
      passed: false,
      bluffsCaught: 0,
      bluffsCalled: 0,
      timesCaught: 0,
    };
    if (player.isHost) this.hostId = id;
    this.players.push(player);
    this.pushLog(`${player.name} joined the table`);
    this.touch();
    return { ok: true, player };
  }

  removePlayer(id) {
    const idx = this.players.findIndex((p) => p.id === id);
    if (idx === -1) return false;
    const [removed] = this.players.splice(idx, 1);
    this.pushLog(`${removed.name} left the table`);

    if (this.hostId === id && this.players.length > 0) {
      this.hostId = this.players[0].id;
      this.players[0].isHost = true;
    }

    if (this.phase !== 'lobby' && this.players.length < MIN_PLAYERS) {
      this.resetToLobby('Not enough players — returned to lobby.');
      return true;
    }

    if (this.phase === 'playing' || this.phase === 'last_chance' || this.phase === 'reveal') {
      // Remove departed player's cards from play cleanly
      if (removed.hand.length > 0) {
        this.burnedCount += removed.hand.length;
        removed.hand = [];
      }
      const aliveIds = new Set(this.players.map((p) => p.id));
      if (this.lastChance && !aliveIds.has(this.lastChance.playerId)) {
        this.lastChance = null;
        this.phase = 'playing';
      }
      if (this.reveal) {
        this.resolveReveal(true);
      } else if (this.lastPlay && !aliveIds.has(this.lastPlay.playerId)) {
        this.burnRound(this.players[0].id, 'Round cleared after player left.');
      } else if (this.turnPlayerId === id) {
        this.turnPlayerId = this.findNextActiveFromIndex(idx - 1);
        if (!this.turnPlayerId && this.lastPlay) {
          this.burnRound(this.lastPlay.playerId);
        }
      } else if (this.lastChance) {
        this.checkLastChanceAutoAllow();
      }
    }

    this.touch();
    return true;
  }

  setConfig(byId, { deckCount, deckTheme } = {}) {
    if (byId !== this.hostId) return { ok: false, error: 'Only host can change deck settings.' };
    if (this.phase !== 'lobby') return { ok: false, error: 'Cannot change settings during a match.' };
    if (deckCount !== undefined) this.deckCount = clampDeckCount(deckCount);
    if (deckTheme !== undefined) this.deckTheme = getDeckTheme(deckTheme).id;
    this.touch();
    return { ok: true };
  }

  startGame(byId) {
    if (byId !== this.hostId) return { ok: false, error: 'Only host can start the game.' };
    if (this.players.length < MIN_PLAYERS) {
      return { ok: false, error: `Need at least ${MIN_PLAYERS} friends to start (no bots!).` };
    }
    const deck = makeShuffledDeck(this.deckCount);
    for (const p of this.players) {
      p.hand = [];
      p.passed = false;
      p.bluffsCaught = 0;
      p.bluffsCalled = 0;
      p.timesCaught = 0;
    }
    // Deal evenly round-robin across all players
    let dealIdx = Math.floor(Math.random() * this.players.length);
    for (const card of deck) {
      this.players[dealIdx].hand.push(card);
      dealIdx = (dealIdx + 1) % this.players.length;
    }
    for (const p of this.players) {
      p.hand = sortHand(p.hand);
    }

    this.pile = [];
    this.burnedCount = 0;
    this.roundNo = 1;
    this.currentRank = null;
    this.lastPlay = null;
    this.lastChance = null;
    this.reveal = null;
    this.winnerId = null;
    this.phase = 'playing';
    this.turnPlayerId = this.players[Math.floor(Math.random() * this.players.length)].id;
    const starter = this.players.find((p) => p.id === this.turnPlayerId);
    this.pushLog(`New game • ${this.deckCount} deck${this.deckCount > 1 ? 's' : ''} (${deck.length} cards)`);
    this.pushLog(`${starter.name} leads Round 1`);
    this.touch();
    return { ok: true };
  }

  resetToLobby(note = '') {
    this.phase = 'lobby';
    this.pile = [];
    this.burnedCount = 0;
    this.roundNo = 0;
    this.currentRank = null;
    this.turnPlayerId = null;
    this.lastPlay = null;
    this.lastChance = null;
    this.reveal = null;
    this.winnerId = null;
    for (const p of this.players) {
      p.hand = [];
      p.passed = false;
    }
    if (note) this.pushLog(note);
    this.touch();
  }

  returnToLobby(byId) {
    if (byId !== this.hostId) return { ok: false, error: 'Only host can reset to lobby.' };
    this.resetToLobby('Host returned everyone to the lobby.');
    return { ok: true };
  }

  findNextActiveFromIndex(startIdx) {
    const n = this.players.length;
    if (n === 0) return null;
    for (let step = 1; step <= n; step++) {
      const p = this.players[((startIdx + step) % n + n) % n];
      if (!p.passed && p.hand.length > 0) return p.id;
    }
    return null;
  }

  burnRound(leadId, customMsg) {
    const lead = this.players.find((p) => p.id === leadId) || this.players[0];
    this.burnedCount += this.pile.length;
    this.pile = [];
    this.lastPlay = null;
    this.currentRank = null;
    for (const p of this.players) p.passed = false;
    this.roundNo++;
    this.turnPlayerId = lead ? lead.id : null;
    this.pushLog(customMsg || `All passed — pile cleared! ${lead ? lead.name : 'Next'} starts Round ${this.roundNo}`);
    this.touch();
  }

  playCards(playerId, cardIds, declaredRank) {
    if (this.phase !== 'playing') return { ok: false, error: 'Wait for current action to finish.' };
    if (this.turnPlayerId !== playerId) return { ok: false, error: 'Not your turn.' };
    const player = this.players.find((p) => p.id === playerId);
    if (!player) return { ok: false, error: 'Player not found.' };
    if (player.passed) return { ok: false, error: 'You already passed this round.' };

    const uniqueIds = Array.from(new Set(Array.isArray(cardIds) ? cardIds : []));
    const maxPlay = Math.min(player.hand.length, this.deckCount * 4);
    if (uniqueIds.length < 1) return { ok: false, error: 'Select at least 1 card to play.' };
    if (uniqueIds.length > maxPlay) return { ok: false, error: `You can play up to ${maxPlay} cards at once.` };

    const idSet = new Set(uniqueIds);
    const selected = player.hand.filter((c) => idSet.has(c.id));
    if (selected.length !== uniqueIds.length) return { ok: false, error: 'Invalid card selection.' };

    let claimRank = this.currentRank;
    if (claimRank === null) {
      const r = Number(declaredRank);
      if (!Number.isInteger(r) || r < 0 || r > 12) {
        return { ok: false, error: 'Choose a valid rank (A–K) for this round.' };
      }
      claimRank = r;
      this.currentRank = r;
    }

    player.hand = player.hand.filter((c) => !idSet.has(c.id));
    for (const c of selected) this.pile.push(c);
    this.lastPlay = {
      playerId: player.id,
      playerName: player.name,
      cards: selected,
      rank: claimRank,
    };

    const rankLabel = RANKS[claimRank];
    this.pushLog(`${player.name} played ${selected.length}× ${rankLabel}`);

    // If player emptied their hand, open a 5-second challenge window before crowning them!
    if (player.hand.length === 0) {
      this.phase = 'last_chance';
      this.lastChance = {
        playerId: player.id,
        playerName: player.name,
        count: selected.length,
        rank: claimRank,
        endsAt: Date.now() + 6000,
        allowedIds: [],
      };
      this.turnPlayerId = null;
      this.pushLog(`${player.name} played their LAST card! Challenge now!`);
      this.touch();
      return { ok: true };
    }

    const curIdx = this.players.findIndex((p) => p.id === player.id);
    const nextId = this.findNextActiveFromIndex(curIdx);
    if (!nextId || (nextId === player.id && this.players.every((p) => p.id === player.id || p.passed || p.hand.length === 0))) {
      this.burnRound(player.id);
      return { ok: true };
    }
    this.turnPlayerId = nextId;
    this.touch();
    return { ok: true };
  }

  passTurn(playerId) {
    if (this.phase === 'last_chance') {
      return this.allowLastCard(playerId);
    }
    if (this.phase !== 'playing') return { ok: false, error: 'Wait for current action to finish.' };
    if (this.turnPlayerId !== playerId) return { ok: false, error: 'Not your turn.' };
    if (this.currentRank === null || !this.lastPlay) {
      return { ok: false, error: 'You lead this round — play at least 1 card.' };
    }
    const player = this.players.find((p) => p.id === playerId);
    if (!player) return { ok: false, error: 'Player not found.' };

    player.passed = true;
    this.pushLog(`${player.name} passed`);

    const remainingActive = this.players.filter((p) => !p.passed && p.hand.length > 0);
    if (remainingActive.length <= 1 && remainingActive.every((p) => p.id === this.lastPlay.playerId)) {
      this.burnRound(this.lastPlay.playerId);
      return { ok: true };
    }

    const curIdx = this.players.findIndex((p) => p.id === player.id);
    const nextId = this.findNextActiveFromIndex(curIdx);
    if (!nextId || nextId === this.lastPlay.playerId) {
      this.burnRound(this.lastPlay.playerId);
      return { ok: true };
    }
    this.turnPlayerId = nextId;
    this.touch();
    return { ok: true };
  }

  allowLastCard(playerId) {
    if (this.phase !== 'last_chance' || !this.lastChance) return { ok: false, error: 'No final card pending.' };
    if (playerId === this.lastChance.playerId) return { ok: false, error: 'Waiting for friends to challenge or allow.' };
    if (!this.lastChance.allowedIds.includes(playerId)) {
      this.lastChance.allowedIds.push(playerId);
    }
    this.checkLastChanceAutoAllow();
    this.touch();
    return { ok: true };
  }

  checkLastChanceAutoAllow() {
    if (this.phase !== 'last_chance' || !this.lastChance) return;
    const others = this.players.filter((p) => p.id !== this.lastChance.playerId);
    if (others.every((p) => this.lastChance.allowedIds.includes(p.id))) {
      this.crownWinner(this.lastChance.playerId);
    }
  }

  callBluff(challengerId) {
    if ((this.phase !== 'playing' && this.phase !== 'last_chance') || !this.lastPlay) {
      return { ok: false, error: 'Nothing to challenge right now.' };
    }
    if (this.lastPlay.playerId === challengerId) {
      return { ok: false, error: 'You cannot call Bluff on yourself!' };
    }
    const challenger = this.players.find((p) => p.id === challengerId);
    const target = this.players.find((p) => p.id === this.lastPlay.playerId);
    if (!challenger || !target) return { ok: false, error: 'Player not found.' };

    const wasLastChance = this.phase === 'last_chance';
    const claimedRank = this.lastPlay.rank;
    const cards = this.lastPlay.cards.slice();
    const wasBluff = cards.some((c) => c.r !== claimedRank);
    const loser = wasBluff ? target : challenger;
    const pickedUp = this.pile.length;

    challenger.bluffsCalled++;
    if (wasBluff) {
      challenger.bluffsCaught++;
      target.timesCaught++;
    }

    // Move center pile to loser right away (hidden from others; only loser sees new hand on next update)
    loser.hand = sortHand(loser.hand.concat(this.pile));
    this.pile = [];

    const winAfter = wasLastChance && !wasBluff && target.hand.length === 0;
    const nextTurnId = wasBluff ? challenger.id : target.id;
    const durationMs = Math.min(5400, 2500 + cards.length * 360);

    this.reveal = {
      byId: challenger.id,
      byName: challenger.name,
      targetId: target.id,
      targetName: target.name,
      claimedRank,
      cards,
      wasBluff,
      loserId: loser.id,
      loserName: loser.name,
      pickedUp,
      winAfter,
      nextTurnId,
      endsAt: Date.now() + durationMs,
    };
    this.lastChance = null;
    this.lastPlay = null;
    this.currentRank = null;
    this.turnPlayerId = null;
    this.phase = 'reveal';

    if (wasBluff) {
      this.pushLog(`${challenger.name} caught ${target.name} bluffing! (+${pickedUp})`);
    } else {
      this.pushLog(`${target.name} told the TRUTH! ${challenger.name} took +${pickedUp}`);
    }
    this.touch();
    return { ok: true };
  }

  crownWinner(winnerId) {
    const w = this.players.find((p) => p.id === winnerId);
    this.winnerId = w ? w.id : winnerId;
    this.lastChance = null;
    this.reveal = null;
    this.lastPlay = null;
    this.currentRank = null;
    this.turnPlayerId = null;
    this.phase = 'finished';
    if (w) this.pushLog(`${w.name} wins the game!`);
    this.touch();
  }

  resolveReveal(force = false) {
    if (this.phase !== 'reveal' || !this.reveal) return false;
    if (!force && Date.now() < this.reveal.endsAt) return false;

    const rev = this.reveal;
    this.reveal = null;
    for (const p of this.players) p.passed = false;

    if (rev.winAfter) {
      this.crownWinner(rev.targetId);
      return true;
    }

    const nextPlayer = this.players.find((p) => p.id === rev.nextTurnId && p.hand.length > 0)
      || this.players.find((p) => p.hand.length > 0);
    if (!nextPlayer) {
      this.resetToLobby('Round ended — back to lobby.');
      return true;
    }
    this.roundNo++;
    this.turnPlayerId = nextPlayer.id;
    this.phase = 'playing';
    this.pushLog(`${nextPlayer.name} leads Round ${this.roundNo}`);
    this.touch();
    return true;
  }

  tick() {
    if (this.phase === 'last_chance' && this.lastChance && Date.now() >= this.lastChance.endsAt) {
      this.crownWinner(this.lastChance.playerId);
      return true;
    }
    if (this.phase === 'reveal' && this.reveal && Date.now() >= this.reveal.endsAt) {
      return this.resolveReveal(true);
    }
    return false;
  }

  sendFx(playerId, kind, value) {
    const p = this.players.find((pl) => pl.id === playerId);
    if (!p) return { ok: false };
    let text = '';
    if (kind === 'emoji') {
      if (!QUICK_EMOJIS.includes(value)) return { ok: false };
      text = value;
    } else if (kind === 'taunt') {
      if (!QUICK_TAUNTS.includes(value)) return { ok: false };
      text = value;
    } else {
      return { ok: false };
    }
    this.fx.push({ id: this.fxSeq++, playerId: p.id, name: p.name, kind, text, ts: Date.now() });
    if (this.fx.length > 8) this.fx.shift();
    this.touch();
    return { ok: true };
  }

  viewFor(playerId) {
    const now = Date.now();
    const me = this.players.find((p) => p.id === playerId);
    const recentFx = this.fx.filter((item) => now - item.ts < 4200);
    const winner = this.winnerId ? this.players.find((p) => p.id === this.winnerId) : null;

    return {
      t: 'state',
      code: this.code,
      ver: this.ver,
      now,
      phase: this.phase,
      hostId: this.hostId,
      deckCount: this.deckCount,
      deckTheme: this.deckTheme,
      roundNo: this.roundNo,
      currentRank: this.currentRank,
      turnPlayerId: this.turnPlayerId,
      pileCount: this.pile.length,
      burnedCount: this.burnedCount,
      players: this.players.map((p) => ({
        id: p.id,
        name: p.name,
        seat: p.seat,
        color: p.color,
        isHost: p.id === this.hostId,
        handCount: p.hand.length,
        passed: p.passed,
        bluffsCaught: p.bluffsCaught,
        bluffsCalled: p.bluffsCalled,
        timesCaught: p.timesCaught,
      })),
      myHand: me ? me.hand : [],
      lastPlay: this.lastPlay
        ? {
            playerId: this.lastPlay.playerId,
            playerName: this.lastPlay.playerName,
            count: this.lastPlay.cards.length,
            rank: this.lastPlay.rank,
          }
        : null,
      lastChance: this.lastChance
        ? {
            playerId: this.lastChance.playerId,
            playerName: this.lastChance.playerName,
            count: this.lastChance.count,
            rank: this.lastChance.rank,
            endsAt: this.lastChance.endsAt,
            allowedIds: this.lastChance.allowedIds,
          }
        : null,
      reveal: this.reveal
        ? {
            byId: this.reveal.byId,
            byName: this.reveal.byName,
            targetId: this.reveal.targetId,
            targetName: this.reveal.targetName,
            claimedRank: this.reveal.claimedRank,
            cards: this.reveal.cards,
            wasBluff: this.reveal.wasBluff,
            loserId: this.reveal.loserId,
            loserName: this.reveal.loserName,
            pickedUp: this.reveal.pickedUp,
            winAfter: this.reveal.winAfter,
            endsAt: this.reveal.endsAt,
          }
        : null,
      winner: winner ? { id: winner.id, name: winner.name, color: winner.color } : null,
      log: this.log,
      fx: recentFx,
    };
  }
}
