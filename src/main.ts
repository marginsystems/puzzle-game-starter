import { ZenAudio } from './audio';
import { GAME_CONFIG } from './config';
import { GameHud, type GameMode } from './hud';
import { PARSED_LEVELS } from './levels';
import { RenderLifecycle } from './lifecycle';
import { PuzzleScene } from './scene';
import {
  type Direction,
  type SimState,
  countLitPrisms,
  createInitialState,
  isGoalTile,
  isSwitchPressed,
  resetState,
  stepMove,
  undoMove,
} from './sim';

declare global {
  interface Window {
    OWA?: {
      score?: (value: number, opts?: { unit?: string; board?: string }) => void;
    };
    __GAME_DEBUG__?: Readonly<GameDebugSnapshot>;
  }
}

interface GameDebugSnapshot {
  mode: GameMode;
  levelIndex: number;
  levelCount: number;
  levelName: string;
  moves: number;
  par: number;
  score: number;
  lastReportedScore: number;
  player: Readonly<{ x: number; y: number }>;
  prisms: readonly Readonly<{ id: number; x: number; y: number; onGoal: boolean }>[];
  litPrisms: number;
  totalPrisms: number;
  bridgesActive: boolean;
  muted: boolean;
  undoDepth: number;
  renderer: string;
}

class PrismShiftGame {
  private readonly scene: PuzzleScene;
  private readonly audio: ZenAudio;
  private readonly hud: GameHud;
  private readonly lifecycle: RenderLifecycle;

  private mode: GameMode = 'title';
  private levelIndex = 0;
  private sim: SimState;

  private readonly bestLevelScores: number[];
  private readonly bestLevelStars: number[];
  private lastLevelScore = 0;
  private lastLevelStars = 0;
  private lastReportedScore = 0;
  private disposed = false;

  constructor() {
    document.title = GAME_CONFIG.name;

    const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
    const hudRoot = document.getElementById('hud-root') as HTMLElement | null;
    if (!canvas || !hudRoot) {
      throw new Error('Missing #game-canvas or #hud-root in index.html');
    }

    this.bestLevelScores = new Array(PARSED_LEVELS.length).fill(0);
    this.bestLevelStars = new Array(PARSED_LEVELS.length).fill(0);

    this.audio = new ZenAudio();
    this.scene = new PuzzleScene(canvas);
    this.sim = createInitialState(PARSED_LEVELS[0]);
    this.scene.loadState(this.sim);

    this.hud = new GameHud(hudRoot, canvas, {
      onStart: () => this.startGame(),
      onMove: (dir) => this.handleMove(dir),
      onUndo: () => this.handleUndo(),
      onReset: () => this.handleReset(),
      onPrevLevel: () => this.loadLevel(this.levelIndex - 1),
      onNextLevel: () => this.advanceLevel(),
      onToggleMute: () => this.handleToggleMute(),
      onTogglePause: () => this.handleTogglePause(),
      onPlayAgain: () => this.handlePlayAgain(),
    });

    this.lifecycle = new RenderLifecycle({
      canvas,
      onFrame: (dt) => {
        this.scene.update(dt, this.sim);
      },
      onDispose: () => {
        this.teardownResources();
      },
    });

    this.bindEvents();
    this.exposeDebugGetter();
    this.refreshHud();

    // Render initial live 3D frame immediately when visible so frame 1 is vibrant
    if (!document.hidden) {
      this.scene.update(0.016, this.sim);
    }
    this.lifecycle.start();
  }

  private getTotalScore(): number {
    return this.bestLevelScores.reduce((acc, s) => acc + s, 0);
  }

  private getTotalStars(): number {
    return this.bestLevelStars.reduce((acc, s) => acc + s, 0);
  }

