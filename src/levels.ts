export type TileKind = 'void' | 'floor' | 'wall' | 'goal' | 'ice' | 'switch' | 'bridge';

export interface GridPos {
  x: number;
  y: number;
}

export interface LevelDefinition {
  id: string;
  name: string;
  hint: string;
  par: number;
  grid: string[];
}

export interface ParsedLevel {
  index: number;
  id: string;
  name: string;
  hint: string;
  par: number;
  width: number;
  height: number;
  tiles: TileKind[][];
  playerStart: GridPos;
  prismStarts: GridPos[];
  goals: GridPos[];
  switches: GridPos[];
  bridges: GridPos[];
}

/**
 * ASCII Legend for authoring levels:
 *   '.' = void (open sky chasm)
 *   '#' = carved obsidian wall / pillar
 *   '_' = ivory stone floor tile
 *   'P' = player start on stone floor
 *   'B' = crystal prism start on stone floor
 *   'G' = recessed laser-ring goal plate
 *   '*' = crystal prism starting already on a goal plate
 *   '+' = player starting on a goal plate
 *   'I' = frosted ice tile (player & prisms glide across consecutive ice)
 *   'S' = amber pressure switch (holding a prism here powers all 'D' bridges)
 *   'D' = harmonic energy bridge over chasm (solid only while a switch 'S' is weighted)
 */
export const LEVEL_DEFINITIONS: LevelDefinition[] = [
  {
    id: 'first-resonance',
    name: 'First Resonance',
    hint: 'Push both crystal prisms onto the glowing floor rings.',
    par: 8,
    grid: [
      '..#####..',
      '.##___##.',
      '.#_PB_G#.',
      '.#__#__#.',
      '.#__B_G#.',
      '.##___##.',
      '..#####..',
    ],
  },
  {
    id: 'twin-alcoves',
    name: 'Twin Alcoves',
    hint: 'Plan your push order around the central obsidian pillar.',
    par: 18,
    grid: [
      '..#####..',
      '..#G_G#..',
      '###___###',
      '#_P_B___#',
      '#___#B__#',
      '###___###',
      '..#___#..',
      '..#####..',
    ],
  },
  {
    id: 'glacier-sanctuary',
    name: 'Glacier Sanctuary',
    hint: 'Frosted ice tiles send prisms gliding until they reach stone or wall.',
    par: 16,
    grid: [
      '..########',
      '.##______#',
      '.#_PBIII_#',
      '.#__#_#__#',
      '.#_GII___#',
      '.##___B_G#',
      '..###___##',
      '....#####.',
    ],
  },
  {
    id: 'harmonic-span',
    name: 'Harmonic Span',
    hint: 'Weight the amber switch with a prism to raise the energy bridge.',
    par: 42,
    grid: [
      '.######..####',
      '.#___G#..#_G#',
      '.#_B__#..#__#',
      '.#P____DD___#',
      '.#_SB_#..#__#',
      '.#____#..####',
      '.######......',
    ],
  },
  {
    id: 'crosswind-vault',
    name: 'Crosswind Vault',
    hint: 'Use a prism to brake on the ice corridor and clear all three rings.',
    par: 24,
    grid: [
      '.#########.',
      '.#__G_G__#.',
      '.#_#_B_#_#.',
      '.#_PB_B__#.',
      '.#__III__#.',
      '.##__#__##.',
      '..#__G__#..',
      '..#######..',
    ],
  },
  {
    id: 'apex-of-prisms',
    name: 'Apex of Prisms',
    hint: 'Combine the switch bridge and frost glide to illuminate the far spire.',
    par: 68,
    grid: [
      '.######..####',
      '.#__G_#..#_G#',
      '.#_B__#..#__#',
      '.#P_B_#..#__#',
      '.#_____DD_I_#',
      '.#_SB_#..#__#',
      '.#____#..#_G#',
      '.######..####',
    ],
  },
];

export function parseLevel(def: LevelDefinition, index: number): ParsedLevel {
  const height = def.grid.length;
  const width = Math.max(...def.grid.map((row) => row.length));
  const tiles: TileKind[][] = [];
  let playerStart: GridPos | null = null;
  const prismStarts: GridPos[] = [];
  const goals: GridPos[] = [];
  const switches: GridPos[] = [];
  const bridges: GridPos[] = [];

  for (let y = 0; y < height; y += 1) {
    const rowStr = def.grid[y];
    const row: TileKind[] = [];
    for (let x = 0; x < width; x += 1) {
      const ch = x < rowStr.length ? rowStr[x] : '.';
      switch (ch) {
        case '.':
        case ' ':
          row.push('void');
          break;
        case '#':
          row.push('wall');
          break;
        case '_':
          row.push('floor');
          break;
        case 'P':
          row.push('floor');
          playerStart = { x, y };
          break;
        case '+':
          row.push('goal');
          playerStart = { x, y };
          goals.push({ x, y });
          break;
        case 'B':
          row.push('floor');
          prismStarts.push({ x, y });
          break;
        case 'G':
          row.push('goal');
          goals.push({ x, y });
          break;
        case '*':
          row.push('goal');
          prismStarts.push({ x, y });
          goals.push({ x, y });
          break;
        case 'I':
          row.push('ice');
          break;
        case 'S':
          row.push('switch');
          switches.push({ x, y });
          break;
        case 'D':
          row.push('bridge');
          bridges.push({ x, y });
          break;
        default:
          throw new Error(`Unknown tile character "${ch}" in level "${def.id}" at (${x}, ${y})`);
      }
    }
    tiles.push(row);
  }

  if (!playerStart) {
    throw new Error(`Level "${def.id}" is missing player start ('P' or '+')`);
  }
  if (prismStarts.length === 0) {
    throw new Error(`Level "${def.id}" has no crystal prisms ('B' or '*')`);
  }
  if (prismStarts.length !== goals.length) {
    throw new Error(
      `Level "${def.id}" prism count (${prismStarts.length}) does not match goal count (${goals.length})`
    );
  }

  return {
    index,
    id: def.id,
    name: def.name,
    hint: def.hint,
    par: def.par,
    width,
    height,
    tiles,
    playerStart,
    prismStarts,
    goals,
    switches,
    bridges,
  };
}

export const PARSED_LEVELS: ParsedLevel[] = LEVEL_DEFINITIONS.map((def, idx) =>
  parseLevel(def, idx)
);
