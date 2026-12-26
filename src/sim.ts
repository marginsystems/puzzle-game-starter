import type { GridPos, ParsedLevel, TileKind } from './levels';

export type Direction = 'up' | 'down' | 'left' | 'right';

export const DIR_VECTORS: Record<Direction, GridPos> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

export interface PrismState {
  id: number;
  x: number;
  y: number;
}

export interface UndoFrame {
  player: GridPos;
  prisms: PrismState[];
  moves: number;
  facing: Direction;
}

export interface SimState {
  level: ParsedLevel;
  player: GridPos;
  facing: Direction;
  prisms: PrismState[];
  moves: number;
  solved: boolean;
  undoStack: UndoFrame[];
}

export interface MoveResult {
  moved: boolean;
  blocked: boolean;
  pushedPrismId: number | null;
  playerPath: GridPos[];
  prismPath: GridPos[];
  slidOnIce: boolean;
  newlyLitPrismId: number | null;
  bridgeToggled: 'on' | 'off' | null;
  solved: boolean;
  stars: number;
  levelScore: number;
}

export function createInitialState(level: ParsedLevel): SimState {
  const prisms: PrismState[] = level.prismStarts.map((pos, id) => ({
    id,
    x: pos.x,
    y: pos.y,
  }));
  const solved = areAllGoalsLit(level, prisms);
  return {
    level,
    player: { ...level.playerStart },
    facing: 'right',
    prisms,
    moves: 0,
    solved,
    undoStack: [],
  };
}

export function tileAt(level: ParsedLevel, x: number, y: number): TileKind {
  if (y < 0 || y >= level.height || x < 0 || x >= level.width) {
    return 'void';
  }
  return level.tiles[y][x];
}

export function isGoalTile(level: ParsedLevel, x: number, y: number): boolean {
  return tileAt(level, x, y) === 'goal';
}

export function isSwitchPressed(level: ParsedLevel, prisms: PrismState[], excludePrismId?: number): boolean {
  if (level.switches.length === 0) return false;
  for (const p of prisms) {
    if (excludePrismId !== undefined && p.id === excludePrismId) continue;
    if (tileAt(level, p.x, p.y) === 'switch') {
      return true;
    }
  }
  return false;
}

export function areAllGoalsLit(level: ParsedLevel, prisms: PrismState[]): boolean {
  let lit = 0;
  for (const p of prisms) {
    if (isGoalTile(level, p.x, p.y)) lit += 1;
  }
  return lit === level.goals.length && level.goals.length > 0;
}

export function countLitPrisms(level: ParsedLevel, prisms: PrismState[]): number {
  let lit = 0;
  for (const p of prisms) {
    if (isGoalTile(level, p.x, p.y)) lit += 1;
  }
  return lit;
}

export function computeStars(moves: number, par: number): number {
  if (moves <= par) return 3;
  if (moves <= par + 4) return 2;
  return 1;
}

export function computeLevelScore(levelIndex: number, moves: number, par: number): number {
  const base = 300 + levelIndex * 100;
  const efficiency = Math.max(0, (par + 4 - moves) * 35);
  const parMastery = moves <= par ? 100 : 0;
  return base + efficiency + parMastery;
}

function isTilePassable(level: ParsedLevel, x: number, y: number, bridgesActive: boolean): boolean {
  const tile = tileAt(level, x, y);
  if (tile === 'void' || tile === 'wall') return false;
  if (tile === 'bridge') return bridgesActive;
  return true;
}

function prismAt(prisms: PrismState[], x: number, y: number, excludeId?: number): PrismState | undefined {
  return prisms.find((p) => p.id !== excludeId && p.x === x && p.y === y);
}

function violatesBridgeInvariant(
  level: ParsedLevel,
  player: GridPos,
  prisms: PrismState[]
): boolean {
  const active = isSwitchPressed(level, prisms);
  if (active) return false;
  if (tileAt(level, player.x, player.y) === 'bridge') return true;
  for (const p of prisms) {
    if (tileAt(level, p.x, p.y) === 'bridge') return true;
  }
  return false;
}