  private exposeDebugGetter(): void {
    Object.defineProperty(window, '__GAME_DEBUG__', {
      configurable: true,
      enumerable: true,
      get: (): Readonly<GameDebugSnapshot> => {
        const info = this.scene.getRendererInfo();
        return Object.freeze({
          mode: this.mode,
          levelIndex: this.levelIndex,
          levelCount: PARSED_LEVELS.length,
          levelName: this.sim.level.name,
          moves: this.sim.moves,
          par: this.sim.level.par,
          score: this.getTotalScore(),
          lastReportedScore: this.lastReportedScore,
          player: Object.freeze({ x: this.sim.player.x, y: this.sim.player.y }),
          prisms: Object.freeze(
            this.sim.prisms.map((p) =>
              Object.freeze({
                id: p.id,
                x: p.x,
                y: p.y,
                onGoal: isGoalTile(this.sim.level, p.x, p.y),
              })
            )
          ),
          litPrisms: countLitPrisms(this.sim.level, this.sim.prisms),
          totalPrisms: this.sim.level.goals.length,
          bridgesActive: isSwitchPressed(this.sim.level, this.sim.prisms),
          muted: this.audio.isMuted(),
          undoDepth: this.sim.undoStack.length,
          renderer: info.renderer,
        });
      },
    });
  }

  private readonly onResize = (): void => {
    if (this.disposed) return;
    this.scene.resize(window.innerWidth, window.innerHeight);
  };

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (this.disposed) return;
    const key = e.key;
    const lower = key.toLowerCase();

    if (
      key === 'ArrowUp' ||
      key === 'ArrowDown' ||
      key === 'ArrowLeft' ||
      key === 'ArrowRight' ||
      key === ' '
    ) {
      e.preventDefault();
    }

    if (lower === 'm') {
      this.handleToggleMute();
      return;
    }

    if (key === 'Escape' || lower === 'p') {
      if (this.mode === 'playing' || this.mode === 'paused') {
        this.handleTogglePause();
      }
      return;
    }

    if (this.mode === 'title') {
      if (key === 'Enter' || key === ' ') {
        this.startGame();
        return;
      }
      const dirFromTitle = this.keyToDirection(key, lower);
      if (dirFromTitle) {
        this.startGame();
        this.handleMove(dirFromTitle);
      }
      return;
    }

    if (this.mode === 'paused') {
      if (key === 'Enter' || key === ' ') {
        this.handleTogglePause();
      } else if (lower === 'r') {
        this.handleReset();
      }
      return;
    }

    if (this.mode === 'level_clear') {
      if (key === 'Enter' || key === ' ' || lower === 'n') {
        this.advanceLevel();
      } else if (lower === 'r') {
        this.handleReset();
      }
      return;
    }

    if (this.mode === 'victory') {
      if (key === 'Enter' || key === ' ') {
        this.handlePlayAgain();
      }
      return;
    }

    // Active gameplay controls
    const dir = this.keyToDirection(key, lower);
    if (dir) {
      this.handleMove(dir);
      return;
    }

