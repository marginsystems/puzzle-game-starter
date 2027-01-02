import { GAME_CONFIG } from './config';
import type { Direction } from './sim';

export type GameMode = 'title' | 'playing' | 'paused' | 'level_clear' | 'victory';

export interface HudSnapshot {
  mode: GameMode;
  levelIndex: number;
  levelCount: number;
  levelName: string;
  levelHint: string;
  moves: number;
  par: number;
  score: number;
  litPrisms: number;
  totalPrisms: number;
  canUndo: boolean;
  muted: boolean;
  lastLevelStars: number;
  lastLevelScore: number;
  totalStars: number;
  maxStars: number;
}

export interface HudCallbacks {
  onStart: () => void;
  onMove: (dir: Direction) => void;
  onUndo: () => void;
  onReset: () => void;
  onPrevLevel: () => void;
  onNextLevel: () => void;
  onToggleMute: () => void;
  onTogglePause: () => void;
  onPlayAgain: () => void;
}

export class GameHud {
  private readonly root: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly cb: HudCallbacks;

  private levelKickerEl!: HTMLElement;
  private levelNameEl!: HTMLElement;
  private movesValEl!: HTMLElement;
  private prismsValEl!: HTMLElement;
  private scoreValEl!: HTMLElement;
  private hintEl!: HTMLElement;

  private undoBtn!: HTMLButtonElement;
  private muteBtn!: HTMLButtonElement;
  private prevLevelBtn!: HTMLButtonElement;
  private nextLevelBtn!: HTMLButtonElement;

  private overlayEl!: HTMLElement;
  private overlayCardEl!: HTMLElement;
  private touchEl!: HTMLElement;

  private lastRenderedMode: GameMode | null = null;
  private lastOverlaySignature = '';
  private swipeStartX = 0;
  private swipeStartY = 0;
  private swipeTracking = false;
  private disposed = false;

  constructor(root: HTMLElement, canvas: HTMLCanvasElement, callbacks: HudCallbacks) {
    this.root = root;
    this.canvas = canvas;
    this.cb = callbacks;
    document.documentElement.style.setProperty('--accent', GAME_CONFIG.accentColor);
    this.buildDom();
    this.bindSwipeGestures();
  }

  private buildDom(): void {
    this.root.innerHTML = `
      <div class="hud-top">
        <div class="hud-panel">
          <button class="hud-btn icon-only" data-act="prev" title="Previous level ([)" aria-label="Previous level">&#9664;</button>
          <div class="hud-level-meta">
            <span class="hud-kicker" data-ref="kicker">Level 1 / 6</span>
            <span class="hud-level-name" data-ref="levelName">First Resonance</span>
          </div>
          <button class="hud-btn icon-only" data-act="next" title="Next level (])" aria-label="Next level">&#9654;</button>
          <div class="hud-divider"></div>
          <div class="hud-stat">
            <span class="hud-stat-label">Moves / Par</span>
            <span class="hud-stat-value" data-ref="moves">0 / 8</span>
          </div>
          <div class="hud-stat">
            <span class="hud-stat-label">Prisms</span>
            <span class="hud-stat-value accent" data-ref="prisms">0 / 2</span>
          </div>
          <div class="hud-stat">
            <span class="hud-stat-label">Score</span>
            <span class="hud-stat-value" data-ref="score">0</span>
          </div>
        </div>

        <div class="hud-actions">
          <button class="hud-btn" data-act="undo" title="Undo (Z)">Undo <kbd>Z</kbd></button>
          <button class="hud-btn" data-act="reset" title="Reset level (R)">Reset <kbd>R</kbd></button>
          <button class="hud-btn" data-act="mute" title="Toggle mute (M)">Audio <kbd>M</kbd></button>
          <button class="hud-btn" data-act="pause" title="Pause (P)">Pause <kbd>P</kbd></button>
        </div>
      </div>

      <div class="hud-bottom">
        <div class="hud-hint" data-ref="hint"></div>
      </div>

      <div class="touch-controls" data-ref="touch">
        <div class="touch-dpad">
          <div></div>
          <button class="touch-key" data-dir="up" aria-label="Move up">&#9650;</button>
          <div></div>
          <button class="touch-key" data-dir="left" aria-label="Move left">&#9664;</button>
          <button class="touch-key" data-dir="down" aria-label="Move down">&#9660;</button>
          <button class="touch-key" data-dir="right" aria-label="Move right">&#9654;</button>
        </div>
        <div class="touch-right">
          <button class="touch-action" data-act="undo">Undo</button>
          <button class="touch-action" data-act="reset">Reset</button>
        </div>
      </div>

      <div class="overlay-backdrop" data-ref="overlay">
        <div class="overlay-card" data-ref="overlayCard"></div>
      </div>
    `;

    this.levelKickerEl = this.root.querySelector('[data-ref="kicker"]')!;
    this.levelNameEl = this.root.querySelector('[data-ref="levelName"]')!;
    this.movesValEl = this.root.querySelector('[data-ref="moves"]')!;
    this.prismsValEl = this.root.querySelector('[data-ref="prisms"]')!;
    this.scoreValEl = this.root.querySelector('[data-ref="score"]')!;
    this.hintEl = this.root.querySelector('[data-ref="hint"]')!;

    this.undoBtn = this.root.querySelector('.hud-actions [data-act="undo"]')!;
    this.muteBtn = this.root.querySelector('.hud-actions [data-act="mute"]')!;
    this.prevLevelBtn = this.root.querySelector('[data-act="prev"]')!;
    this.nextLevelBtn = this.root.querySelector('[data-act="next"]')!;

    this.overlayEl = this.root.querySelector('[data-ref="overlay"]')!;
    this.overlayCardEl = this.root.querySelector('[data-ref="overlayCard"]')!;
    this.touchEl = this.root.querySelector('[data-ref="touch"]')!;

    this.root.addEventListener('click', this.onRootClick);
  }

