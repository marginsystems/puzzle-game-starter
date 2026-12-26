import rawConfig from '../game.json';

export type ThemeId = 'dusk-temple' | 'dawn-alabaster' | 'midnight-jade';

export interface GameConfig {
  name: string;
  tagline: string;
  accentColor: string;
  theme: ThemeId;
  moveDurationMs: number;
}

export interface ThemePalette {
  skyZenith: string;
  skyMid: string;
  skyHorizon: string;
  skyAbyss: string;
  fogColor: string;
  sunColor: string;
  hemiSky: string;
  hemiGround: string;
  rimColor: string;
  floorTop: string;
  floorTrim: string;
  plinthDark: string;
  wallTop: string;
  wallSide: string;
  wallGold: string;
  iceTop: string;
  iceGlow: string;
  prismIdle: string;
  prismIdleEmissive: string;
  prismLit: string;
  prismLitEmissive: string;
  prismCradle: string;
  playerBody: string;
  playerGold: string;
  playerCore: string;
  switchAmber: string;
  bridgeActive: string;
  bridgeGhost: string;
}

export const THEMES: Record<ThemeId, ThemePalette> = {
  'dusk-temple': {
    skyZenith: '#111631',
    skyMid: '#282552',
    skyHorizon: '#78486b',
    skyAbyss: '#0c0f20',
    fogColor: '#1f2042',
    sunColor: '#fff0d8',
    hemiSky: '#a8bfff',
    hemiGround: '#2f2144',
    rimColor: '#69c8ff',
    floorTop: '#dcd6c8',
    floorTrim: '#b3aa99',
    plinthDark: '#1b1d2b',
    wallTop: '#2a2e42',
    wallSide: '#1c1f2e',
    wallGold: '#c8a668',
    iceTop: '#bfeaff',
    iceGlow: '#7ad8ff',
    prismIdle: '#5787ff',
    prismIdleEmissive: '#2244b5',
    prismLit: '#36f5a8',
    prismLitEmissive: '#17b878',
    prismCradle: '#e2bd6d',
    playerBody: '#f3eee2',
    playerGold: '#e6c06c',
    playerCore: '#ffcf6e',
    switchAmber: '#ffae42',
    bridgeActive: '#5eeeff',
    bridgeGhost: '#486094',
  },
  'dawn-alabaster': {
    skyZenith: '#273a61',
    skyMid: '#5c668f',
    skyHorizon: '#e09a7c',
    skyAbyss: '#1b2038',
    fogColor: '#484f74',
    sunColor: '#fff5e4',
    hemiSky: '#dce6ff',
    hemiGround: '#59424f',
    rimColor: '#ffca99',
    floorTop: '#eae4d7',
    floorTrim: '#c7bca8',
    plinthDark: '#2c3040',
    wallTop: '#3c4359',
    wallSide: '#292e3f',
    wallGold: '#d8b46e',
    iceTop: '#cbefff',
    iceGlow: '#82dcff',
    prismIdle: '#4e79eb',
    prismIdleEmissive: '#25429e',
    prismLit: '#2ee89e',
    prismLitEmissive: '#15a86d',
    prismCradle: '#e6c274',
    playerBody: '#faf6ee',
    playerGold: '#e5be6a',
    playerCore: '#ffb84d',
    switchAmber: '#ff9d3b',
    bridgeActive: '#5be6ff',
    bridgeGhost: '#62739e',
  },
  'midnight-jade': {
    skyZenith: '#091921',
    skyMid: '#12313b',
    skyHorizon: '#2a5a63',
    skyAbyss: '#060f14',
    fogColor: '#102831',
    sunColor: '#e6fff5',
    hemiSky: '#8fe6d4',
    hemiGround: '#13272e',
    rimColor: '#4bf2c8',
    floorTop: '#cfd8d3',
    floorTrim: '#98aba3',
    plinthDark: '#121d21',
    wallTop: '#1d2f36',
    wallSide: '#132026',
    wallGold: '#bfa86c',
    iceTop: '#b8f3ff',
    iceGlow: '#6be5ff',
    prismIdle: '#5a8dff',
    prismIdleEmissive: '#234eb5',
    prismLit: '#44ffad',
    prismLitEmissive: '#14b876',
    prismCradle: '#d9be72',
    playerBody: '#edf5f0',
    playerGold: '#dfc174',
    playerCore: '#ffd470',
    switchAmber: '#ffb347',
    bridgeActive: '#60f7d4',
    bridgeGhost: '#375c63',
  },
};

const themeKey = (
  rawConfig.theme in THEMES ? rawConfig.theme : 'dusk-temple'
) as ThemeId;

export const GAME_CONFIG: GameConfig = {
  name: rawConfig.name || 'Prism Shift',
  tagline: rawConfig.tagline || 'Guide luminous crystal prisms onto temple resonance plates',
  accentColor: rawConfig.accentColor || '#36f5a8',
  theme: themeKey,
  moveDurationMs:
    typeof rawConfig.moveDurationMs === 'number' && rawConfig.moveDurationMs >= 60
      ? rawConfig.moveDurationMs
      : 145,
};

export const ACTIVE_PALETTE: ThemePalette = {
  ...THEMES[GAME_CONFIG.theme],
  prismLit: GAME_CONFIG.accentColor,
};
