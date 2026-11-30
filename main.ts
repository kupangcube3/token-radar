// Token Radar, radar-2: an entry for the token-radar-01 bounty, written for Node 22
// with nothing but the standard library.
//
// The run starts from the sealed snapshot. Inside the grader that is /input/snapshot.json;
// outside it, pass --input with either the snapshot file itself or the directory holding it.
// Every pre-token protocol in the snapshot is scored by the radar-2 model in lib/model.ts,
// and the ranked board is written to /output/board.json. The dashboard's dataset goes to
// /output/data.js, this repository's dashboard/ and screenshots/ are copied beside them,
// and /output/dossier.json — the summary the judge reads — is written last, from the
// finished output, through the vendored make.fun library.
//
// What the model does with the snapshot: it scores a protocol from the snapshot's own
// figures — TVL, seven-day growth against the median of its own category, the number of
// chains it runs on, and the time it has run with no token. The board carries the whole
// watchlist plus every pre-token protocol below the floor that could plausibly launch a
// token of its own; wrapped, staked and bridged products are counted and set aside.
//
// Outside the grader, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  boardIssue,
  buildRadar,
  dataScript,
  parseSnapshot,
} from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

// The directory this file lives in, so dashboard/ and screenshots/ are found beside it.
const repoRoot = fileURLToPath(new URL('.', import.meta.url));

// The scorer's caps (reference/gate.json): the text cap shapes the dossier's bytes.
const DOSSIER_TEXT_CAP = 65_536;
const SHOT_LIMITS = { max: 4, max_bytes: 524_288 };
const SHOT_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

// Write a message to stderr and stop with the given status.
function fail(message: string, status: number): never {
  process.stderr.write(message);
  process.exit(status);
}

// One flag's value from the command line: --name value wins, then --name=value, then the fallback.
function flagValue(argv: string[], name: string, fallback: string): string {
  const bare = argv.indexOf(`--${name}`);
  if (bare >= 0 && bare + 1 < argv.length) return argv[bare + 1]!;
  const joined = argv.find((token) => token.startsWith(`--${name}=`));
  return joined === undefined ? fallback : joined.slice(name.length + 3);
}

// Copy one directory's regular files into `to`, skipping names that start with a dot.
function copyPlainFiles(fromDir: string, toDir: string): string[] {
  if (!existsSync(fromDir)) return [];
  mkdirSync(toDir, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(fromDir)) {
    if (name.startsWith('.')) continue;
    const source = join(fromDir, name);
    if (!statSync(source).isFile()) continue;
    copyFileSync(source, join(toDir, name));
    copied.push(name);
  }
  return copied;
}

const inputGiven = flagValue(process.argv, 'input', '/input');
const snapshotPath = inputGiven.endsWith('.json')
  ? inputGiven
  : join(inputGiven, 'snapshot.json');
if (!existsSync(snapshotPath)) {
  fail(
    `token radar: no snapshot at ${snapshotPath}: pass --input <snapshot.json|directory> or mount the sealed /input\n`,
    2,
  );
}
const outDir = flagValue(process.argv, 'output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snap = parseSnapshot(readFileSync(snapshotPath, 'utf8'));
const { board, radar } = buildRadar(snap);
const boardProblem = boardIssue(board, snap);
if (boardProblem !== null) {
  fail(`token radar: the model wrote a board the gate refuses: ${boardProblem}\n`, 1);
}

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(outDir, 'data.js'), dataScript(radar));

copyPlainFiles(join(repoRoot, 'dashboard'), join(outDir, 'dashboard'));
const shotNames = copyPlainFiles(join(repoRoot, 'screenshots'), join(outDir, 'screenshots'));
if (shotNames.length < 3) {
  fail(
    `token radar: screenshots/ holds ${shotNames.length} image${shotNames.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`,
    1,
  );
}
for (const name of shotNames) {
  if (!SHOT_NAME.test(name)) {
    fail(
      `token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`,
      1,
    );
  }
}

// The dossier comes last: the scorer rebuilds it from this /output and compares the bytes.
writeFileSync(
  join(outDir, 'dossier.json'),
  buildDossier(outDir, {
    text_max_bytes: DOSSIER_TEXT_CAP,
    screenshots: SHOT_LIMITS,
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

process.stdout.write(
  `token radar: ${snap.protocols.length} protocols, ${snap.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.excluded_size} set aside)\n` +
    `token radar: wrote ${join(outDir, 'board.json')}, ${join(outDir, 'data.js')}, ${join(outDir, 'dashboard')} (3 files), ${join(outDir, 'screenshots')} (${shotNames.length} images) and ${join(outDir, 'dossier.json')}\n`,
);
