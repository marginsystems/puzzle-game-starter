import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.join(__dirname, 'game.json');
const VALID_THEMES = ['dusk-temple', 'dawn-alabaster', 'midnight-jade'];

function validateConfig(cfg) {
  const errors = [];
  if (typeof cfg.name !== 'string' || cfg.name.trim().length === 0) {
    errors.push('name must be a non-empty string');
  }
  if (typeof cfg.tagline !== 'string' || cfg.tagline.trim().length === 0) {
    errors.push('tagline must be a non-empty string');
  }
  if (typeof cfg.accentColor !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(cfg.accentColor)) {
    errors.push('accentColor must be a 6-digit hex color like #36f5a8');
  }
  if (!VALID_THEMES.includes(cfg.theme)) {
    errors.push(`theme must be one of: ${VALID_THEMES.join(', ')}`);
  }
  if (!Number.isFinite(cfg.moveDurationMs) || cfg.moveDurationMs < 60 || cfg.moveDurationMs > 400) {
    errors.push('moveDurationMs must be a number between 60 and 400');
  }
  return errors;
}

async function main() {
  const raw = await readFile(CONFIG_PATH, 'utf8');
  const config = JSON.parse(raw);

  const args = process.argv.slice(2);
  let mutated = false;

  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--set' && args[i + 1]) {
      const pair = args[i + 1];
      const eq = pair.indexOf('=');
      if (eq === -1) {
        console.error(`Invalid --set pair "${pair}". Expected key=value.`);
        process.exit(1);
      }
      const key = pair.slice(0, eq);
      const val = pair.slice(eq + 1);
      if (!Object.hasOwn(config, key)) {
        console.error(`Unknown setting "${key}". Valid keys: ${Object.keys(config).join(', ')}`);
        process.exit(1);
      }
      config[key] = key === 'moveDurationMs' ? Number(val) : val;
      mutated = true;
      i += 1;
    } else if (args[i] === '--help' || args[i] === '-h') {
      console.log('Usage: npm run settings [-- --set key=value]');
      console.log(`Themes: ${VALID_THEMES.join(', ')}`);
      process.exit(0);
    }
  }

  const errors = validateConfig(config);
  if (errors.length > 0) {
    console.error('Invalid game.json configuration:');
    for (const err of errors) console.error(`  - ${err}`);
    process.exit(1);
  }

  if (mutated) {
    await writeFile(CONFIG_PATH, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
    console.log('Updated game.json:');
  } else {
    console.log('Current game.json settings (validated):');
  }

  for (const [k, v] of Object.entries(config)) {
    console.log(`  ${k}: ${JSON.stringify(v)}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
