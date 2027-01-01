'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  DECK_THEMES,
  MAX_PLAYERS,
  MIN_PLAYERS,
  QUICK_EMOJIS,
  QUICK_TAUNTS,
  RANKS,
  SUITS,
  getDeckTheme,
} from '@/lib/bluffEngine.mjs';
import { cleanBluffCode, startBluffP2PSession } from '@/lib/bluffP2P.mjs';
import { playSfx } from '@/lib/bluffSfx';

function readSavedName() {
  try {
    const ls = localStorage.getItem('paperio_name');
    if (ls && ls.trim()) return ls.trim().slice(0, 14);
  } catch {}
  try {
    const m = document.cookie.match(/(?:^|;\s*)paperio_name=([^;]+)/);
    if (m) return decodeURIComponent(m[1]).trim().slice(0, 14);
  } catch {}
  return '';
}

function savePlayerName(raw) {
  const clean = String(raw || '').replace(/[<>]/g, '').trim().slice(0, 14);
  if (!clean) return '';
  try { localStorage.setItem('paperio_name', clean); } catch {}
  try { document.cookie = `paperio_name=${encodeURIComponent(clean)}; max-age=315360000; path=/; SameSite=Lax`; } catch {}
  return clean;
}

function getSeatPosition(index, total) {
  // Spread opponents evenly across the top/sides arc of the oval table (leaving bottom clear for my hand)
  if (total === 1) return { left: '50%', top: '14%' };
  const t = index / (total - 1);
  // Sweep clockwise across the top: 198° (left) -> 270° (top) -> 342° (right)
  const deg = 198 + t * 144;
  const rad = (deg * Math.PI) / 180;
  const rx = total >= 8 ? 44 : 42;
  const ry = total >= 8 ? 38 : 35;
  const left = 50 + Math.cos(rad) * rx;
  const top = 48 + Math.sin(rad) * ry;
  return { left: `${left.toFixed(1)}%`, top: `${top.toFixed(1)}%` };
}

