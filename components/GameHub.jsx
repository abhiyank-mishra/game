'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { GAMES, UPCOMING_SLOTS } from '@/lib/games';

const FILTERS = ['All', 'Multiplayer', 'Card Game', 'Coming Soon'];

function PaperIoPreview() {
  return (
    <svg
      viewBox="0 0 400 220"
      className="hub-thumb-svg"
      role="img"
      aria-label="Paper.io 2 island territory preview"
    >
      <defs>
        <radialGradient id="oceanGrad" cx="50%" cy="46%" r="65%">
          <stop offset="0%" stopColor="#38bdf8" />
          <stop offset="58%" stopColor="#0284c7" />
          <stop offset="100%" stopColor="#07386b" />
        </radialGradient>
        <linearGradient id="islandRim" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#cbd5e1" />
          <stop offset="100%" stopColor="#64748b" />
        </linearGradient>
      </defs>
      <rect width="400" height="220" fill="url(#oceanGrad)" />
      <circle cx="84" cy="48" r="22" fill="rgba(255,255,255,0.08)" />
      <circle cx="328" cy="176" r="30" fill="rgba(255,255,255,0.07)" />
      <circle cx="348" cy="44" r="10" fill="rgba(255,255,255,0.12)" />
      <ellipse cx="200" cy="126" rx="136" ry="70" fill="rgba(2, 16, 38, 0.34)" />
      <ellipse cx="200" cy="118" rx="134" ry="66" fill="url(#islandRim)" />
      <ellipse cx="200" cy="108" rx="134" ry="64" fill="#f1f5f9" />
      <path
        d="M110 92 C112 66, 158 58, 184 72 C202 82, 198 118, 174 134 C146 152, 108 124, 110 92 Z"
        fill="#2b95ff"
        opacity="0.92"
      />
      <path
        d="M214 76 C244 60, 294 70, 300 100 C306 128, 270 148, 240 138 C218 130, 194 88, 214 76 Z"
        fill="#10b981"
        opacity="0.92"
      />
      <path
        d="M168 126 C188 114, 224 126, 234 150 C220 162, 186 164, 164 154 C156 146, 156 134, 168 126 Z"
        fill="#fb7185"
        opacity="0.9"
      />
      <path
        d="M174 96 C204 82, 218 68, 242 84"
        fill="none"
        stroke="#7ec7ff"
        strokeWidth="6"
        strokeLinecap="round"
        strokeDasharray="1 0"
      />
      <rect x="234" y="76" width="16" height="16" rx="4" fill="#68b9ff" stroke="#1152a3" strokeWidth="2.5" />
      <rect x="262" y="108" width="14" height="14" rx="4" fill="#50e3b2" stroke="#086949" strokeWidth="2.2" />
      <rect x="182" y="138" width="14" height="14" rx="4" fill="#ffa6b4" stroke="#be123c" strokeWidth="2.2" />
      <ellipse cx="200" cy="108" rx="134" ry="64" fill="none" stroke="rgba(255,255,255,0.65)" strokeWidth="2" />
    </svg>
  );
}

function BluffPreview() {
  return (
    <svg
      viewBox="0 0 400 220"
      className="hub-thumb-svg"
      role="img"
      aria-label="Bluff card game preview"
    >
      <defs>
        <radialGradient id="feltGrad" cx="50%" cy="46%" r="65%">
          <stop offset="0%" stopColor="#0f766e" />
          <stop offset="60%" stopColor="#064e3b" />
          <stop offset="100%" stopColor="#042220" />
        </radialGradient>
      </defs>
      <rect width="400" height="220" fill="url(#feltGrad)" />
      <ellipse cx="200" cy="112" rx="152" ry="74" fill="none" stroke="rgba(253,230,138,0.22)" strokeWidth="3" />
      <g transform="translate(150 62) rotate(-14)">
        <rect width="62" height="88" rx="8" fill="#1e3a8a" stroke="#e0f2fe" strokeWidth="2.5" />
        <rect x="7" y="7" width="48" height="74" rx="5" fill="none" stroke="rgba(125,211,252,0.6)" strokeWidth="1.5" />
      </g>
      <g transform="translate(182 54) rotate(4)">
        <rect width="62" height="88" rx="8" fill="#9f1239" stroke="#fde68a" strokeWidth="2.5" />
        <rect x="7" y="7" width="48" height="74" rx="5" fill="none" stroke="rgba(253,230,138,0.65)" strokeWidth="1.5" />
      </g>
      <g transform="translate(212 66) rotate(18)">
        <rect width="64" height="90" rx="8" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="2.5" />
        <text x="12" y="28" fill="#dc2626" fontSize="22" fontWeight="800" fontFamily="system-ui, sans-serif">A</text>
        <text x="32" y="60" fill="#dc2626" fontSize="28" textAnchor="middle" fontFamily="system-ui, sans-serif">♥</text>
      </g>
      <rect x="148" y="162" width="104" height="26" rx="13" fill="rgba(12,18,32,0.82)" stroke="#fbbf24" strokeWidth="1.6" />
      <text x="200" y="179" fill="#fde047" fontSize="12" fontWeight="800" textAnchor="middle" letterSpacing="1.5" fontFamily="system-ui, sans-serif">
        BLUFF!
      </text>
    </svg>
  );
}

