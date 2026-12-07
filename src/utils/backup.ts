import { GameBox, KallaxConfig, PlacedBox, ShelfOrientation, ShelfUnit } from '../types/kallax';
import { sanitizeBoxImageUrl } from './boxCover';

export interface KallaxBoxBackup {
  app: 'KallaxBox';
  version: 1;
  exportedAt: string;
  games: GameBox[];
  shelves: ShelfUnit[];
  activeShelfId: string;
  viewMode?: '2d' | '3d';
  showBoxColors?: boolean;
}

export interface BackupStats {
  gamesCount: number;
  shelvesCount: number;
  placedCount: number;
}

export type ParseBackupResult =
  | {
      ok: true;
      backup: KallaxBoxBackup;
      stats: BackupStats;
    }
  | {
      ok: false;
      error: string;
    };

const DEFAULT_BACKUP_CONFIG: KallaxConfig = {
  rows: 2,
  cols: 2,
  cubeWidth: 33.5,
  cubeHeight: 33.5,
  cubeDepth: 39.0,
  shelfColor: 'white',
  name: 'Kallax Sala Giochi',
};

const VALID_SHELF_COLORS: KallaxConfig['shelfColor'][] = [
  'white',
  'black-brown',
  'oak',
  'grey',
];

const VALID_ORIENTATIONS: ShelfOrientation[] = [
  'vertical',
  'horizontal',
  'frontal',
];

function positiveNumberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

function optionalFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function sanitizeGame(raw: unknown, index: number): GameBox | null {
  if (!raw || typeof raw !== 'object') return null;
  const g = raw as Record<string, unknown>;
  const name = typeof g.name === 'string' ? g.name.trim() : '';
  if (!name) return null;

  const bggId =
    typeof g.bggId === 'number' && Number.isFinite(g.bggId) && g.bggId > 0
      ? g.bggId
      : undefined;

  const thumbnail = sanitizeBoxImageUrl(
    typeof g.thumbnail === 'string' ? g.thumbnail : undefined
  );
  const image =
    sanitizeBoxImageUrl(typeof g.image === 'string' ? g.image : undefined) ||
    thumbnail;

  return {
    id:
      typeof g.id === 'string' && g.id.trim()
        ? g.id.trim()
        : `game-backup-${index + 1}`,
    name,
    bggId,
    width: positiveNumberOr(g.width, 29.7),
    height: positiveNumberOr(g.height, 29.7),
    depth: positiveNumberOr(g.depth, 7.2),
    thumbnail,
    image,
    year: optionalFiniteNumber(g.year),
    players: optionalString(g.players),
    playtime: optionalFiniteNumber(g.playtime),
    minAge: optionalFiniteNumber(g.minAge),
    weight: optionalFiniteNumber(g.weight),
    rating: optionalFiniteNumber(g.rating),
    description: typeof g.description === 'string' ? g.description : undefined,
    dimensionSource:
      optionalString(g.dimensionSource) || (bggId ? 'BGG' : 'Catalogo'),
    color: optionalString(g.color),
    notes: typeof g.notes === 'string' ? g.notes : undefined,
  };
}

function sanitizePlacedBox(
  raw: unknown,
  index: number,
  validGameIds: Set<string>,
  rows: number,
  cols: number
): PlacedBox | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  const gameId = typeof p.gameId === 'string' ? p.gameId.trim() : '';
  if (!gameId || !validGameIds.has(gameId)) return null;

  const cubeRow =
    typeof p.cubeRow === 'number' && Number.isInteger(p.cubeRow) ? p.cubeRow : -1;
  const cubeCol =
    typeof p.cubeCol === 'number' && Number.isInteger(p.cubeCol) ? p.cubeCol : -1;
  if (cubeRow < 0 || cubeRow >= rows || cubeCol < 0 || cubeCol >= cols) {
    return null;
  }

  const orientation = VALID_ORIENTATIONS.includes(
    p.orientation as ShelfOrientation
  )
    ? (p.orientation as ShelfOrientation)
    : 'vertical';

  const rawRot = typeof p.rotation90 === 'number' ? p.rotation90 : 0;
  const normalizedRot = (((Math.round(rawRot / 90) * 90) % 360) + 360) % 360;

  return {
    id:
      typeof p.id === 'string' && p.id.trim()
        ? p.id.trim()
        : `placed-backup-${index + 1}`,
    gameId,
    cubeRow,
    cubeCol,
    orientation,
    rotation90: normalizedRot,
    order:
      typeof p.order === 'number' && Number.isFinite(p.order) ? p.order : index,
    posX: optionalFiniteNumber(p.posX),
    posY: optionalFiniteNumber(p.posY),
    lastMovedAt: optionalFiniteNumber(p.lastMovedAt),
  };
}