export default function BluffGame() {
  const transportRef = useRef(null);
  const clockOffsetRef = useRef(0);
  const prevStateRef = useRef({ ver: 0, phase: '', logId: 0, fxId: 0 });

  const [needsName, setNeedsName] = useState(false);
  const [nameInput, setNameInput] = useState('');
  const [name, setName] = useState('');
  const [deckCount, setDeckCount] = useState(2);
  const [deckTheme, setDeckTheme] = useState('crimson');
  const [roomInput, setRoomInput] = useState('');

  const [connecting, setConnecting] = useState(false);
  const [connErr, setConnErr] = useState('');
  const [toast, setToast] = useState('');
  const [netMode, setNetMode] = useState('P2P');
  const [myId, setMyId] = useState(null);
  const [roomCode, setRoomCode] = useState('');
  const [view, setView] = useState(null);
  const [copied, setCopied] = useState('');

  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [chosenRank, setChosenRank] = useState(0);
  const [showTaunts, setShowTaunts] = useState(false);
  const [soundOn, setSoundOn] = useState(true);
  const soundOnRef = useRef(true);
  soundOnRef.current = soundOn;
  const [nowMs, setNowMs] = useState(Date.now());
  const [flippedCount, setFlippedCount] = useState(0);

  // Restore saved name and ?room=CODE invite query param
  useEffect(() => {
    const saved = readSavedName();
    if (saved) {
      setName(saved);
      setNameInput(saved);
      setNeedsName(false);
    } else {
      setNeedsName(true);
    }
    const q = new URLSearchParams(window.location.search).get('room');
    if (q) setRoomInput(cleanBluffCode(q));

    return () => {
      if (transportRef.current) {
        transportRef.current.close();
        transportRef.current = null;
      }
    };
  }, []);

  // Toast auto-clear
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  // Smooth countdown ticker only when a timed phase is active
  useEffect(() => {
    if (!view || (view.phase !== 'reveal' && view.phase !== 'last_chance')) return;
    const id = setInterval(() => setNowMs(Date.now()), 80);
    return () => clearInterval(id);
  }, [view?.phase]);

  // Staggered card flip animation during reveal
  useEffect(() => {
    if (!view || view.phase !== 'reveal' || !view.reveal) {
      setFlippedCount(0);
      return;
    }
    const total = view.reveal.cards.length;
    const stepMs = total <= 4 ? 320 : 180;
    setFlippedCount(0);
    const timers = [];
    for (let i = 1; i <= total; i++) {
      timers.push(setTimeout(() => {
        setFlippedCount(i);
        playSfx('flip', soundOnRef.current);
      }, 220 + i * stepMs));
    }
    timers.push(setTimeout(() => {
      playSfx(view.reveal.wasBluff ? 'caught' : 'truth', soundOnRef.current);
    }, 280 + total * stepMs));
    return () => timers.forEach(clearTimeout);
  }, [view?.phase, view?.reveal?.endsAt]);

  // Clear invalid card selections whenever hand changes
  useEffect(() => {
    if (!view) {
      setSelectedIds(new Set());
      return;
    }
    const valid = new Set(view.myHand.map((c) => c.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set();
      for (const id of prev) {
        if (valid.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [view?.myHand]);

  // Auto-select the rank of the player's first card when leading a new round
  useEffect(() => {
    if (view?.phase === 'playing' && view.turnPlayerId === myId && view.currentRank === null) {
      if (view.myHand.length > 0 && selectedIds.size === 0) {
        setChosenRank(view.myHand[0].r);
      }
    }
  }, [view?.phase, view?.turnPlayerId, view?.currentRank, view?.roundNo, myId]);

  const send = (msg) => {
    transportRef.current?.send(msg);
  };

  const handleServerMsg = (msg) => {
    if (msg.t === 'welcome') {
      setMyId(msg.id);
      setRoomCode(msg.code);
      if (msg.net) setNetMode(msg.net);
      setConnecting(false);
      setConnErr('');
      const url = new URL(window.location.href);
      url.searchParams.set('room', msg.code);
      window.history.replaceState({}, '', url.toString());
      return;
    }
    if (msg.t === 'net') {
      setNetMode(msg.net);
      return;
    }
    if (msg.t === 'toast') {
      setToast(msg.text || '');
      return;
    }
    if (msg.t === 'err') {
      setConnErr(msg.text || 'Connection error.');
      setConnecting(false);
      return;
    }
    if (msg.t === 'state') {
      if (typeof msg.now === 'number') {
        clockOffsetRef.current = msg.now - Date.now();
      }
      const prev = prevStateRef.current;
      const topLogId = msg.log?.[0]?.id || 0;
      const topFxId = msg.fx?.[msg.fx.length - 1]?.id || 0;

      if (prev.ver > 0) {
        if (msg.phase === 'reveal' && prev.phase !== 'reveal') {
          playSfx('bluff', soundOnRef.current);
        } else if (msg.phase === 'finished' && prev.phase !== 'finished') {
          playSfx('win', soundOnRef.current);
        } else if (topLogId !== prev.logId && msg.log?.[0]?.text) {
          const line = msg.log[0].text;
          if (line.includes('played')) playSfx('play', soundOnRef.current);
          else if (line.includes('passed')) playSfx('pass', soundOnRef.current);
        }
        if (topFxId !== prev.fxId) {
          playSfx('fx', soundOnRef.current);
        }
      }
      prevStateRef.current = { ver: msg.ver, phase: msg.phase, logId: topLogId, fxId: topFxId };
      setView(msg);
      if (msg.code) setRoomCode(msg.code);
      if (msg.deckCount) setDeckCount(msg.deckCount);
      if (msg.deckTheme) setDeckTheme(msg.deckTheme);
    }
  };

  const leaveRoom = (clearError = true) => {
    if (transportRef.current) {
      transportRef.current.close();
      transportRef.current = null;
    }
    setView(null);
    setMyId(null);
    setRoomCode('');
    setConnecting(false);
    setSelectedIds(new Set());
    if (clearError) setConnErr('');
    prevStateRef.current = { ver: 0, phase: '', logId: 0, fxId: 0 };
    window.history.replaceState({}, '', '/bluff');
  };

  const connectRoom = async (mode, codeOverride = '') => {
    const cleanName = savePlayerName(nameInput || name);
    if (!cleanName) {
      setNeedsName(true);
      return;
    }
    setName(cleanName);
    setConnErr('');
    setConnecting(true);

    if (transportRef.current) {
      transportRef.current.close();
      transportRef.current = null;
    }

    const codeClean = cleanBluffCode(codeOverride || roomInput);
    if (mode === 'join' && !codeClean) {
      setConnErr('Enter a valid room code.');
      setConnecting(false);
      return;
    }

    // Auto-detect dedicated WS server (/api/rooms -> mode: 'ws'); fallback to Vercel-native WebRTC P2P
    let wsTarget = null;
    const envWs = process.env.NEXT_PUBLIC_WS_URL;
    if (envWs) {
      wsTarget = envWs.replace(/\/ws\/?$/, '/ws/bluff');
    } else {
      try {
        const res = await fetch('/api/rooms', { cache: 'no-store' });
        if (res.ok) {
          const info = await res.json();
          if (info && info.mode === 'ws') {
            const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
            wsTarget = `${proto}//${window.location.host}/ws/bluff`;
          }
        }
      } catch {}
    }

    if (wsTarget) {
      try {
        const ws = new WebSocket(wsTarget);
        let opened = false;
        let intentionallyClosed = false;
        ws.onopen = () => {
          opened = true;
          ws.send(JSON.stringify({
            t: mode,
            code: mode === 'join' ? codeClean : undefined,
            name: cleanName,
            deckCount,
            deckTheme,
          }));
        };
        ws.onmessage = (ev) => {
          try { handleServerMsg(JSON.parse(ev.data)); } catch {}
        };
        ws.onerror = () => {
          if (!opened) {
            setConnErr('Could not connect to Bluff server.');
            setConnecting(false);
          }
        };
        ws.onclose = () => {
          if (intentionallyClosed) return;
          setConnecting(false);
          setView(null);
          setMyId(null);
          setRoomCode('');
          transportRef.current = null;
        };
        transportRef.current = {
          send(msg) {
            if (ws.readyState === 1) ws.send(JSON.stringify(msg));
          },
          close() {
            intentionallyClosed = true;
            try { ws.close(); } catch {}
          },
        };
        return;
      } catch {}
    }

    const session = await startBluffP2PSession({
      mode,
      code: codeClean,
      name: cleanName,
      deckCount,
      deckTheme,
      onMessage: handleServerMsg,
      onError: (err) => {
        setConnErr(err);
        setConnecting(false);
      },
      onClose: () => {
        setConnecting(false);
        setView(null);
        setMyId(null);
        setRoomCode('');
        transportRef.current = null;
      },
    });
    if (session) transportRef.current = session;
  };

  const confirmName = (e) => {
    e.preventDefault();
    const clean = savePlayerName(nameInput);
    if (!clean) return;
    setName(clean);
    setNameInput(clean);
    setNeedsName(false);
  };

  const copyText = async (text, label) => {
    try { await navigator.clipboard.writeText(text); } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch {}
      ta.remove();
    }
    setCopied(label);
    setTimeout(() => setCopied(''), 2000);
  };

  const activeTheme = getDeckTheme(view?.deckTheme || deckTheme);
  const isHost = Boolean(view && myId && view.hostId === myId);
  const me = view?.players.find((p) => p.id === myId) || null;
  const opponents = useMemo(() => {
    if (!view || !myId) return [];
    const idx = view.players.findIndex((p) => p.id === myId);
    if (idx === -1) return view.players;
    const ordered = [];
    for (let i = 1; i < view.players.length; i++) {
      ordered.push(view.players[(idx + i) % view.players.length]);
    }
    return ordered;
  }, [view, myId]);

  const handGroups = useMemo(() => {
    if (!view?.myHand) return [];
    const map = new Map();
    for (const card of view.myHand) {
      if (!map.has(card.r)) map.set(card.r, []);
      map.get(card.r).push(card);
    }
    return Array.from(map.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([rank, cards]) => ({ rank, cards }));
  }, [view?.myHand]);

  const maxSelect = view ? Math.max(1, Math.min(view.myHand.length || 1, view.deckCount * 4)) : 4;
  const isMyTurn = Boolean(view && view.phase === 'playing' && view.turnPlayerId === myId);
  const canCallBluff = Boolean(
    view &&
    (view.phase === 'playing' || view.phase === 'last_chance') &&
    view.lastPlay &&
    view.lastPlay.playerId !== myId
  );

  const toggleCard = (cardId) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(cardId)) {
        next.delete(cardId);
      } else if (next.size < maxSelect) {
        next.add(cardId);
      } else {
        setToast(`Max ${maxSelect} cards per play`);
      }
      return next;
    });
  };

  const toggleRankAll = (cards) => {
    const allSelected = cards.every((c) => selectedIds.has(c.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        cards.forEach((c) => next.delete(c.id));
      } else {
        for (const c of cards) {
          if (next.size >= maxSelect) break;
          next.add(c.id);
        }
      }
      return next;
    });
  };

  const submitPlay = () => {
    if (!isMyTurn || selectedIds.size === 0) return;
    const rankToClaim = view.currentRank === null ? chosenRank : view.currentRank;
    send({ t: 'play', cardIds: Array.from(selectedIds), rank: rankToClaim });
    setSelectedIds(new Set());
  };

  const getPlayerFx = (playerId) => {
    if (!view?.fx) return null;
    for (let i = view.fx.length - 1; i >= 0; i--) {
      if (view.fx[i].playerId === playerId) return view.fx[i];
    }
    return null;
  };

  const serverNow = nowMs + clockOffsetRef.current;
  const lastChanceLeft = view?.lastChance ? Math.max(0, (view.lastChance.endsAt - serverNow) / 1000) : 0;
  const revealLeft = view?.reveal ? Math.max(0, (view.reveal.endsAt - serverNow) / 1000) : 0;
  const alreadyAllowedLast = Boolean(view?.lastChance && myId && view.lastChance.allowedIds.includes(myId));

  // ==================== NAME PROMPT ====================
  if (needsName) {
    return (
      <main className="bluff-shell">
        <div className="bluff-lobby-wrap">
          <form className="bluff-card-panel glass" onSubmit={confirmName}>
            <Link href="/" className="hub-back-link">← All Games</Link>
            <div className="brand">
              <h1>Bluff</h1>
              <span className="bluff-badge">3–12 Friends</span>
            </div>
            <p className="subtitle">Enter your name once — saved permanently on this device!</p>
            <label className="field">
              <span>Player Name</span>
              <input
                className="input"
                autoFocus
                maxLength={14}
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="e.g. Abhiyank"
                required
              />
            </label>
            <button type="submit" className="btn bluff-btn-primary" disabled={!nameInput.trim()}>
              Save Name &amp; Enter
            </button>
          </form>
        </div>
      </main>
    );
  }

  // ==================== CREATE / JOIN LOBBY ====================
  if (!view) {
    const selectedThemeObj = getDeckTheme(deckTheme);
    return (
      <main className="bluff-shell">
        <div className="bluff-lobby-wrap">
          <div className="bluff-card-panel glass">
            <Link href="/" className="hub-back-link">← All Games</Link>
            <div className="brand">
              <h1>Bluff</h1>
              <span className="bluff-badge">Friends Only</span>
            </div>
            <p className="subtitle">3–12 players • 1–4 decks (no Jokers) • Zero bots</p>

            <div className="bluff-user-row">
              <span>Playing as <strong style={{ color: '#fde047' }}>{name}</strong></span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setNameInput(name); setNeedsName(true); }}>
                Edit
              </button>
            </div>

            <div className="field">
              <span>Number of Decks (No Jokers)</span>
              <div className="bluff-deck-grid">
                {[1, 2, 3, 4].map((d) => (
                  <button
                    key={d}
                    type="button"
                    className={`bluff-deck-opt ${deckCount === d ? 'active' : ''}`}
                    onClick={() => setDeckCount(d)}
                  >
                    <strong>{d} {d === 1 ? 'Deck' : 'Decks'}</strong>
                    <span>{d * 52} cards • {d * 4} each</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="field">
              <span>Card Back Theme — <strong style={{ color: '#f8fafc' }}>{selectedThemeObj.name}</strong></span>
              <div className="bluff-theme-row">
                {DECK_THEMES.map((theme) => (
                  <button
                    key={theme.id}
                    type="button"
                    className={`bluff-theme-swatch ${deckTheme === theme.id ? 'active' : ''}`}
                    onClick={() => setDeckTheme(theme.id)}
                    aria-label={theme.name}
                    title={theme.name}
                  >
                    <span
                      className="bluff-mini-back"
                      style={{ background: theme.pattern, borderColor: theme.trim }}
                    />
                    <span className="bluff-theme-name">{theme.name.split(' ')[0]}</span>
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              className="btn bluff-btn-primary"
              disabled={connecting}
              onClick={() => connectRoom('create')}
            >
              {connecting ? 'Creating Room...' : `Create Room (${deckCount} Deck${deckCount > 1 ? 's' : ''})`}
            </button>

            <div className="divider">or join a friend</div>

            <div className="join-row">
              <input
                className="input"
                style={{ textTransform: 'uppercase', letterSpacing: '0.14em' }}
                maxLength={6}
                value={roomInput}
                onChange={(e) => setRoomInput(cleanBluffCode(e.target.value))}
                placeholder="ROOM CODE"
              />
              <button
                type="button"
                className="btn btn-secondary"
                style={{ whiteSpace: 'nowrap' }}
                disabled={connecting || !roomInput.trim()}
                onClick={() => connectRoom('join', roomInput)}
              >
                Join
              </button>
            </div>

            {connErr && <div className="err">{connErr}</div>}
            <div className="hint">Minimum 3 friends required to start • Up to 12 players per room</div>
          </div>
        </div>
      </main>
    );
  }

  // ==================== WAITING ROOM (LOBBY PHASE) ====================
  if (view.phase === 'lobby') {
    const inviteUrl = typeof window !== 'undefined' ? `${window.location.origin}/bluff?room=${roomCode}` : '';
    const needMore = Math.max(0, MIN_PLAYERS - view.players.length);

    return (
      <main className="bluff-shell">
        <div className="bluff-lobby-wrap">
          <div className="bluff-card-panel bluff-waiting-panel glass">
            <div className="bluff-top-row">
              <button type="button" className="hub-back-link" style={{ border: '1px solid rgba(255,255,255,0.14)', cursor: 'pointer' }} onClick={() => leaveRoom()}>
                ← Leave Room
              </button>
              <span className="bluff-net-pill">{netMode}</span>
            </div>

            <div className="bluff-room-hero">
              <span className="bluff-room-label">ROOM CODE</span>
              <div className="bluff-room-code">{roomCode}</div>
              <div className="bluff-copy-row">
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => copyText(roomCode, 'code')}>
                  {copied === 'code' ? 'Code Copied!' : 'Copy Code'}
                </button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => copyText(inviteUrl, 'link')}>
                  {copied === 'link' ? 'Invite Copied!' : 'Copy Invite Link'}
                </button>
              </div>
            </div>

            <div className="bluff-cfg-strip">
              <div className="field">
                <span>Decks ({view.deckCount * 52} cards • {view.deckCount * 4} per rank)</span>
                <div className="bluff-deck-pills">
                  {[1, 2, 3, 4].map((d) => (
                    <button
                      key={d}
                      type="button"
                      disabled={!isHost}
                      className={`bluff-pill-btn ${view.deckCount === d ? 'active' : ''}`}
                      onClick={() => send({ t: 'cfg', deckCount: d })}
                    >
                      {d}×
                    </button>
                  ))}
                </div>
              </div>
              <div className="field">
                <span>Card Color ({activeTheme.name})</span>
                <div className="bluff-theme-dots">
                  {DECK_THEMES.map((theme) => (
                    <button
                      key={theme.id}
                      type="button"
                      disabled={!isHost}
                      className={`bluff-theme-dot ${view.deckTheme === theme.id ? 'active' : ''}`}
                      style={{ background: theme.pattern, borderColor: view.deckTheme === theme.id ? '#fff' : theme.trim }}
                      title={theme.name}
                      aria-label={theme.name}
                      onClick={() => send({ t: 'cfg', deckTheme: theme.id })}
                    />
                  ))}
                </div>
              </div>
            </div>

            <div className="field">
              <span>Players ({view.players.length} / {MAX_PLAYERS}) — No Bots</span>
              <div className="bluff-player-grid">
                {view.players.map((p) => (
                  <div key={p.id} className={`bluff-seat-card ${p.id === myId ? 'me' : ''}`}>
                    <span className="bluff-avatar" style={{ background: p.color }}>
                      {p.name.slice(0, 1).toUpperCase()}
                    </span>
                    <div className="bluff-seat-meta">
                      <strong>{p.name}{p.id === myId ? ' (You)' : ''}</strong>
                      <span>{p.isHost ? 'Host' : `Seat ${p.seat + 1}`}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {toast && <div className="err">{toast}</div>}

            {isHost ? (
              <button
                type="button"
                className="btn bluff-btn-primary"
                disabled={view.players.length < MIN_PLAYERS}
                onClick={() => send({ t: 'start' })}
              >
                {needMore > 0
                  ? `Invite ${needMore} More Friend${needMore > 1 ? 's' : ''} (Min ${MIN_PLAYERS})`
                  : `Start Game (${view.players.length} Players)`}
              </button>
            ) : (
              <div className="bluff-wait-note">
                Waiting for host to start the match ({view.players.length}/{MAX_PLAYERS} joined)...
              </div>
            )}
          </div>
        </div>
      </main>
    );
  }

  // ==================== ACTIVE TABLE (PLAYING / LAST_CHANCE / REVEAL / FINISHED) ====================
  const inviteUrl = typeof window !== 'undefined' ? `${window.location.origin}/bluff?room=${roomCode}` : '';
  const pileStackLayers = Math.min(6, Math.max(0, Math.ceil(view.pileCount / 2)));
  const activeTurnPlayer = view.players.find((p) => p.id === view.turnPlayerId);
  const myFx = me ? getPlayerFx(me.id) : null;

  return (
    <main className="bluff-shell bluff-game-mode">
      {/* Top Bar */}
      <header className="bluff-hud">
        <div className="bluff-hud-left">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => leaveRoom()}>← Leave</button>
          <span className="bluff-hud-chip"><strong>{roomCode}</strong> • {netMode}</span>
          <span className="bluff-hud-chip">Rd {view.roundNo}</span>
          <span className="bluff-hud-chip">{view.deckCount} Deck{view.deckCount > 1 ? 's' : ''}</span>
        </div>
        <div className="bluff-hud-right">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => copyText(inviteUrl, 'link')}>
            {copied === 'link' ? 'Copied!' : 'Invite'}
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSoundOn((v) => !v)}>
            {soundOn ? 'SFX On' : 'Muted'}
          </button>
          {isHost && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => send({ t: 'lobby' })}>
              Lobby
            </button>
          )}
        </div>
      </header>

      {/* Oval Felt Table */}
      <section className="bluff-arena">
        {/* Compact opponent bar for narrow mobile screens */}
        <div className="bluff-opp-strip" aria-label="Players">
          {opponents.map((p) => {
            const isTurn = view.phase === 'playing' && view.turnPlayerId === p.id;
            const fx = getPlayerFx(p.id);
            return (
              <div key={p.id} className={`bluff-opp-pill ${isTurn ? 'turn' : ''} ${p.passed ? 'passed' : ''}`}>
                <span className="bluff-avatar sm" style={{ background: p.color }}>{p.name.slice(0, 1).toUpperCase()}</span>
                <span className="bluff-opp-name">{p.name}</span>
                <span className="bluff-count-pill">{p.handCount}</span>
                {p.passed && <span className="bluff-mini-tag">PASS</span>}
                {fx && (
                  <span key={fx.id} className={`bluff-fx-pop ${fx.kind === 'emoji' ? 'emoji' : 'taunt'}`}>
                    {fx.text}
                  </span>
                )}
              </div>
            );
          })}
        </div>

        <div className="bluff-oval">
          {/* Desktop radial opponent seats (up to 11 opponents around the table) */}
          <div className="bluff-seats-ring">
            {opponents.map((p, idx) => {
              const pos = getSeatPosition(idx, opponents.length);
              const isTurn = view.phase === 'playing' && view.turnPlayerId === p.id;
              const isLast = view.lastPlay?.playerId === p.id;
              const fx = getPlayerFx(p.id);
              return (
                <div
                  key={p.id}
                  className={`bluff-table-seat ${isTurn ? 'turn' : ''} ${p.passed ? 'passed' : ''} ${isLast ? 'last-played' : ''}`}
                  style={pos}
                >
                  {fx && (
                    <div key={fx.id} className={`bluff-fx-pop ${fx.kind === 'emoji' ? 'emoji' : 'taunt'}`}>
                      {fx.text}
                    </div>
                  )}
                  <div className="bluff-avatar" style={{ background: p.color }}>
                    {p.name.slice(0, 1).toUpperCase()}
                  </div>
                  <div className="bluff-seat-info">
                    <div className="bluff-seat-name">{p.name}</div>
                    <div className="bluff-seat-sub">
                      <span className="bluff-mini-card" style={{ background: activeTheme.pattern, borderColor: activeTheme.trim }} />
                      <strong>{p.handCount}</strong>
                      {p.passed && <span className="bluff-mini-tag">PASS</span>}
                      {isTurn && <span className="bluff-mini-tag live">TURN</span>}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Center Pile & Callout */}
          <div className="bluff-center-zone">
            <div className="bluff-rank-banner">
              {view.currentRank !== null ? (
                <>
                  <span className="bluff-rank-lbl">DECLARED RANK</span>
                  <span className="bluff-rank-big">{RANKS[view.currentRank]}</span>
                </>
              ) : (
                <>
                  <span className="bluff-rank-lbl">NEW ROUND</span>
                  <span className="bluff-rank-free">
                    {isMyTurn ? 'Pick any rank!' : `${activeTurnPlayer?.name || 'Next'} picks`}
                  </span>
                </>
              )}
            </div>

            <div className="bluff-pile-wrap">
              <div className="bluff-pile-stack">
                {pileStackLayers === 0 ? (
                  <div className="bluff-pile-empty">Empty Pile</div>
                ) : (
                  Array.from({ length: pileStackLayers }).map((_, i) => (
                    <div
                      key={i}
                      className="bluff-pile-card"
                      style={{
                        background: activeTheme.pattern,
                        borderColor: activeTheme.trim,
                        transform: `translate(${(i - 2) * 2}px, ${-i * 3}px) rotate(${(i % 2 === 0 ? -1 : 1) * (i * 1.5)}deg)`,
                      }}
                    />
                  ))
                )}
              </div>
              <div className="bluff-pile-stats">
                <span>Pile: <strong>{view.pileCount}</strong></span>
                <span>Cleared: <strong>{view.burnedCount}</strong></span>
              </div>
            </div>

            {view.lastPlay && (
              <div className="bluff-last-pill">
                <strong>{view.lastPlay.playerName}</strong> played {view.lastPlay.count}× {RANKS[view.lastPlay.rank]}
              </div>
            )}

            {view.log?.[0] && !view.lastPlay && (
              <div className="bluff-last-pill muted">{view.log[0].text}</div>
            )}
          </div>
        </div>
      </section>

      {/* Action Strip + Reactions */}
      <section className="bluff-controls">
        {toast && <div className="bluff-toast">{toast}</div>}

        {view.phase === 'last_chance' && view.lastChance && (
          <div className="bluff-last-chance-bar">
            <div>
              <strong>{view.lastChance.playerName}</strong> played their LAST card ({view.lastChance.count}× {RANKS[view.lastChance.rank]})!
              <span className="bluff-timer-num"> {lastChanceLeft.toFixed(1)}s</span>
            </div>
            {view.lastChance.playerId !== myId ? (
              <div className="bluff-action-btns">
                <button type="button" className="btn bluff-btn-danger" onClick={() => send({ t: 'bluff' })}>
                  BLUFF!
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={alreadyAllowedLast}
                  onClick={() => send({ t: 'pass' })}
                >
                  {alreadyAllowedLast ? 'Allowed' : 'Allow Win'}
                </button>
              </div>
            ) : (
              <span className="bluff-wait-chip">Holding breath... friends can challenge!</span>
            )}
          </div>
        )}

        {view.phase !== 'last_chance' && (
          <div className="bluff-action-row">
            <div className="bluff-status-line">
              {myFx && (
                <span key={myFx.id} className="bluff-my-fx">{myFx.text}</span>
              )}
              {isMyTurn ? (
                <span className="bluff-turn-badge">Your Turn — Select 1–{maxSelect} cards</span>
              ) : (
                <span className="bluff-turn-wait">
                  {activeTurnPlayer ? `${activeTurnPlayer.name}'s turn` : 'Resolving...'}
                </span>
              )}
              {selectedIds.size > 0 && (
                <button type="button" className="bluff-clear-link" onClick={() => setSelectedIds(new Set())}>
                  Clear ({selectedIds.size})
                </button>
              )}
            </div>

            {isMyTurn && view.currentRank === null && (
              <div className="bluff-rank-picker" role="radiogroup" aria-label="Choose rank to declare">
                {RANKS.map((label, rIdx) => (
                  <button
                    key={label}
                    type="button"
                    className={`bluff-rank-chip ${chosenRank === rIdx ? 'active' : ''}`}
                    onClick={() => setChosenRank(rIdx)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}

            <div className="bluff-action-btns">
              {isMyTurn && (
                <button
                  type="button"
                  className="btn bluff-btn-primary"
                  disabled={selectedIds.size === 0}
                  onClick={submitPlay}
                >
                  Play {selectedIds.size || 0}× {RANKS[view.currentRank === null ? chosenRank : view.currentRank]}
                </button>
              )}
              {isMyTurn && view.currentRank !== null && (
                <button type="button" className="btn btn-secondary" onClick={() => send({ t: 'pass' })}>
                  Pass
                </button>
              )}
              {canCallBluff && (
                <button type="button" className="btn bluff-btn-danger" onClick={() => send({ t: 'bluff' })}>
                  BLUFF!
                </button>
              )}
            </div>
          </div>
        )}

        {/* Quick Emoji & Taunt Row */}
        <div className="bluff-fx-bar">
          <div className="bluff-emoji-row">
            {QUICK_EMOJIS.map((em) => (
              <button
                key={em}
                type="button"
                className="bluff-emoji-btn"
                onClick={() => send({ t: 'fx', kind: 'emoji', text: em })}
              >
                {em}
              </button>
            ))}
            <button
              type="button"
              className={`bluff-taunt-toggle ${showTaunts ? 'active' : ''}`}
              onClick={() => setShowTaunts((v) => !v)}
            >
              Taunts
            </button>
          </div>
          {showTaunts && (
            <div className="bluff-taunt-row">
              {QUICK_TAUNTS.map((txt) => (
                <button
                  key={txt}
                  type="button"
                  className="bluff-taunt-btn"
                  onClick={() => {
                    send({ t: 'fx', kind: 'taunt', text: txt });
                    setShowTaunts(false);
                  }}
                >
                  {txt}
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* My Hand (grouped by rank — handles up to 70+ cards effortlessly!) */}
      <section className="bluff-hand-tray" aria-label="Your cards">
        <div className="bluff-hand-meta">
          <span>Your Hand: <strong>{view.myHand.length}</strong> cards</span>
          {view.currentRank !== null && (
            <span className="bluff-match-hint">Gold border = matches {RANKS[view.currentRank]}</span>
          )}
        </div>
        <div className="bluff-hand-groups">
          {handGroups.length === 0 ? (
            <div className="bluff-empty-hand">No cards left!</div>
          ) : (
            handGroups.map(({ rank, cards }) => {
              const matchesCurrent = view.currentRank !== null && view.currentRank === rank;
              const selCount = cards.filter((c) => selectedIds.has(c.id)).length;
              return (
                <div key={rank} className={`bluff-rank-group ${matchesCurrent ? 'match' : ''}`}>
                  <div className="bluff-group-head">
                    <span className="bluff-group-rank">{RANKS[rank]}</span>
                    <span className="bluff-group-cnt">×{cards.length}</span>
                    {cards.length > 1 && (
                      <button
                        type="button"
                        className="bluff-group-all"
                        onClick={() => toggleRankAll(cards)}
                      >
                        {selCount === cards.length ? 'None' : 'All'}
                      </button>
                    )}
                  </div>
                  <div className="bluff-group-cards">
                    {cards.map((card) => {
                      const suit = SUITS[card.s];
                      const selected = selectedIds.has(card.id);
                      return (
                        <button
                          key={card.id}
                          type="button"
                          className={`bluff-playing-card ${selected ? 'selected' : ''}`}
                          style={{ color: suit.color }}
                          onClick={() => toggleCard(card.id)}
                          aria-pressed={selected}
                          aria-label={`${RANKS[card.r]} of ${suit.name}`}
                        >
                          <span className="bluff-card-rank">{RANKS[card.r]}</span>
                          <span className="bluff-card-suit">{suit.sym}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Recent Log Strip */}
      {view.log?.length > 0 && (
        <aside className="bluff-log-strip" aria-label="Activity log">
          {view.log.slice(0, 3).map((item) => (
            <span key={item.id} className="bluff-log-item">{item.text}</span>
          ))}
        </aside>
      )}

      {/* Dramatic Reveal Overlay */}
      {view.phase === 'reveal' && view.reveal && (
        <div className="bluff-overlay">
          <div className="bluff-reveal-card glass">
            <div className="bluff-reveal-kicker">
              <strong>{view.reveal.byName}</strong> called BLUFF on <strong>{view.reveal.targetName}</strong>
            </div>
            <div className="bluff-reveal-sub">
              Claimed: <strong>{view.reveal.cards.length}× {RANKS[view.reveal.claimedRank]}</strong>
            </div>

            <div className="bluff-reveal-grid">
              {view.reveal.cards.map((card, i) => {
                const isFlipped = i < flippedCount;
                const isMatch = card.r === view.reveal.claimedRank;
                const suit = SUITS[card.s];
                return (
                  <div
                    key={card.id}
                    className={`bluff-flip-slot ${isFlipped ? 'flipped' : ''} ${isFlipped ? (isMatch ? 'ok' : 'lie') : ''}`}
                  >
                    <div className="bluff-flip-inner">
                      <div
                        className="bluff-flip-face bluff-flip-back"
                        style={{ background: activeTheme.pattern, borderColor: activeTheme.trim }}
                      />
                      <div className="bluff-flip-face bluff-flip-front" style={{ color: suit.color }}>
                        <span className="bluff-flip-rank">{RANKS[card.r]}</span>
                        <span className="bluff-flip-suit">{suit.sym}</span>
                        {isFlipped && !isMatch && <span className="bluff-lie-stamp">LIE</span>}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {flippedCount >= view.reveal.cards.length ? (
              <div className={`bluff-verdict ${view.reveal.wasBluff ? 'caught' : 'truth'}`}>
                <strong>{view.reveal.wasBluff ? 'CAUGHT! BLUFF!' : 'TRUTH! GOTCHA!'}</strong>
                <span>{view.reveal.loserName} picks up {view.reveal.pickedUp} card{view.reveal.pickedUp === 1 ? '' : 's'}!</span>
              </div>
            ) : (
              <div className="bluff-verdict pending">Flipping cards...</div>
            )}

            <div className="bluff-reveal-timer">Next round in {Math.ceil(revealLeft)}s</div>
          </div>
        </div>
      )}

      {/* Winner Modal */}
      {view.phase === 'finished' && view.winner && (
        <div className="bluff-overlay">
          <div className="bluff-reveal-card glass">
            <div className="bluff-badge" style={{ alignSelf: 'center' }}>MATCH OVER</div>
            <h2 className="bluff-win-title" style={{ color: view.winner.color }}>
              {view.winner.name} Wins!
            </h2>
            <p className="subtitle">0 cards left — undisputed Bluff champion!</p>

            <div className="bluff-standings">
              {view.players
                .slice()
                .sort((a, b) => a.handCount - b.handCount)
                .map((p, idx) => (
                  <div key={p.id} className="bluff-standing-row">
                    <span>
                      <strong>#{idx + 1}</strong> {p.name}
                    </span>
                    <span>
                      {p.handCount} cards • Caught {p.bluffsCaught}
                    </span>
                  </div>
                ))}
            </div>

            <div className="row-2" style={{ marginTop: 8 }}>
              {isHost ? (
                <button type="button" className="btn bluff-btn-primary" onClick={() => send({ t: 'lobby' })}>
                  Play Again
                </button>
              ) : (
                <span className="bluff-wait-note" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  Waiting for host...
                </span>
              )}
              <button type="button" className="btn btn-secondary" onClick={() => leaveRoom()}>
                Leave Room
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