  private readonly onRootClick = (ev: MouseEvent): void => {
    const target = (ev.target as HTMLElement | null)?.closest<HTMLElement>(
      '[data-act], [data-dir], [data-overlay-act]'
    );
    if (target) {
      const dir = target.dataset.dir as Direction | undefined;
      if (dir) {
        this.cb.onMove(dir);
        return;
      }
      const act = target.dataset.act || target.dataset.overlayAct;
      switch (act) {
        case 'start':
          this.cb.onStart();
          break;
        case 'undo':
          this.cb.onUndo();
          break;
        case 'reset':
          this.cb.onReset();
          break;
        case 'prev':
          this.cb.onPrevLevel();
          break;
        case 'next':
          this.cb.onNextLevel();
          break;
        case 'mute':
          this.cb.onToggleMute();
          break;
        case 'pause':
        case 'resume':
          this.cb.onTogglePause();
          break;
        case 'play-again':
          this.cb.onPlayAgain();
          break;
        default:
          break;
      }
      return;
    }

    // Clicking anywhere on the title screen immediately starts gameplay
    if (this.lastRenderedMode === 'title' && this.overlayEl.contains(ev.target as Node)) {
      this.cb.onStart();
    }
  };

  private readonly onCanvasPointerDown = (e: PointerEvent): void => {
    if (this.lastRenderedMode === 'title') {
      this.cb.onStart();
      return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    this.swipeStartX = e.clientX;
    this.swipeStartY = e.clientY;
    this.swipeTracking = true;
  };

  private readonly onCanvasPointerUp = (e: PointerEvent): void => {
    if (!this.swipeTracking) return;
    this.swipeTracking = false;
    const dx = e.clientX - this.swipeStartX;
    const dy = e.clientY - this.swipeStartY;
    const dist = Math.hypot(dx, dy);
    if (dist < 28) return;
    if (Math.abs(dx) > Math.abs(dy)) {
      this.cb.onMove(dx > 0 ? 'right' : 'left');
    } else {
      this.cb.onMove(dy > 0 ? 'down' : 'up');
    }
  };

  private bindSwipeGestures(): void {
    this.canvas.addEventListener('pointerdown', this.onCanvasPointerDown, { passive: true });
    this.canvas.addEventListener('pointerup', this.onCanvasPointerUp, { passive: true });
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.swipeTracking = false;
    this.root.removeEventListener('click', this.onRootClick);
    this.canvas.removeEventListener('pointerdown', this.onCanvasPointerDown);
    this.canvas.removeEventListener('pointerup', this.onCanvasPointerUp);
  }

  public render(snap: HudSnapshot): void {
    this.levelKickerEl.textContent = `Sanctuary ${snap.levelIndex + 1} / ${snap.levelCount}`;
    this.levelNameEl.textContent = snap.levelName;
    this.movesValEl.textContent = `${snap.moves} / ${snap.par}`;
    this.prismsValEl.textContent = `${snap.litPrisms} / ${snap.totalPrisms}`;
    this.scoreValEl.textContent = String(snap.score);
    this.hintEl.textContent = snap.levelHint;
    this.hintEl.style.opacity = snap.mode === 'playing' ? '1' : '0';

    this.undoBtn.disabled = !snap.canUndo || snap.mode !== 'playing';
    this.prevLevelBtn.disabled = snap.levelIndex <= 0;
    this.nextLevelBtn.disabled = snap.levelIndex >= snap.levelCount - 1;
    this.muteBtn.innerHTML = `${snap.muted ? 'Muted' : 'Audio'} <kbd>M</kbd>`;

    this.touchEl.style.visibility = snap.mode === 'playing' ? 'visible' : 'hidden';

    const overlaySig = `${snap.mode}|${snap.levelIndex}|${snap.moves}|${snap.score}|${snap.lastLevelStars}|${snap.totalStars}`;
    this.lastRenderedMode = snap.mode;

    if (snap.mode === 'playing') {
      this.overlayEl.classList.add('hidden');
      this.lastOverlaySignature = overlaySig;
      return;
    }

    this.overlayEl.classList.remove('hidden');
    if (overlaySig === this.lastOverlaySignature) return;
    this.lastOverlaySignature = overlaySig;

    if (snap.mode === 'title') {
      this.overlayCardEl.innerHTML = `
        <span class="overlay-badge">3D Spatial Puzzle</span>
        <h1 class="overlay-title">${GAME_CONFIG.name}</h1>
        <p class="overlay-subtitle">${GAME_CONFIG.tagline}</p>
        <div class="overlay-actions">
          <button class="btn-primary" data-overlay-act="start">Play Temple</button>
        </div>
        <div class="controls-legend for-touch">Swipe or arrow pad Move &middot; Undo takes back a step</div>
        <div class="controls-legend for-keys">WASD / Arrows Move &middot; Z Undo &middot; R Reset &middot; M Mute</div>
      `;
    } else if (snap.mode === 'paused') {
      this.overlayCardEl.innerHTML = `
        <span class="overlay-badge">Sanctuary Paused</span>
        <h2 class="overlay-title">${snap.levelName}</h2>
        <p class="overlay-subtitle">Level ${snap.levelIndex + 1} of ${snap.levelCount} &middot; Score ${snap.score} pts</p>
        <div class="overlay-actions">
          <button class="btn-primary" data-overlay-act="resume">Resume</button>
          <button class="btn-secondary" data-overlay-act="reset">Reset Level</button>
        </div>
        <div class="controls-legend for-keys">P / Esc Resume &middot; [ / ] Switch Level</div>
      `;
    } else if (snap.mode === 'level_clear') {
      const starsStr =
        '&#9733;'.repeat(snap.lastLevelStars) + '&#9734;'.repeat(3 - snap.lastLevelStars);
      this.overlayCardEl.innerHTML = `
        <span class="overlay-badge">Resonance Achieved</span>
        <h2 class="overlay-title">${snap.levelName}</h2>
        <div class="overlay-stars">${starsStr}</div>
        <div class="overlay-metrics">
          <div>
            <div class="overlay-metric-val">${snap.moves} / ${snap.par}</div>
            <div class="overlay-metric-lbl">Moves / Par</div>
          </div>
          <div>
            <div class="overlay-metric-val accent">+${snap.lastLevelScore}</div>
            <div class="overlay-metric-lbl">Level Pts</div>
          </div>
          <div>
            <div class="overlay-metric-val">${snap.score}</div>
            <div class="overlay-metric-lbl">Total Score</div>
          </div>
        </div>
        <div class="overlay-actions">
          <button class="btn-primary" data-overlay-act="next">Next Level</button>
          <button class="btn-secondary" data-overlay-act="reset">Replay</button>
        </div>
        <div class="controls-legend for-keys">Enter / N Next Level &middot; R Replay</div>
      `;
    } else if (snap.mode === 'victory') {
      this.overlayCardEl.innerHTML = `
        <span class="overlay-badge">All Sanctuaries Illuminated</span>
        <h2 class="overlay-title">Temple Complete</h2>
        <div class="overlay-stars">&#9733;&#9733;&#9733;</div>
        <div class="overlay-metrics">
          <div>
            <div class="overlay-metric-val">${snap.levelCount} / ${snap.levelCount}</div>
            <div class="overlay-metric-lbl">Levels</div>
          </div>
          <div>
            <div class="overlay-metric-val">${snap.totalStars} / ${snap.maxStars}</div>
            <div class="overlay-metric-lbl">Stars</div>
          </div>
          <div>
            <div class="overlay-metric-val accent">${snap.score}</div>
            <div class="overlay-metric-lbl">Final Score</div>
          </div>
        </div>
        <div class="overlay-actions">
          <button class="btn-primary" data-overlay-act="play-again">Play Again</button>
        </div>
      `;
    }
  }
}
