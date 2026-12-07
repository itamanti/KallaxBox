import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveDropdownGameSelection } from './cubeInsert';
import { GameBox, PlacedBox } from '../types/kallax';

const SMALL_GAME: GameBox = {
  id: 'game-scout',
  name: 'Scout',
  width: 11,
  height: 6.5,
  depth: 3.5,
};

const STANDARD_GAME: GameBox = {
  id: 'game-wingspan',
  name: 'Wingspan',
  width: 29.7,
  height: 29.7,
  depth: 7.6,
};

const OVERSIZED_GAME: GameBox = {
  id: 'game-huge',
  name: 'Giant Trunk',
  width: 45,
  height: 45,
  depth: 45,
};

const GAMES_MAP: Record<string, GameBox> = {
  [SMALL_GAME.id]: SMALL_GAME,
  [STANDARD_GAME.id]: STANDARD_GAME,
  [OVERSIZED_GAME.id]: OVERSIZED_GAME,
};

test('resolveDropdownGameSelection returns insert immediately when a fitting game is picked from dropdown', () => {
  const result = resolveDropdownGameSelection({
    gameId: SMALL_GAME.id,
    unplacedGames: [SMALL_GAME, OVERSIZED_GAME],
    cubeWidth: 33.5,
    cubeHeight: 33.5,
    cubeDepth: 39,
    placedBoxes: [],
    gamesMap: GAMES_MAP,
  });

  assert.equal(result.action, 'insert');
  if (result.action === 'insert') {
    assert.equal(result.game.id, SMALL_GAME.id);
    assert.equal(result.fit.canFit, true);
  }
});

test('resolveDropdownGameSelection returns blocked with reason when oversized game is picked', () => {
  const result = resolveDropdownGameSelection({
    gameId: OVERSIZED_GAME.id,
    unplacedGames: [SMALL_GAME, OVERSIZED_GAME],
    cubeWidth: 33.5,
    cubeHeight: 33.5,
    cubeDepth: 39,
    placedBoxes: [],
    gamesMap: GAMES_MAP,
  });

  assert.equal(result.action, 'blocked');
  if (result.action === 'blocked') {
    assert.equal(result.game.id, OVERSIZED_GAME.id);
    assert.ok(result.reason.length > 0);
  }
});

test('resolveDropdownGameSelection returns clear when empty option is selected', () => {
  const result = resolveDropdownGameSelection({
    gameId: '',
    unplacedGames: [SMALL_GAME],
    cubeWidth: 33.5,
    cubeHeight: 33.5,
    cubeDepth: 39,
    placedBoxes: [],
    gamesMap: GAMES_MAP,
  });

  assert.equal(result.action, 'clear');
});

test('resolveDropdownGameSelection respects existing placed boxes when checking space', () => {
  const placed: PlacedBox[] = [
    {
      id: 'p1',
      gameId: STANDARD_GAME.id,
      cubeRow: 0,
      cubeCol: 0,
      orientation: 'frontal',
      rotation90: 0,
      order: 0,
      posX: 0,
      posY: 0,
    },
  ];
  const result = resolveDropdownGameSelection({
    gameId: SMALL_GAME.id,
    unplacedGames: [SMALL_GAME],
    cubeWidth: 33.5,
    cubeHeight: 33.5,
    cubeDepth: 39,
    placedBoxes: placed,
    gamesMap: GAMES_MAP,
  });

  assert.equal(result.action, 'insert');
});
