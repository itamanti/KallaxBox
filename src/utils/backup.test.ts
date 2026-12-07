import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createBackupPayload,
  getBackupFilename,
  parseBackupPayload,
  serializeBackupPayload,
} from './backup';
import { GameBox, ShelfUnit } from '../types/kallax';

const SAMPLE_GAMES: GameBox[] = [
  {
    id: 'g-1',
    name: 'Brass: Birmingham',
    bggId: 224517,
    width: 30,
    height: 30,
    depth: 7.5,
    thumbnail: 'https://cf.geekdo-images.com/thumb/img/brass.jpg',
    image: 'https://cf.geekdo-images.com/original/img/brass.jpg',
    dimensionSource: 'BGG',
    notes: 'Deluxe con inserti',
  },
  {
    id: 'g-2',
    name: 'Azul',
    bggId: 230802,
    width: 26,
    height: 26,
    depth: 7,
    thumbnail: 'javascript:alert(1)',
    dimensionSource: 'Catalogo',
  },
];

const SAMPLE_SHELVES: ShelfUnit[] = [
  {
    id: 'shelf-main',
    name: 'Kallax Salotto',
    config: {
      rows: 2,
      cols: 2,
      cubeWidth: 33.5,
      cubeHeight: 33.5,
      cubeDepth: 39,
      shelfColor: 'oak',
      name: 'Kallax Salotto',
    },
    placedBoxes: [
      {
        id: 'p-1',
        gameId: 'g-1',
        cubeRow: 0,
        cubeCol: 1,
        orientation: 'vertical',
        rotation90: 0,
        order: 0,
        posX: 0,
        posY: 0,
      },
    ],
  },
  {
    id: 'shelf-studio',
    name: 'Kallax Studio',
    posX: 0,
    posY: 76.2,
    posZ: 0,
    config: {
      rows: 1,
      cols: 2,
      cubeWidth: 33.5,
      cubeHeight: 33.5,
      cubeDepth: 39,
      shelfColor: 'black-brown',
      name: 'Kallax Studio',
    },
    placedBoxes: [],
  },
];

test('round-trip create, serialize, and parse preserves games, shelves, placements, and preferences', () => {
  const payload = createBackupPayload({
    games: SAMPLE_GAMES,
    shelves: SAMPLE_SHELVES,
    activeShelfId: 'shelf-studio',
    viewMode: '3d',
    showBoxColors: true,
    exportedAt: '2026-11-26T12:00:00.000Z',
  });

  const raw = serializeBackupPayload(payload);
  const result = parseBackupPayload(raw);

  assert.equal(result.ok, true);
  if (!result.ok) return;

  assert.equal(result.stats.gamesCount, 2);
  assert.equal(result.stats.shelvesCount, 2);
  assert.equal(result.stats.placedCount, 1);
  assert.equal(result.backup.activeShelfId, 'shelf-studio');
  assert.equal(result.backup.viewMode, '3d');
  assert.equal(result.backup.showBoxColors, true);
  assert.equal(result.backup.games[0].notes, 'Deluxe con inserti');
  assert.equal(result.backup.games[0].thumbnail, 'https://cf.geekdo-images.com/thumb/img/brass.jpg');
  // Unsafe URL stripped during sanitization
  assert.equal(result.backup.games[1].thumbnail, undefined);
  assert.equal(result.backup.shelves[0].config.shelfColor, 'oak');
  assert.equal(result.backup.shelves[0].placedBoxes[0].gameId, 'g-1');
  assert.equal(result.backup.shelves[1].posX, 0);
  assert.equal(result.backup.shelves[1].posY, 76.2);
  assert.equal(result.backup.shelves[1].posZ, 0);
});

test('parseBackupPayload rejects empty or malformed JSON', () => {
  const empty = parseBackupPayload('   ');
  assert.equal(empty.ok, false);

  const malformed = parseBackupPayload('{bad json');
  assert.equal(malformed.ok, false);
  if (!malformed.ok) {
    assert.match(malformed.error, /JSON valido/i);
  }
});

test('parseBackupPayload detects BG Stats export and returns targeted guidance', () => {
  const bgStatsJson = JSON.stringify({
    games: [{ id: 1, name: 'Catan', bggId: 13 }],
    plays: [{ playDate: '2026-01-01', gameRefId: 1 }],
    players: [{ id: 1, name: 'Marco' }],
  });

  const result = parseBackupPayload(bgStatsJson);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.match(result.error, /BG Stats/i);
  }
});

test('parseBackupPayload filters orphaned placements and falls back activeShelfId cleanly', () => {
  const raw = JSON.stringify({
    app: 'KallaxBox',
    version: 1,
    games: [
      { id: 'g-1', name: 'Wingspan', width: 29.6, height: 29.6, depth: 7.4 },
    ],
    shelves: [
      {
        id: 's-1',
        name: 'Sala',
        config: { rows: 2, cols: 2, shelfColor: 'white' },
        placedBoxes: [
          { id: 'ok', gameId: 'g-1', cubeRow: 0, cubeCol: 0, orientation: 'vertical', rotation90: 0, order: 0 },
          { id: 'missing-game', gameId: 'nope', cubeRow: 0, cubeCol: 0, orientation: 'vertical', rotation90: 0, order: 1 },
          { id: 'oob', gameId: 'g-1', cubeRow: 9, cubeCol: 0, orientation: 'vertical', rotation90: 0, order: 2 },
        ],
      },
    ],
    activeShelfId: 'non-existent',
  });

  const result = parseBackupPayload(raw);
  assert.equal(result.ok, true);
  if (!result.ok) return;

  assert.equal(result.backup.activeShelfId, 's-1');
  assert.equal(result.backup.shelves[0].placedBoxes.length, 1);
  assert.equal(result.backup.shelves[0].placedBoxes[0].id, 'ok');
});

test('getBackupFilename formats deterministic YYYY-MM-DD filename', () => {
  const filename = getBackupFilename(new Date(2026, 10, 26));
  assert.equal(filename, 'kallaxbox-backup-2026-11-26.json');
});