    if (lower === 'z' || key === 'Backspace') {
      e.preventDefault();
      this.handleUndo();
    } else if (lower === 'r') {
      this.handleReset();
    } else if (key === '[') {
      this.loadLevel(this.levelIndex - 1);
    } else if (key === ']') {
      this.loadLevel(this.levelIndex + 1);
    }
  };

  private bindEvents(): void {
    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onKeyDown);
  }

  private keyToDirection(key: string, lower: string): Direction | null {
    if (key === 'ArrowUp' || lower === 'w') return 'up';
    if (key === 'ArrowDown' || lower === 's') return 'down';
    if (key === 'ArrowLeft' || lower === 'a') return 'left';
    if (key === 'ArrowRight' || lower === 'd') return 'right';
    return null;
  }

  private startGame(): void {
    this.audio.unlock();
    if (this.mode === 'title') {
      this.mode = 'playing';
      this.audio.playStep();
      this.refreshHud();
    }
  }

  private handleMove(dir: Direction): void {
    if (this.mode === 'title') {
      this.startGame();
    }
    if (this.mode !== 'playing') return;

    this.audio.unlock();
    const { state: next, result } = stepMove(this.sim, dir);
    this.sim = next;
    this.scene.applyMove(this.sim, result);

    if (result.blocked) {
      this.audio.playBlocked();
      return;
    }

    if (result.slidOnIce) {
      this.audio.playIceSlide();
    } else if (result.pushedPrismId !== null) {
      this.audio.playPush();
    } else {
      this.audio.playStep();
    }

    if (result.bridgeToggled !== null) {
      this.audio.playBridge(result.bridgeToggled === 'on');
    }

    if (result.newlyLitPrismId !== null && !result.solved) {
      this.audio.playPrismLock();
    }

    if (result.solved) {
      this.onLevelSolved(result.levelScore, result.stars);
    }

    this.refreshHud();
  }

  private onLevelSolved(levelScore: number, stars: number): void {
    this.lastLevelScore = levelScore;
    this.lastLevelStars = stars;

    if (levelScore > this.bestLevelScores[this.levelIndex]) {
      this.bestLevelScores[this.levelIndex] = levelScore;
    }
    if (stars > this.bestLevelStars[this.levelIndex]) {
      this.bestLevelStars[this.levelIndex] = stars;
    }

    const total = this.getTotalScore();
    this.lastReportedScore = total;
    window.OWA?.score?.(total, { unit: 'pts', board: 'high-score' });

    this.audio.playLevelClear();
    this.mode = this.levelIndex >= PARSED_LEVELS.length - 1 ? 'victory' : 'level_clear';
  }

  private handleUndo(): void {
    if (this.mode !== 'playing') return;
    const { state: next, undone } = undoMove(this.sim);
    if (!undone) return;
    this.sim = next;
    this.scene.syncInstant(this.sim);
    this.audio.playUndo();
    this.refreshHud();
  }

  private handleReset(): void {
    this.sim = resetState(PARSED_LEVELS[this.levelIndex]);
    this.scene.syncInstant(this.sim);
    this.mode = 'playing';
    this.audio.playUndo();
    this.refreshHud();
  }

  private loadLevel(index: number): void {
    if (index < 0 || index >= PARSED_LEVELS.length) return;
    this.levelIndex = index;
    this.sim = createInitialState(PARSED_LEVELS[this.levelIndex]);
    this.scene.loadState(this.sim);
    if (this.mode !== 'title') {
      this.mode = 'playing';
    }
    this.refreshHud();
  }

  private advanceLevel(): void {
    if (this.levelIndex < PARSED_LEVELS.length - 1) {
      this.loadLevel(this.levelIndex + 1);
      this.mode = 'playing';
      this.refreshHud();
    } else {
      this.mode = 'victory';
      this.refreshHud();
    }
  }

  private handlePlayAgain(): void {
    this.bestLevelScores.fill(0);
    this.bestLevelStars.fill(0);
    this.lastLevelScore = 0;
    this.lastLevelStars = 0;
    this.loadLevel(0);
    this.mode = 'playing';
    this.refreshHud();
  }

  private handleToggleMute(): void {
    this.audio.toggleMute();
    this.refreshHud();
  }

  private handleTogglePause(): void {
    if (this.mode === 'playing') {
      this.mode = 'paused';
    } else if (this.mode === 'paused') {
      this.mode = 'playing';
    }
    this.refreshHud();
  }

  private refreshHud(): void {
    this.hud.render({
      mode: this.mode,
      levelIndex: this.levelIndex,
      levelCount: PARSED_LEVELS.length,
      levelName: this.sim.level.name,
      levelHint: this.sim.level.hint,
      moves: this.sim.moves,
      par: this.sim.level.par,
      score: this.getTotalScore(),
      litPrisms: countLitPrisms(this.sim.level, this.sim.prisms),
      totalPrisms: this.sim.level.goals.length,
      canUndo: this.sim.undoStack.length > 0,
      muted: this.audio.isMuted(),
      lastLevelStars: this.lastLevelStars,
      lastLevelScore: this.lastLevelScore,
      totalStars: this.getTotalStars(),
      maxStars: PARSED_LEVELS.length * 3,
    });
  }

  private teardownResources(): void {
    if (this.disposed) return;
    this.disposed = true;
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKeyDown);
    this.hud.dispose();
    this.audio.dispose();
    this.scene.dispose();
  }

  public dispose(): void {
    this.lifecycle.dispose();
  }
}

new PrismShiftGame();