export function stepMove(state: SimState, dir: Direction): { state: SimState; result: MoveResult } {
  const { level, player, prisms } = state;
  const vec = DIR_VECTORS[dir];
  const emptyResult: MoveResult = {
    moved: false,
    blocked: true,
    pushedPrismId: null,
    playerPath: [{ ...player }],
    prismPath: [],
    slidOnIce: false,
    newlyLitPrismId: null,
    bridgeToggled: null,
    solved: state.solved,
    stars: 0,
    levelScore: 0,
  };

  if (state.solved) {
    return { state, result: emptyResult };
  }

  const nx = player.x + vec.x;
  const ny = player.y + vec.y;
  const prevBridgesActive = isSwitchPressed(level, prisms);
  const pushedPrism = prismAt(prisms, nx, ny);

  if (pushedPrism) {
    const bx = nx + vec.x;
    const by = ny + vec.y;
    const bridgesForPush = isSwitchPressed(level, prisms, pushedPrism.id);

    if (
      !isTilePassable(level, bx, by, bridgesForPush) ||
      prismAt(prisms, bx, by, pushedPrism.id)
    ) {
      return {
        state: { ...state, facing: dir },
        result: emptyResult,
      };
    }

    // Slide the prism across consecutive ice tiles if it enters ice
    let cx = bx;
    let cy = by;
    const prismPath: GridPos[] = [
      { x: pushedPrism.x, y: pushedPrism.y },
      { x: cx, y: cy },
    ];
    let slidOnIce = false;

    while (tileAt(level, cx, cy) === 'ice') {
      slidOnIce = true;
      const tx = cx + vec.x;
      const ty = cy + vec.y;
      if (
        !isTilePassable(level, tx, ty, bridgesForPush) ||
        prismAt(prisms, tx, ty, pushedPrism.id)
      ) {
        break;
      }
      cx = tx;
      cy = ty;
      prismPath.push({ x: cx, y: cy });
    }

    const nextPrisms: PrismState[] = prisms.map((p) =>
      p.id === pushedPrism.id ? { ...p, x: cx, y: cy } : { ...p }
    );
    const nextPlayer: GridPos = { x: nx, y: ny };

    if (violatesBridgeInvariant(level, nextPlayer, nextPrisms)) {
      return {
        state: { ...state, facing: dir },
        result: emptyResult,
      };
    }

    const nextBridgesActive = isSwitchPressed(level, nextPrisms);
    const bridgeToggled: 'on' | 'off' | null =
      nextBridgesActive !== prevBridgesActive ? (nextBridgesActive ? 'on' : 'off') : null;

    const wasLit = isGoalTile(level, pushedPrism.x, pushedPrism.y);
    const nowLit = isGoalTile(level, cx, cy);
    const newlyLitPrismId = !wasLit && nowLit ? pushedPrism.id : null;

    const nextMoves = state.moves + 1;
    const solved = areAllGoalsLit(level, nextPrisms);
    const stars = solved ? computeStars(nextMoves, level.par) : 0;
    const levelScore = solved ? computeLevelScore(level.index, nextMoves, level.par) : 0;

    const undoFrame: UndoFrame = {
      player: { ...player },
      prisms: prisms.map((p) => ({ ...p })),
      moves: state.moves,
      facing: state.facing,
    };

    const nextState: SimState = {
      level,
      player: nextPlayer,
      facing: dir,
      prisms: nextPrisms,
      moves: nextMoves,
      solved,
      undoStack: [...state.undoStack, undoFrame],
    };

    return {
      state: nextState,
      result: {
        moved: true,
        blocked: false,
        pushedPrismId: pushedPrism.id,
        playerPath: [{ ...player }, { ...nextPlayer }],
        prismPath,
        slidOnIce,
        newlyLitPrismId,
        bridgeToggled,
        solved,
        stars,
        levelScore,
      },
    };
  }

  // Player walking without pushing a prism
  if (!isTilePassable(level, nx, ny, prevBridgesActive)) {
    return {
      state: { ...state, facing: dir },
      result: emptyResult,
    };
  }

  let cx = nx;
  let cy = ny;
  const playerPath: GridPos[] = [
    { ...player },
    { x: cx, y: cy },
  ];
  let slidOnIce = false;

  while (tileAt(level, cx, cy) === 'ice') {
    slidOnIce = true;
    const tx = cx + vec.x;
    const ty = cy + vec.y;
    if (!isTilePassable(level, tx, ty, prevBridgesActive) || prismAt(prisms, tx, ty)) {
      break;
    }
    cx = tx;
    cy = ty;
    playerPath.push({ x: cx, y: cy });
  }

  const nextPlayer: GridPos = { x: cx, y: cy };
  const nextMoves = state.moves + 1;
  const undoFrame: UndoFrame = {
    player: { ...player },
    prisms: prisms.map((p) => ({ ...p })),
    moves: state.moves,
    facing: state.facing,
  };

  const nextState: SimState = {
    level,
    player: nextPlayer,
    facing: dir,
    prisms: prisms.map((p) => ({ ...p })),
    moves: nextMoves,
    solved: false,
    undoStack: [...state.undoStack, undoFrame],
  };

  return {
    state: nextState,
    result: {
      moved: true,
      blocked: false,
      pushedPrismId: null,
      playerPath,
      prismPath: [],
      slidOnIce,
      newlyLitPrismId: null,
      bridgeToggled: null,
      solved: false,
      stars: 0,
      levelScore: 0,
    },
  };
}