function sanitizeShelf(
  raw: unknown,
  index: number,
  validGameIds: Set<string>
): ShelfUnit | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  const rawCfg =
    s.config && typeof s.config === 'object'
      ? (s.config as Record<string, unknown>)
      : {};

  const fallbackName = `Kallax #${index + 1}`;
  const shelfName =
    optionalString(s.name) || optionalString(rawCfg.name) || fallbackName;
  const rows = Math.max(
    1,
    Math.min(
      8,
      typeof rawCfg.rows === 'number' && Number.isInteger(rawCfg.rows)
        ? rawCfg.rows
        : DEFAULT_BACKUP_CONFIG.rows
    )
  );
  const cols = Math.max(
    1,
    Math.min(
      8,
      typeof rawCfg.cols === 'number' && Number.isInteger(rawCfg.cols)
        ? rawCfg.cols
        : DEFAULT_BACKUP_CONFIG.cols
    )
  );
  const shelfColor = VALID_SHELF_COLORS.includes(
    rawCfg.shelfColor as KallaxConfig['shelfColor']
  )
    ? (rawCfg.shelfColor as KallaxConfig['shelfColor'])
    : DEFAULT_BACKUP_CONFIG.shelfColor;

  const config: KallaxConfig = {
    rows,
    cols,
    cubeWidth: positiveNumberOr(rawCfg.cubeWidth, DEFAULT_BACKUP_CONFIG.cubeWidth),
    cubeHeight: positiveNumberOr(rawCfg.cubeHeight, DEFAULT_BACKUP_CONFIG.cubeHeight),
    cubeDepth: positiveNumberOr(rawCfg.cubeDepth, DEFAULT_BACKUP_CONFIG.cubeDepth),
    shelfColor,
    name: optionalString(rawCfg.name) || shelfName,
  };

  const rawPlaced = Array.isArray(s.placedBoxes) ? s.placedBoxes : [];
  const placedBoxes: PlacedBox[] = [];
  const seenPlacementIds = new Set<string>();

  rawPlaced.forEach((item, pIdx) => {
    const clean = sanitizePlacedBox(item, pIdx, validGameIds, rows, cols);
    if (clean && !seenPlacementIds.has(clean.id)) {
      seenPlacementIds.add(clean.id);
      placedBoxes.push(clean);
    }
  });

  return {
    id:
      typeof s.id === 'string' && s.id.trim()
        ? s.id.trim()
        : `shelf-${index + 1}`,
    name: shelfName,
    config,
    placedBoxes,
    posX: optionalFiniteNumber(s.posX),
    posY: optionalFiniteNumber(s.posY),
    posZ: optionalFiniteNumber(s.posZ),
  };
}

export function createBackupPayload(input: {
  games: GameBox[];
  shelves: ShelfUnit[];
  activeShelfId: string;
  viewMode?: '2d' | '3d';
  showBoxColors?: boolean;
  exportedAt?: string;
}): KallaxBoxBackup {
  return {
    app: 'KallaxBox',
    version: 1,
    exportedAt: input.exportedAt || new Date().toISOString(),
    games: input.games,
    shelves: input.shelves,
    activeShelfId: input.activeShelfId,
    viewMode: input.viewMode === '3d' ? '3d' : '2d',
    showBoxColors: Boolean(input.showBoxColors),
  };
}

