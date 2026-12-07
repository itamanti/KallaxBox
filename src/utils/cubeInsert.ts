import { FitCheckResult, GameBox, PlacedBox, ShelfOrientation } from '../types/kallax';
import { canGameFitInCube } from './kallaxMath';

export type DropdownGameSelectionResult =
  | { action: 'clear' }
  | { action: 'noop' }
  | { action: 'insert'; game: GameBox; fit: FitCheckResult }
  | { action: 'blocked'; game: GameBox; fit: FitCheckResult; reason: string };

export function resolveDropdownGameSelection(input: {
  gameId: string;
  unplacedGames: GameBox[];
  cubeWidth: number;
  cubeHeight: number;
  cubeDepth: number;
  placedBoxes: PlacedBox[];
  gamesMap: Record<string, GameBox>;
  targetOrientation?: ShelfOrientation;
}): DropdownGameSelectionResult {
  const {
    gameId,
    unplacedGames,
    cubeWidth,
    cubeHeight,
    cubeDepth,
    placedBoxes,
    gamesMap,
    targetOrientation,
  } = input;

  if (!gameId) {
    return { action: 'clear' };
  }

  const game = unplacedGames.find((g) => g.id === gameId);
  if (!game) {
    return { action: 'noop' };
  }

  const fit = canGameFitInCube(
    cubeWidth,
    cubeHeight,
    cubeDepth,
    placedBoxes,
    game,
    gamesMap,
    targetOrientation
  );

  if (fit.canFit) {
    return { action: 'insert', game, fit };
  }

  return {
    action: 'blocked',
    game,
    fit,
    reason: fit.reason || 'supera misure geometriche',
  };
}