export function undoMove(state: SimState): { state: SimState; undone: boolean } {
  if (state.undoStack.length === 0) {
    return { state, undone: false };
  }
  const prev = state.undoStack[state.undoStack.length - 1];
  return {
    state: {
      level: state.level,
      player: { ...prev.player },
      facing: prev.facing,
      prisms: prev.prisms.map((p) => ({ ...p })),
      moves: prev.moves,
      solved: areAllGoalsLit(state.level, prev.prisms),
      undoStack: state.undoStack.slice(0, -1),
    },
    undone: true,
  };
}

export function resetState(level: ParsedLevel): SimState {
  return createInitialState(level);
}

/**
 * Breadth-first shortest-path solver for verifying level solvability and exact par values.
 * Prunes simple static wall-corner deadlocks (non-goal, non-switch tiles wedged in a wall corner).
 */
export function solveLevelBFS(level: ParsedLevel, maxExpanded = 250000): Direction[] | null {
  const start = createInitialState(level);
  if (start.solved) return [];

  const isStaticCornerDeadlock = (x: number, y: number): boolean => {
    const t = tileAt(level, x, y);
    if (t === 'goal' || t === 'switch' || t === 'ice') return false;
    const blockedN = tileAt(level, x, y - 1) === 'wall' || tileAt(level, x, y - 1) === 'void';
    const blockedS = tileAt(level, x, y + 1) === 'wall' || tileAt(level, x, y + 1) === 'void';
    const blockedW = tileAt(level, x - 1, y) === 'wall' || tileAt(level, x - 1, y) === 'void';
    const blockedE = tileAt(level, x + 1, y) === 'wall' || tileAt(level, x + 1, y) === 'void';
    return (blockedN || blockedS) && (blockedW || blockedE);
  };

  const stateKey = (player: GridPos, prisms: PrismState[]): string => {
    const sorted = prisms
      .map((p) => p.y * level.width + p.x)
      .sort((a, b) => a - b);
    return `${player.y * level.width + player.x}|${sorted.join(',')}`;
  };

  interface Node {
    sim: SimState;
    parent: number;
    dir: Direction | null;
  }

  const dirs: Direction[] = ['up', 'down', 'left', 'right'];
  const nodes: Node[] = [{ sim: start, parent: -1, dir: null }];
  const visited = new Set<string>([stateKey(start.player, start.prisms)]);

  let head = 0;
  while (head < nodes.length && head < maxExpanded) {
    const cur = nodes[head];
    for (const dir of dirs) {
      const { state: next, result } = stepMove(cur.sim, dir);
      if (!result.moved) continue;
      if (result.solved) {
        const path: Direction[] = [dir];
        let p = head;
        while (p > 0) {
          const node = nodes[p];
          if (node.dir) path.push(node.dir);
          p = node.parent;
        }
        path.reverse();
        return path;
      }

      // Skip deadlocked push into an unrecoverable corner
      if (result.pushedPrismId !== null) {
        const movedPrism = next.prisms.find((p) => p.id === result.pushedPrismId);
        if (movedPrism && isStaticCornerDeadlock(movedPrism.x, movedPrism.y)) {
          continue;
        }
      }

      const key = stateKey(next.player, next.prisms);
      if (!visited.has(key)) {
        visited.add(key);
        nodes.push({
          sim: { ...next, undoStack: [] },
          parent: head,
          dir,
        });
      }
    }
    head += 1;
  }

  return null;
}