export function serializeBackupPayload(payload: KallaxBoxBackup): string {
  return JSON.stringify(payload, null, 2);
}

export function getBackupFilename(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `kallaxbox-backup-${year}-${month}-${day}.json`;
}

export function parseBackupPayload(rawText: string): ParseBackupResult {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return {
      ok: false,
      error: 'Il file selezionato è vuoto.',
    };
  }

  let parsedUnknown: unknown;
  try {
    parsedUnknown = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      error: 'Il file selezionato non è un JSON valido.',
    };
  }

  if (!parsedUnknown || typeof parsedUnknown !== 'object' || Array.isArray(parsedUnknown)) {
    return {
      ok: false,
      error: 'Il file JSON non contiene un oggetto di backup KallaxBox valido.',
    };
  }

  const parsed = parsedUnknown as Record<string, unknown>;

  const looksLikeBgStats =
    parsed.app !== 'KallaxBox' &&
    !Array.isArray(parsed.shelves) &&
    (Array.isArray(parsed.plays) ||
      Array.isArray(parsed.players) ||
      Array.isArray(parsed.challenges) ||
      Array.isArray(parsed.locations) ||
      (Array.isArray(parsed.games) &&
        parsed.games.some(
          (item) =>
            item &&
            typeof item === 'object' &&
            ('bggId' in item || 'uuid' in item || 'copies' in item) &&
            !('width' in item)
        )));

  if (looksLikeBgStats) {
    return {
      ok: false,
      error:
        'Questo file sembra un export di BG Stats, non un backup di KallaxBox. Usa "Importa BG Stats" per importarlo.',
    };
  }

  const hasExpectedShape =
    parsed.app === 'KallaxBox' ||
    (Array.isArray(parsed.games) && Array.isArray(parsed.shelves));

  if (!hasExpectedShape || !Array.isArray(parsed.games)) {
    return {
      ok: false,
      error: 'Il file JSON non è un backup compatibile di KallaxBox.',
    };
  }

  const games: GameBox[] = [];
  const seenGameIds = new Set<string>();
  parsed.games.forEach((rawGame, idx) => {
    const clean = sanitizeGame(rawGame, idx);
    if (clean && !seenGameIds.has(clean.id)) {
      seenGameIds.add(clean.id);
      games.push(clean);
    }
  });

  const rawShelves = Array.isArray(parsed.shelves) ? parsed.shelves : [];
  const shelves: ShelfUnit[] = [];
  const seenShelfIds = new Set<string>();
  rawShelves.forEach((rawShelf, idx) => {
    const clean = sanitizeShelf(rawShelf, idx, seenGameIds);
    if (clean && !seenShelfIds.has(clean.id)) {
      seenShelfIds.add(clean.id);
      shelves.push(clean);
    }
  });

  if (shelves.length === 0) {
    shelves.push({
      id: 'shelf-1',
      name: DEFAULT_BACKUP_CONFIG.name,
      config: { ...DEFAULT_BACKUP_CONFIG },
      placedBoxes: [],
    });
  }

  const requestedActiveId =
    typeof parsed.activeShelfId === 'string' ? parsed.activeShelfId : '';
  const activeShelfId = shelves.some((s) => s.id === requestedActiveId)
    ? requestedActiveId
    : shelves[0].id;

  const exportedAt =
    typeof parsed.exportedAt === 'string' && parsed.exportedAt.trim()
      ? parsed.exportedAt
      : new Date().toISOString();

  const backup: KallaxBoxBackup = {
    app: 'KallaxBox',
    version: 1,
    exportedAt,
    games,
    shelves,
    activeShelfId,
    viewMode: parsed.viewMode === '3d' ? '3d' : '2d',
    showBoxColors: Boolean(parsed.showBoxColors),
  };

  const placedCount = shelves.reduce((sum, s) => sum + s.placedBoxes.length, 0);

  return {
    ok: true,
    backup,
    stats: {
      gamesCount: games.length,
      shelvesCount: shelves.length,
      placedCount,
    },
  };
}