function SlotPreview({ label }) {
  return (
    <div className="hub-slot-preview" aria-hidden="true">
      <div className="hub-slot-icon">+</div>
      <span className="hub-slot-label">{label}</span>
    </div>
  );
}

export default function GameHub() {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('All');

  const q = query.trim().toLowerCase();

  const visibleGames = useMemo(() => {
    if (filter === 'Coming Soon') return [];
    return GAMES.filter((game) => {
      if (filter !== 'All' && game.category !== filter) return false;
      if (!q) return true;
      return (
        game.title.toLowerCase().includes(q) ||
        game.description.toLowerCase().includes(q) ||
        game.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [filter, q]);

  const visibleSlots = useMemo(() => {
    if (filter !== 'All' && filter !== 'Coming Soon') return [];
    if (!q) return UPCOMING_SLOTS;
    return UPCOMING_SLOTS.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.slotLabel.toLowerCase().includes(q)
    );
  }, [filter, q]);

  const hasResults = visibleGames.length > 0 || visibleSlots.length > 0;

  return (
    <main className="hub-shell">
      <div className="hub-container">
        <header className="hub-topbar">
          <Link href="/" className="hub-brand">
            <span className="hub-brand-mark" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                <rect x="3" y="6" width="18" height="12" rx="6" stroke="currentColor" strokeWidth="2" />
                <path d="M8 10v4M6 12h4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                <circle cx="15.5" cy="11" r="1" fill="currentColor" />
                <circle cx="17.5" cy="13" r="1" fill="currentColor" />
              </svg>
            </span>
            <div>
              <span className="hub-brand-title">Game Hub</span>
              <span className="hub-brand-sub">Browser Arcade</span>
            </div>
          </Link>

          <div className="hub-live-pill">
            <span className="hub-live-dot" aria-hidden="true" />
            <span>{GAMES.length} Live Game{GAMES.length === 1 ? '' : 's'}</span>
          </div>
        </header>

        <section className="hub-hero">
          <div className="hub-hero-copy">
            <p className="hub-eyebrow">Play right in your browser</p>
            <h1>Pick a game &amp; jump in</h1>
            <p className="hub-hero-desc">
              One home for all your multiplayer and mini-games. Start with Paper.io 2 Online, and add more titles right into this grid anytime.
            </p>
          </div>

          <div className="hub-toolbar">
            <div className="hub-filters" role="tablist" aria-label="Filter games">
              {FILTERS.map((item) => (
                <button
                  key={item}
                  type="button"
                  role="tab"
                  aria-selected={filter === item}
                  className={`hub-chip ${filter === item ? 'active' : ''}`}
                  onClick={() => setFilter(item)}
                >
                  {item}
                </button>
              ))}
            </div>

            <label className="hub-search">
              <span className="sr-only">Search games</span>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" />
                <path d="M20 20l-3.5-3.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search games..."
              />
            </label>
          </div>
        </section>

        <section className="hub-grid" aria-label="Games library">
          {visibleGames.map((game) => (
            <Link key={game.id} href={game.href} className="hub-card hub-card-live">
              <div className="hub-card-media">
                {game.id === 'bluff' ? <BluffPreview /> : <PaperIoPreview />}
                <span className="hub-status-badge live">LIVE</span>
                <span className="hub-players-badge">{game.players}</span>
              </div>

              <div className="hub-card-body">
                <div className="hub-card-head">
                  <h2>{game.title}</h2>
                  <span className="hub-cat-pill">{game.category}</span>
                </div>
                <p>{game.description}</p>
                <div className="hub-tags">
                  {game.tags.map((tag) => (
                    <span key={tag} className="hub-tag">{tag}</span>
                  ))}
                </div>
                <div className="hub-card-footer">
                  <span className="hub-play-cta">
                    Play Now
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <path d="M5 12h14M13 6l6 6-6 6" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </span>
                </div>
              </div>
            </Link>
          ))}

          {visibleSlots.map((slot) => (
            <article key={slot.id} className="hub-card hub-card-slot" aria-label={`${slot.title} coming soon`}>
              <div className="hub-card-media">
                <SlotPreview label={slot.slotLabel} />
                <span className="hub-status-badge soon">Coming Soon</span>
              </div>
              <div className="hub-card-body">
                <div className="hub-card-head">
                  <h2>{slot.title}</h2>
                  <span className="hub-cat-pill muted">Open</span>
                </div>
                <p>{slot.description}</p>
              </div>
            </article>
          ))}
        </section>

        {!hasResults && (
          <div className="hub-empty">
            <p>No games matched &ldquo;{query}&rdquo;.</p>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setQuery('');
                setFilter('All');
              }}
            >
              Reset filters
            </button>
          </div>
        )}
      </div>
    </main>
  );
}
