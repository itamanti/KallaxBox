/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  GameBox,
  PlacedBox,
  KallaxConfig,
  ShelfOrientation,
  ShelfUnit,
} from './types/kallax';
import { INITIAL_GAMES, INITIAL_PLACEMENTS } from './data/sampleGames';
import { lookupBoardGameInfo, parseDimensionsFromText } from './data/boardGameDatabase';
import {
  autoOptimizeCubeLayout,
  canGameFitInCube,
  canRotateBoxInCube,
  canChangeOrientationInCube,
  getNextValidBoxPose,
} from './utils/kallaxMath';
import {
  syncCubePlacedBoxesPositions,
  reorderCubeBoxesByVisualPosition,
} from './utils/kallaxPhysics';
import {
  clearAllShelvesPlacements,
  clearSingleShelfPlacements,
} from './utils/shelfActions';
import { applyShelfLayouts, resolveShelfPositions } from './utils/shelfLayout3D';
import { createTimeoutSignal } from './utils/network';
import {
  sanitizeBoxImageUrl,
  mergeBoxCoverFields,
  coverHydrationKey,
  selectNextMissingCoverBatch,
} from './utils/boxCover';
import {
  isEstimatedDimensionSource,
  normalizeLoadedDimensionSource,
} from './utils/dimensionSearch';
import { ShelfHeader } from './components/ShelfHeader';
import { ShelfOverview } from './components/ShelfOverview';
import { LibraryDrawer } from './components/LibraryDrawer';
import { CubeDetailModal } from './components/CubeDetailModal';
import { BoxEditModal } from './components/BoxEditModal';
import { BggSearchModal } from './components/BggSearchModal';
import { BgStatsImportModal } from './components/BgStatsImportModal';
import { KallaxConfigModal } from './components/KallaxConfigModal';
import { ShelfMenuModal, ShelfMenuTab } from './components/ShelfMenuModal';
import {
  KallaxBoxBackup,
  createBackupPayload,
  getBackupFilename,
  serializeBackupPayload,
} from './utils/backup';
import { AlertTriangle, CheckCircle2, X, Sparkles, Info } from 'lucide-react';

const DEFAULT_CONFIG: KallaxConfig = {
  rows: 2,
  cols: 2,
  cubeWidth: 33.5,
  cubeHeight: 33.5,
  cubeDepth: 39.0,
  shelfColor: 'white',
  name: 'Kallax Sala Giochi',
};

export default function App() {
  // Load games state from localStorage or use defaults
  const [allGames, setAllGames] = useState<GameBox[]>(() => {
    try {
      const saved = localStorage.getItem('kallaxbox_games');
      if (saved) {
        const parsed: GameBox[] = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed
            .filter((g) => g && typeof g === 'object' && typeof g.name === 'string' && g.name.trim())
            .map((g, idx) => {
              const catalogHit = lookupBoardGameInfo({ bggId: g.bggId, name: g.name });
              return {
                ...g,
                id: typeof g.id === 'string' && g.id ? g.id : `game-${idx}-${Date.now()}`,
                width: typeof g.width === 'number' && g.width > 0 ? g.width : 29.7,
                height: typeof g.height === 'number' && g.height > 0 ? g.height : 29.7,
                depth: typeof g.depth === 'number' && g.depth > 0 ? g.depth : 7.2,
                thumbnail: sanitizeBoxImageUrl(g.thumbnail),
                image: sanitizeBoxImageUrl(g.image),
                dimensionSource: normalizeLoadedDimensionSource(g, catalogHit.found),
              };
            });
        }
      }
      return INITIAL_GAMES;
    } catch {
      return INITIAL_GAMES;
    }
  });

  // Multi-shelf setup: supports multiple Kallax units with persistent storage
  const [shelves, setShelves] = useState<ShelfUnit[]>(() => {
    try {
      const saved = localStorage.getItem('kallaxbox_shelves');
      if (saved) {
        const parsed: ShelfUnit[] = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.map((s, idx) => {
            const shelfName = typeof s?.name === 'string' && s.name.trim() ? s.name.trim() : `Kallax #${idx + 1}`;
            return {
              id: typeof s?.id === 'string' && s.id ? s.id : `shelf-${idx + 1}`,
              name: shelfName,
              config: {
                ...DEFAULT_CONFIG,
                ...(s?.config || {}),
                name: typeof s?.config?.name === 'string' && s.config.name.trim() ? s.config.name.trim() : shelfName,
                rows: typeof s?.config?.rows === 'number' && s.config.rows > 0 ? s.config.rows : 2,
                cols: typeof s?.config?.cols === 'number' && s.config.cols > 0 ? s.config.cols : 2,
                shelfColor: (['white', 'black-brown', 'oak', 'grey'] as const).includes(s?.config?.shelfColor as any) ? s.config.shelfColor : 'white',
              },
              placedBoxes: Array.isArray(s?.placedBoxes) ? s.placedBoxes : [],
              posX: typeof s?.posX === 'number' && Number.isFinite(s.posX) ? s.posX : undefined,
              posY: typeof s?.posY === 'number' && Number.isFinite(s.posY) && s.posY >= 0 ? s.posY : undefined,
              posZ: typeof s?.posZ === 'number' && Number.isFinite(s.posZ) ? s.posZ : undefined,
            };
          });
        }
      }
    } catch (e) {
      console.warn('Could not load shelves from localStorage', e);
    }

    // Fallback: migrate from single config and placements if available
    let initialConfig = DEFAULT_CONFIG;
    try {
      const savedCfg = localStorage.getItem('kallaxbox_config');
      if (savedCfg) {
        initialConfig = { ...DEFAULT_CONFIG, ...JSON.parse(savedCfg) };
      }
    } catch {}

    let initialPlacements = INITIAL_PLACEMENTS;
    try {
      const savedPlacements = localStorage.getItem('kallaxbox_placements');
      if (savedPlacements) {
        initialPlacements = JSON.parse(savedPlacements);
      }
    } catch {}

    return [
      {
        id: 'shelf-1',
        name: initialConfig.name || 'Libreria Principale',
        config: initialConfig,
        placedBoxes: initialPlacements,
      },
    ];
  });

  const [activeShelfId, setActiveShelfId] = useState<string>(() => {
    try {
      const savedId = localStorage.getItem('kallaxbox_active_shelf_id');
      if (savedId) return savedId;
    } catch {}
    return 'shelf-1';
  });

  const activeShelf = shelves.find((s) => s.id === activeShelfId) || shelves[0] || {
    id: 'shelf-1',
    name: DEFAULT_CONFIG.name,
    config: DEFAULT_CONFIG,
    placedBoxes: [],
  };

  const config = activeShelf.config;
  const placedBoxes = activeShelf.placedBoxes;

  const setPlacedBoxes = (updater: PlacedBox[] | ((prev: PlacedBox[]) => PlacedBox[])) => {
    setShelves((prevShelves) => {
      const targetId = activeShelf.id;
      const hasTarget = prevShelves.some((s) => s.id === targetId);
      return prevShelves.map((s, idx) => {
        if (s.id === targetId || (!hasTarget && idx === 0)) {
          const nextBoxes = typeof updater === 'function' ? updater(s.placedBoxes) : updater;
          return { ...s, placedBoxes: nextBoxes };
        }
        return s;
      });
    });
  };

  const setConfig = (updater: KallaxConfig | ((prev: KallaxConfig) => KallaxConfig)) => {
    setShelves((prevShelves) => {
      const targetId = activeShelf.id;
      const hasTarget = prevShelves.some((s) => s.id === targetId);
      return prevShelves.map((s, idx) => {
        if (s.id === targetId || (!hasTarget && idx === 0)) {
          const nextConfig = typeof updater === 'function' ? updater(s.config) : updater;
          // Filter out placed boxes that exceed the new rows or columns
          const validBoxes = s.placedBoxes.filter(
            (p) => p.cubeRow < nextConfig.rows && p.cubeCol < nextConfig.cols
          );
          return { ...s, name: nextConfig.name, config: nextConfig, placedBoxes: validBoxes };
        }
        return s;
      });
    });
  };

  const [selectedBoxId, setSelectedBoxId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'2d' | '3d'>(() => {
    try {
      const savedMode = localStorage.getItem('kallaxbox_view_mode');
      return savedMode === '3d' ? '3d' : '2d';
    } catch {
      return '2d';
    }
  });
  const [showBoxColors, setShowBoxColors] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('kallaxbox_show_box_colors');
      return saved === null ? false : saved === 'true';
    } catch {
      return false;
    }
  });
  const [toast, setToast] = useState<{ message: string; type: 'error' | 'warning' | 'success' | 'info' } | null>(null);
  const [isSearchingOnline, setIsSearchingOnline] = useState(false);

  // Modals state
  const [cubeDetailCoords, setCubeDetailCoords] = useState<{ row: number; col: number } | null>(null);
  const [editingGame, setEditingGame] = useState<GameBox | null | 'new'>(null);
  const [isBggModalOpen, setIsBggModalOpen] = useState(false);
  const [isBgStatsModalOpen, setIsBgStatsModalOpen] = useState(false);
  const [isConfigModalOpen, setIsConfigModalOpen] = useState(false);
  const [isShelfMenuOpen, setIsShelfMenuOpen] = useState(false);
  const [shelfMenuInitialTab, setShelfMenuInitialTab] = useState<ShelfMenuTab>('capacity');
  const [isLibraryDrawerOpen, setIsLibraryDrawerOpen] = useState(false);

  // Persistence
  useEffect(() => {
    try {
      localStorage.setItem('kallaxbox_shelves', JSON.stringify(shelves));
      localStorage.setItem('kallaxbox_active_shelf_id', activeShelf.id);
      localStorage.setItem('kallaxbox_config', JSON.stringify(activeShelf.config));
      localStorage.setItem('kallaxbox_placements', JSON.stringify(activeShelf.placedBoxes));
    } catch (e) {
      console.warn('Could not save shelves to localStorage', e);
    }
  }, [shelves, activeShelf]);

  useEffect(() => {
    try {
      localStorage.setItem('kallaxbox_games', JSON.stringify(allGames));
    } catch (e) {
      console.warn('Could not save games to localStorage', e);
    }
  }, [allGames]);

  useEffect(() => {
    try {
      localStorage.setItem('kallaxbox_view_mode', viewMode);
    } catch (e) {
      console.warn('Could not save viewMode to localStorage', e);
    }
  }, [viewMode]);

  useEffect(() => {
    try {
      localStorage.setItem('kallaxbox_show_box_colors', String(showBoxColors));
    } catch {
      // ignore
    }
  }, [showBoxColors]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(timer);
  }, [toast]);

  // Background online cover image hydration for shelf & library games missing cover URLs
  const requestedCoverIdsRef = useRef<Set<string>>(new Set());
  const isHydratingCoversRef = useRef<boolean>(false);
  const isMountedRef = useRef<boolean>(true);
  const latestGamesRef = useRef<GameBox[]>(allGames);
  const latestShelvesRef = useRef<ShelfUnit[]>(shelves);
  latestGamesRef.current = allGames;
  latestShelvesRef.current = shelves;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (isHydratingCoversRef.current) return;

    const initialPlacedSet = new Set(
      latestShelvesRef.current.flatMap((s) => s.placedBoxes.map((p) => p.gameId))
    );
    const hasPending =
      selectNextMissingCoverBatch(
        latestGamesRef.current,
        initialPlacedSet,
        requestedCoverIdsRef.current,
        1
      ).length > 0;

    if (!hasPending) return;
    isHydratingCoversRef.current = true;

    (async () => {
      const batchSize = 6;
      let backendAvailable = true;

      try {
        while (isMountedRef.current) {
          const placedIdsSet = new Set(
            latestShelvesRef.current.flatMap((s) => s.placedBoxes.map((p) => p.gameId))
          );
          const batch = selectNextMissingCoverBatch(
            latestGamesRef.current,
            placedIdsSet,
            requestedCoverIdsRef.current,
            batchSize
          );
          if (batch.length === 0) break;

          // Mark only the current batch as attempted so an interruption never skips remaining batches
          batch.forEach((g) => requestedCoverIdsRef.current.add(coverHydrationKey(g)));

          const batchMap = new Map<string, { bggId?: number; thumbnail?: string; image?: string }>();

          if (backendAvailable) {
            try {
              const resp = await fetch('/api/games/batch-covers', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: createTimeoutSignal(20000),
                body: JSON.stringify({
                  games: batch.map((g) => ({
                    id: g.id,
                    name: g.name,
                    bggId: g.bggId,
                  })),
                }),
              });

              if (resp.ok) {
                const data = await resp.json();
                for (const r of data.results || []) {
                  const thumb = sanitizeBoxImageUrl(r?.thumbnail);
                  const img = sanitizeBoxImageUrl(r?.image) || thumb;
                  if (r?.id && (thumb || img)) {
                    batchMap.set(r.id, {
                      bggId: r.bggId,
                      thumbnail: thumb || img,
                      image: img || thumb,
                    });
                  }
                }
              } else if (resp.status === 404 || resp.status === 405) {
                backendAvailable = false;
              }
            } catch {
              // Transient network timeout: leave backendAvailable=true for next batch, fall back to Wikipedia for this batch
            }
          }

          // Fallback via Wikipedia CORS pageimages for any item in this batch still missing a cover
          const unresolvedInBatch = batch.filter((g) => !batchMap.has(g.id));
          if (unresolvedInBatch.length > 0 && isMountedRef.current) {
            await Promise.all(
              unresolvedInBatch.map(async (g) => {
                try {
                  const cleanName = (g.name || '').replace(/(\(.*?\)|\[.*?\])/g, '').trim();
                  if (!cleanName) return;
                  const wikiRes = await fetch(
                    `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
                      `"${cleanName}" "board game"`
                    )}&gsrlimit=2&prop=pageimages&pithumbsize=400&format=json&origin=*`,
                    { signal: createTimeoutSignal(4000) }
                  ).catch(() => null);
                  if (wikiRes && wikiRes.ok) {
                    const data = await wikiRes.json();
                    const pages = Object.values(data.query?.pages || {}) as any[];
                    const hitUrl = sanitizeBoxImageUrl(
                      pages.find((p) => typeof p?.thumbnail?.source === 'string')?.thumbnail?.source
                    );
                    if (hitUrl) {
                      batchMap.set(g.id, { thumbnail: hitUrl, image: hitUrl });
                    }
                  }
                } catch {
                  // ignore single fallback miss
                }
              })
            );
          }

          if (batchMap.size > 0 && isMountedRef.current) {
            setAllGames((prev) =>
              prev.map((g) => {
                const hit = batchMap.get(g.id);
                if (!hit) return g;
                return mergeBoxCoverFields(
                  { ...g, bggId: g.bggId || hit.bggId },
                  { thumbnail: hit.thumbnail, image: hit.image },
                  false
                );
              })
            );
          }
        }
      } finally {
        isHydratingCoversRef.current = false;
      }
    })();
  }, [allGames, shelves]);

  // Multi-shelf actions
  const handleAddShelf = (name?: string | unknown, rows = 2, cols = 2) => {
    const safeName = typeof name === 'string' && name.trim() ? name.trim() : undefined;
    const safeRows = typeof rows === 'number' && rows > 0 ? rows : 2;
    const safeCols = typeof cols === 'number' && cols > 0 ? cols : 2;
    const newId = `shelf-${Date.now()}`;
    const shelfNumber = shelves.length + 1;
    const newShelfName = safeName || `Kallax Mobile #${shelfNumber}`;
    const newShelf: ShelfUnit = {
      id: newId,
      name: newShelfName,
      config: {
        ...DEFAULT_CONFIG,
        name: newShelfName,
        rows: safeRows,
        cols: safeCols,
      },
      placedBoxes: [],
    };
    setShelves((prev) => {
      const next = [...prev, newShelf];
      return applyShelfLayouts(next, resolveShelfPositions(next));
    });
    setActiveShelfId(newId);
    setSelectedBoxId(null);
    setToast({
      type: 'success',
      message: `Scaffale "${newShelfName}" aggiunto alla collezione!`,
    });
  };

  const handleUpdateShelvesLayout = (nextShelves: ShelfUnit[], toastMessage?: string) => {
    setShelves(nextShelves);
    if (toastMessage) {
      setToast({
        type: 'success',
        message: toastMessage,
      });
    }
  };

  const handleSelectShelf = (shelfId: string) => {
    setActiveShelfId(shelfId);
    setSelectedBoxId(null);
  };

  const handleRenameShelf = (shelfId: string, newName: string) => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    setShelves((prevShelves) => {
      const hasMatch = prevShelves.some((s) => s.id === shelfId);
      return prevShelves.map((s, idx) => {
        if (s.id === shelfId || (!hasMatch && (s.id === activeShelf.id || idx === 0))) {
          return {
            ...s,
            name: trimmed,
            config: {
              ...s.config,
              name: trimmed,
            },
          };
        }
        return s;
      });
    });
    setToast({
      type: 'success',
      message: `Scaffale rinominato in "${trimmed}"!`,
    });
  };

  const handleDeleteShelf = (shelfIdToDelete?: string) => {
    const targetId = shelfIdToDelete || activeShelf.id;
    if (shelves.length <= 1) {
      setToast({
        type: 'warning',
        message: 'Impossibile eliminare l\'unico scaffale presente.',
      });
      return;
    }
    const remaining = shelves.filter((s) => s.id !== targetId);
    setShelves(remaining);
    setActiveShelfId(remaining[0].id);
    setSelectedBoxId(null);
    setToast({
      type: 'success',
      message: 'Scaffale eliminato. I giochi riposti qui sono tornati disponibili nella libreria.',
    });
  };

  const handleClearShelf = () => {
    const { shelves: nextShelves } = clearSingleShelfPlacements(shelves, activeShelf.id);
    setShelves(nextShelves);
    setSelectedBoxId(null);
    setCubeDetailCoords(null);
    setToast({
      type: 'success',
      message: `Scaffale "${config.name}" svuotato. Tutti i giochi sono rimasti nella libreria.`,
    });
  };

  const handleClearAllShelves = () => {
    const { shelves: nextShelves, removedCount } = clearAllShelvesPlacements(shelves);
    setShelves(nextShelves);
    setSelectedBoxId(null);
    setCubeDetailCoords(null);
    setToast({
      type: 'success',
      message:
        removedCount > 0
          ? `${shelves.length > 1 ? 'Tutti gli scaffali svuotati' : `Scaffale "${config.name}" svuotato`} (${removedCount} ${removedCount === 1 ? 'gioco rimesso' : 'giochi rimessi'} nella libreria).`
          : 'Gli scaffali sono già vuoti. La libreria è intatta.',
    });
  };

  // Fast map lookup of games by ID
  const gamesMap = React.useMemo(() => {
    const map: Record<string, GameBox> = {};
    for (const g of allGames) {
      map[g.id] = g;
    }
    return map;
  }, [allGames]);

  const placedGameIds = new Set(shelves.flatMap((s) => s.placedBoxes.map((p) => p.gameId)));
  const unplacedGames = allGames.filter((g) => !placedGameIds.has(g.id));

  // Helper to synchronize all box positions in a specific cube so no boxes overlap
  // and keep the box list order aligned with the visual arrangement
  const syncCubePlacements = (
    boxes: PlacedBox[],
    targetRow: number,
    targetCol: number
  ): PlacedBox[] => {
    const cubeBoxes = boxes.filter((p) => p.cubeRow === targetRow && p.cubeCol === targetCol);
    if (cubeBoxes.length === 0) return boxes;
    const synced = syncCubePlacedBoxesPositions(cubeBoxes, gamesMap, {
      width: config.cubeWidth,
      height: config.cubeHeight,
    });
    const ordered = reorderCubeBoxesByVisualPosition(synced, gamesMap);
    const syncedMap = new Map(ordered.map((s) => [s.id, s]));
    return boxes.map((p) => syncedMap.get(p.id) || p);
  };

  // Quick rotation on any box (cycles 90° -> 180° -> 270° -> 0° or next valid pose)
  const handleRotateBox = (
    placedId: string,
    e?: React.MouseEvent | React.TouchEvent | React.PointerEvent,
    shelfId?: string
  ) => {
    if (e && e.stopPropagation) e.stopPropagation();
    const targetShelf =
      (shelfId ? shelves.find((s) => s.id === shelfId) : undefined) ||
      shelves.find((s) => s.placedBoxes.some((p) => p.id === placedId)) ||
      activeShelf;
    const placed = targetShelf.placedBoxes.find((p) => p.id === placedId);
    if (!placed) return;

    const game = gamesMap[placed.gameId];
    const cubeBoxes = targetShelf.placedBoxes.filter(
      (p) => p.cubeRow === placed.cubeRow && p.cubeCol === placed.cubeCol
    );

    const result = getNextValidBoxPose(
      targetShelf.config.cubeWidth,
      targetShelf.config.cubeHeight,
      targetShelf.config.cubeDepth,
      cubeBoxes,
      placed.id,
      gamesMap,
      'rotate'
    );

    if (!result.canChange) {
      setToast({
        type: 'warning',
        message: `Rotazione bloccata: ${result.reason || 'supera le dimensioni del vano'}`,
      });
      return;
    }

    setShelves((prevShelves) =>
      prevShelves.map((s) => {
        if (s.id !== targetShelf.id) return s;
        const updated = s.placedBoxes.map((p) =>
          p.id === placedId
            ? { ...p, orientation: result.orientation, rotation90: result.rotation90 }
            : p
        );
        const cubeItems = updated.filter(
          (p) => p.cubeRow === placed.cubeRow && p.cubeCol === placed.cubeCol
        );
        if (cubeItems.length === 0) return { ...s, placedBoxes: updated };
        const synced = syncCubePlacedBoxesPositions(cubeItems, gamesMap, {
          width: s.config.cubeWidth,
          height: s.config.cubeHeight,
        });
        const ordered = reorderCubeBoxesByVisualPosition(synced, gamesMap);
        const syncedMap = new Map(ordered.map((item) => [item.id, item]));
        return {
          ...s,
          placedBoxes: updated.map((p) => syncedMap.get(p.id) || p),
        };
      })
    );

    const labelOri =
      result.orientation === 'vertical'
        ? 'in costa'
        : result.orientation === 'horizontal'
        ? 'in pila'
        : 'frontale';
    setToast({
      type: 'success',
      message: `"${game?.name || 'Scatola'}": ruotata a ${result.rotation90}° (${labelOri})`,
    });
  };

  // Toggle orientation: vertical -> horizontal -> frontal -> vertical
  const handleToggleOrientation = (placedId: string, e?: React.MouseEvent | React.TouchEvent | React.PointerEvent) => {
    if (e && e.stopPropagation) e.stopPropagation();
    const placed = placedBoxes.find((p) => p.id === placedId);
    if (!placed) return;

    const game = gamesMap[placed.gameId];
    const cubeBoxes = placedBoxes.filter(
      (p) => p.cubeRow === placed.cubeRow && p.cubeCol === placed.cubeCol
    );

    const result = getNextValidBoxPose(
      config.cubeWidth,
      config.cubeHeight,
      config.cubeDepth,
      cubeBoxes,
      placed.id,
      gamesMap,
      'toggleOrientation'
    );

    if (!result.canChange) {
      setToast({
        type: 'warning',
        message: `Cambio orientamento bloccato: ${result.reason || 'supera le dimensioni del vano'}`,
      });
      return;
    }

    setPlacedBoxes((prev) => {
      const updated = prev.map((p) =>
        p.id === placedId
          ? { ...p, orientation: result.orientation, rotation90: result.rotation90 }
          : p
      );
      return syncCubePlacements(updated, placed.cubeRow, placed.cubeCol);
    });

    const labelOri =
      result.orientation === 'vertical'
        ? 'in costa'
        : result.orientation === 'horizontal'
        ? 'in pila'
        : 'frontale';
    setToast({
      type: 'success',
      message: `"${game?.name || 'Scatola'}": orientamento impostato su ${labelOri}`,
    });
  };

  // Directly set physical orientation: 'vertical' (costa), 'horizontal' (pila), or 'frontal'
  const handleSetOrientation = (
    placedId: string,
    orientation: ShelfOrientation,
    e?: React.MouseEvent | React.TouchEvent | React.PointerEvent
  ) => {
    if (e && e.stopPropagation) e.stopPropagation();
    const placed = placedBoxes.find((p) => p.id === placedId);
    if (!placed) return;

    const game = gamesMap[placed.gameId];
    const cubeBoxes = placedBoxes.filter(
      (p) => p.cubeRow === placed.cubeRow && p.cubeCol === placed.cubeCol
    );

    const check = canChangeOrientationInCube(
      config.cubeWidth,
      config.cubeHeight,
      config.cubeDepth,
      cubeBoxes,
      placed.id,
      orientation,
      gamesMap
    );

    if (!check.canChange) {
      setToast({
        type: 'warning',
        message: `Orientamento bloccato: ${check.reason || 'supera le dimensioni del vano'}`,
      });
      return;
    }

    setPlacedBoxes((prev) => {
      const updated = prev.map((p) =>
        p.id === placedId
          ? {
              ...p,
              orientation,
              rotation90: check.suggestedRotation ?? p.rotation90,
              posX: check.suggestedPosX,
              posY: check.suggestedPosY,
            }
          : p
      );
      return syncCubePlacements(updated, placed.cubeRow, placed.cubeCol);
    });

    const labelOri =
      orientation === 'vertical'
        ? 'in costa (verticale)'
        : orientation === 'horizontal'
        ? 'in pila (orizzontale)'
        : 'frontale';
    setToast({
      type: 'success',
      message: `"${game?.name || 'Scatola'}": orientamento impostato su ${labelOri}`,
    });
  };

  // Auto-optimize single cube
  const handleAutoOptimizeCube = (row: number, col: number, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();

    const cubeBoxes = placedBoxes.filter((p) => p.cubeRow === row && p.cubeCol === col);
    if (cubeBoxes.length === 0) return;

    const gameObjects = cubeBoxes.map((p) => gamesMap[p.gameId]).filter(Boolean);
    const optimized = autoOptimizeCubeLayout(
      config.cubeWidth,
      config.cubeHeight,
      config.cubeDepth,
      gameObjects
    );

    setPlacedBoxes((prev) => {
      const updated = prev.map((p) => {
        if (p.cubeRow === row && p.cubeCol === col) {
          const idx = cubeBoxes.findIndex((cb) => cb.id === p.id);
          if (idx !== -1 && optimized[idx]) {
            return {
              ...p,
              orientation: optimized[idx].orientation,
              rotation90: optimized[idx].rotation90,
            };
          }
        }
        return p;
      });
      return syncCubePlacements(updated, row, col);
    });
  };

  // Auto-optimize all cubes across the entire Kallax shelf
  const handleAutoOptimizeAll = () => {
    for (let r = 0; r < config.rows; r++) {
      for (let c = 0; c < config.cols; c++) {
        handleAutoOptimizeCube(r, c);
      }
    }
  };

  // Drag and drop a game into a cube (strictly prevents insertion if dimensions are exceeded!)
  const handleDropGame = (
    gameId: string,
    row: number,
    col: number,
    preferredOrientation?: ShelfOrientation,
    preferredRotation?: number
  ) => {
    const game = gamesMap[gameId];
    if (!game) return;

    const existing = placedBoxes.find((p) => p.gameId === gameId);

    // If game is already placed in this exact cube and no orientation change requested:
    if (
      existing &&
      existing.cubeRow === row &&
      existing.cubeCol === col &&
      (!preferredOrientation || existing.orientation === preferredOrientation)
    ) {
      setToast({
        type: 'success',
        message: `"${game.name}" è già posizionato nel vano [${row + 1},${col + 1}].`,
      });
      return;
    }

    const targetCubeBoxes = placedBoxes.filter(
      (p) => p.cubeRow === row && p.cubeCol === col && p.gameId !== gameId
    );

    // If a preferred orientation is specified, use it; otherwise use existing or auto-detect
    const targetOrientation = preferredOrientation ?? (existing ? existing.orientation : undefined);
    const targetRotation = preferredRotation ?? (existing ? existing.rotation90 : undefined);

    let fit = canGameFitInCube(
      config.cubeWidth,
      config.cubeHeight,
      config.cubeDepth,
      targetCubeBoxes,
      game,
      gamesMap,
      targetOrientation,
      targetRotation,
      false
    );
    // If dragged from another cube with a locked preferred orientation that doesn't fit,
    // automatically adapt orientation (e.g. horizontal above shorter boxes) when explicit preference wasn't forced
    if (!fit.canFit && !preferredOrientation && targetOrientation !== undefined) {
      fit = canGameFitInCube(
        config.cubeWidth,
        config.cubeHeight,
        config.cubeDepth,
        targetCubeBoxes,
        game,
        gamesMap,
        undefined,
        undefined,
        false
      );
    }
    if (!fit.canFit) {
      setToast({
        type: 'error',
        message: `Inserimento bloccato nel vano [${row + 1},${col + 1}]: ${fit.reason || 'supera le dimensioni fisiche del vano'}`,
      });
      return;
    }

    if (existing) {
      setPlacedBoxes((prev) => {
        const updated = prev.map((p) =>
          p.id === existing.id
            ? {
                ...p,
                cubeRow: row,
                cubeCol: col,
                orientation: fit.suggestedOrientation ?? targetOrientation ?? existing.orientation,
                rotation90: fit.suggestedRotation ?? targetRotation ?? existing.rotation90,
                order: targetCubeBoxes.length,
                posX: fit.suggestedPosX,
                posY: fit.suggestedPosY,
              }
            : p
        );
        return syncCubePlacements(updated, row, col);
      });
    } else {
      const newPlaced: PlacedBox = {
        id: `placed-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        gameId,
        cubeRow: row,
        cubeCol: col,
        orientation: fit.suggestedOrientation ?? targetOrientation ?? 'vertical',
        rotation90: fit.suggestedRotation ?? targetRotation ?? 0,
        order: targetCubeBoxes.length,
        posX: fit.suggestedPosX,
        posY: fit.suggestedPosY,
      };
      setPlacedBoxes((prev) => syncCubePlacements([...prev, newPlaced], row, col));
    }

    setToast({
      type: 'success',
      message:
        fit.protrudesDepthCm && fit.protrudesDepthCm > 0
          ? `"${game.name}" posizionato nel vano [${row + 1},${col + 1}] (sporge di ${fit.protrudesDepthCm} cm in profondità).`
          : `"${game.name}" posizionato con successo nel vano [${row + 1},${col + 1}].`,
    });
  };

  const handleUpdatePlacement = (placedId: string, updates: Partial<PlacedBox>) => {
    setPlacedBoxes((prev) =>
      prev.map((p) => (p.id === placedId ? { ...p, ...updates } : p))
    );
  };

  const handleRemovePlacement = (placedId: string) => {
    setPlacedBoxes((prev) => prev.filter((p) => p.id !== placedId));
  };

  // Move a box to another cube (preserves orientation where possible, adapts to horizontal/2D free space if needed)
  const handleMoveToCube = (
    placedId: string,
    targetRow: number,
    targetCol: number,
    dropPosX?: number,
    dropPosY?: number
  ) => {
    const placed = placedBoxes.find((p) => p.id === placedId);
    if (!placed) return;
    const game = gamesMap[placed.gameId];
    if (!game) return;

    // If moving to the SAME cube where it already is:
    if (placed.cubeRow === targetRow && placed.cubeCol === targetCol) {
      setToast({
        type: 'success',
        message: `"${game.name}" è già posizionato nel vano [${targetRow + 1},${targetCol + 1}].`,
      });
      return;
    }

    const targetCubeBoxes = placedBoxes.filter(
      (p) => p.cubeRow === targetRow && p.cubeCol === targetCol && p.id !== placedId
    );
    let fit = canGameFitInCube(
      config.cubeWidth,
      config.cubeHeight,
      config.cubeDepth,
      targetCubeBoxes,
      game,
      gamesMap,
      placed.orientation,
      placed.rotation90,
      false
    );
    // If current orientation can't fit (e.g. vertical floor full, but horizontal fits above shorter boxes), auto-adapt
    if (!fit.canFit) {
      fit = canGameFitInCube(
        config.cubeWidth,
        config.cubeHeight,
        config.cubeDepth,
        targetCubeBoxes,
        game,
        gamesMap,
        undefined,
        undefined,
        false
      );
    }
    if (!fit.canFit) {
      setToast({
        type: 'error',
        message: `Spostamento bloccato nel vano [${targetRow + 1},${targetCol + 1}]: ${fit.reason || 'supera le dimensioni fisiche del vano'}`,
      });
      return;
    }

    const oldRow = placed.cubeRow;
    const oldCol = placed.cubeCol;
    const nextOri = fit.suggestedOrientation ?? placed.orientation;
    const nextRot = fit.suggestedRotation ?? placed.rotation90;
    const nextPosX = dropPosX !== undefined && fit.suggestedPosX === undefined ? dropPosX : (fit.suggestedPosX ?? dropPosX);
    const nextPosY = dropPosY !== undefined && fit.suggestedPosY === undefined ? dropPosY : (fit.suggestedPosY ?? dropPosY);

    setPlacedBoxes((prev) => {
      const updated = prev.map((p) =>
        p.id === placedId
          ? {
              ...p,
              cubeRow: targetRow,
              cubeCol: targetCol,
              orientation: nextOri,
              rotation90: nextRot,
              order: targetCubeBoxes.length,
              posX: nextPosX,
              posY: nextPosY,
              lastMovedAt: Date.now(),
            }
          : p
      );
      const syncedTarget = syncCubePlacements(updated, targetRow, targetCol);
      return syncCubePlacements(syncedTarget, oldRow, oldCol);
    });

    setToast({
      type: 'success',
      message:
        fit.protrudesDepthCm && fit.protrudesDepthCm > 0
          ? `"${game.name}" spostato nel vano [${targetRow + 1},${targetCol + 1}] (sporge di ${fit.protrudesDepthCm} cm in profondità).`
          : `"${game.name}" spostato con successo nel vano [${targetRow + 1},${targetCol + 1}].`,
    });
  };

  const handleReorderBoxes = (reordered: PlacedBox[]) => {
    setPlacedBoxes((prev) => {
      const map = new Map(reordered.map((r) => [r.id, r]));
      return prev.map((p) => map.get(p.id) || p);
    });
  };

  const syncGameInLibraryAndShelf = (syncedGame: GameBox, closeModal: boolean) => {
    setAllGames((prev) => {
      const existing = prev.find((g) => g.id === syncedGame.id);
      if (existing) {
        const merged = mergeBoxCoverFields(syncedGame, existing, false);
        return prev.map((g) => (g.id === syncedGame.id ? merged : g));
      }
      return [mergeBoxCoverFields(syncedGame, null, true), ...prev];
    });

    // If this game is placed inside any Kallax cube, resync the cube layout to match new dimensions
    setPlacedBoxes((prev) => {
      const affectedCubes = new Set<string>();
      for (const p of prev) {
        if (p.gameId === syncedGame.id) {
          affectedCubes.add(`${p.cubeRow},${p.cubeCol}`);
        }
      }
      if (affectedCubes.size === 0) return prev;

      let current = [...prev];
      for (const key of affectedCubes) {
        const [r, c] = key.split(',').map(Number);
        current = syncCubePlacements(current, r, c);
      }
      return current;
    });

    if (closeModal) {
      setEditingGame(null);
      setToast({
        type: 'success',
        message: `Scheda BGG e dimensioni di "${syncedGame.name}" salvate con successo.`,
      });
    } else {
      setEditingGame((prev) =>
        prev && prev !== 'new' && prev.id === syncedGame.id
          ? mergeBoxCoverFields(syncedGame, prev, false)
          : prev
      );
    }
  };

  const handleSaveGame = (savedGame: GameBox) => {
    syncGameInLibraryAndShelf(savedGame, true);
  };

  const handleAutoSyncGame = (syncedGame: GameBox) => {
    syncGameInLibraryAndShelf(syncedGame, false);
  };

  const handleDeleteGame = (gameId: string) => {
    const game = gamesMap[gameId];
    setAllGames((prev) => prev.filter((g) => g.id !== gameId));
    setPlacedBoxes((prev) => prev.filter((p) => p.gameId !== gameId));
    if (game) {
      setToast({
        type: 'success',
        message: `"${game.name}" rimosso dalla collezione.`,
      });
    }
  };

  const handleClearCollection = () => {
    setAllGames([]);
    setPlacedBoxes([]);
    setSelectedBoxId(null);
    localStorage.removeItem('kallaxbox_games');
    localStorage.removeItem('kallaxbox_placements');
    setToast({
      type: 'success',
      message: 'Collezione svuotata con successo. Tutti i vani sono stati liberati.',
    });
  };

  const handleResetSampleGames = () => {
    setAllGames(INITIAL_GAMES);
    setPlacedBoxes(INITIAL_PLACEMENTS);
    setSelectedBoxId(null);
    localStorage.setItem('kallaxbox_games', JSON.stringify(INITIAL_GAMES));
    localStorage.setItem('kallaxbox_placements', JSON.stringify(INITIAL_PLACEMENTS));
    setToast({
      type: 'success',
      message: 'Giochi e posizionamenti di esempio ripristinati.',
    });
  };

  const handleExportFullBackup = () => {
    try {
      const payload = createBackupPayload({
        games: allGames,
        shelves,
        activeShelfId: activeShelf.id,
        viewMode,
        showBoxColors,
      });
      const jsonText = serializeBackupPayload(payload);
      const filename = getBackupFilename();
      const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1000);

      setToast({
        type: 'success',
        message: `Backup "${filename}" esportato (${allGames.length} giochi, ${shelves.length} ${
          shelves.length === 1 ? 'scaffale' : 'scaffali'
        }).`,
      });
    } catch {
      setToast({
        type: 'error',
        message: 'Impossibile esportare il file di backup JSON.',
      });
    }
  };

  const handleImportFullBackup = (backup: KallaxBoxBackup) => {
    requestedCoverIdsRef.current.clear();
    const nextViewMode = backup.viewMode === '3d' ? '3d' : '2d';
    const nextShowColors = Boolean(backup.showBoxColors);
    const restoredActive =
      backup.shelves.find((s) => s.id === backup.activeShelfId) || backup.shelves[0];

    setAllGames(backup.games);
    setShelves(backup.shelves);
    setActiveShelfId(restoredActive.id);
    setViewMode(nextViewMode);
    setShowBoxColors(nextShowColors);
    setSelectedBoxId(null);
    setCubeDetailCoords(null);

    try {
      localStorage.setItem('kallaxbox_games', JSON.stringify(backup.games));
      localStorage.setItem('kallaxbox_shelves', JSON.stringify(backup.shelves));
      localStorage.setItem('kallaxbox_active_shelf_id', restoredActive.id);
      localStorage.setItem('kallaxbox_config', JSON.stringify(restoredActive.config));
      localStorage.setItem('kallaxbox_placements', JSON.stringify(restoredActive.placedBoxes));
      localStorage.setItem('kallaxbox_view_mode', nextViewMode);
      localStorage.setItem('kallaxbox_show_box_colors', String(nextShowColors));
    } catch {
      // ignore storage quota errors
    }

    const totalRestoredPlaced = backup.shelves.reduce(
      (sum, s) => sum + s.placedBoxes.length,
      0
    );
    setToast({
      type: 'success',
      message: `Backup ripristinato: ${backup.games.length} giochi, ${backup.shelves.length} ${
        backup.shelves.length === 1 ? 'scaffale' : 'scaffali'
      } e ${totalRestoredPlaced} scatole posizionate.`,
    });
  };

  const handleAddMultipleGames = async (newGames: GameBox[]) => {
    const enriched = newGames.map((g) => {
      const info = lookupBoardGameInfo({ bggId: g.bggId, name: g.name });
      const incomingIsStima =
        !g.dimensionSource ||
        g.dimensionSource.toLowerCase().includes('stima') ||
        g.dimensionSource.toLowerCase().includes('standard');
      const useCatalog = info.found && (incomingIsStima || !g.width || g.width === 29.7);

      const dimSource = useCatalog
        ? 'BGG'
        : g.dimensionSource ||
          (info.found
            ? 'BGG'
            : g.width && g.width !== 29.7
            ? 'BG Stats'
            : 'Stima standard');

      return {
        ...g,
        bggId: g.bggId || info.bggId,
        width: useCatalog ? info.width : (g.width && g.width !== 29.7 ? g.width : info.width),
        height: useCatalog ? info.height : (g.height && g.height !== 29.7 ? g.height : info.height),
        depth: useCatalog ? info.depth : (g.depth && g.depth !== 7.2 ? g.depth : info.depth),
        dimensionSource: dimSource,
        thumbnail: g.thumbnail || info.thumbnail || undefined,
        image: g.image || info.image || undefined,
        rating: g.rating ?? info.rating,
        weight: g.weight ?? info.weight,
        description: g.description || info.description || undefined,
      };
    });

    const existingByName = new Map(
      latestGamesRef.current.map((g) => [(g.name || '').toLowerCase(), g])
    );
    const toAdd = enriched.filter(
      (g) => !existingByName.has((g.name || '').toLowerCase())
    );
    const existingEstimated = enriched
      .map((g) => existingByName.get((g.name || '').toLowerCase()))
      .filter((g): g is GameBox => Boolean(g && isEstimatedDimensionSource(g.dimensionSource)));

    setAllGames((prev) => {
      const existingNames = new Set(prev.map((g) => (g.name || '').toLowerCase()));
      const newAdditions = enriched.filter(
        (g) => !existingNames.has((g.name || '').toLowerCase())
      );
      const combined = [...newAdditions, ...prev];
      try {
        localStorage.setItem('kallaxbox_games', JSON.stringify(combined));
      } catch {
        // ignore storage quota errors
      }
      return combined;
    });

    setToast({
      type: 'success',
      message: `${enriched.length} giochi importati con successo nella libreria!`,
    });

    // Funzione dedicata: cerca immediatamente in rete le misure reali per i giochi da stima standard
    await searchAndApplyOnlineDimensions([...toAdd, ...existingEstimated]);
  };

  const searchAndApplyOnlineDimensions = async (gamesToCheck: GameBox[]) => {
    // Individua tutti i giochi con misure da "Stima standard" o senza fonte reale
    const needsWebSearch = gamesToCheck.filter((g) =>
      isEstimatedDimensionSource(g.dimensionSource)
    );

    if (needsWebSearch.length === 0) return;

    setIsSearchingOnline(true);
    setToast({
      type: 'info',
      message: `Ricerca online delle dimensioni reali avviata per ${needsWebSearch.length} ${
        needsWebSearch.length === 1 ? 'gioco' : 'giochi'
      } con stima standard...`,
    });

    const totalUpdatedIds = new Set<string>();

    const applyWebResults = (
      resultsMap: Map<
        string,
        { width: number; height: number; depth: number; source: string; bggId?: number; thumbnail?: string; image?: string }
      >
    ) => {
      if (resultsMap.size === 0) return;
      resultsMap.forEach((_v, id) => totalUpdatedIds.add(id));

      setAllGames((prev) => {
        const updated = prev.map((g) => {
          const webResult = resultsMap.get(g.id);
          if (webResult) {
            const safeThumb = sanitizeBoxImageUrl(webResult.thumbnail);
            const safeImg = sanitizeBoxImageUrl(webResult.image) || safeThumb;
            return mergeBoxCoverFields(
              {
                ...g,
                bggId: g.bggId || webResult.bggId,
                width: webResult.width,
                height: webResult.height,
                depth: webResult.depth,
                dimensionSource: webResult.source || 'Ricerca Web',
                description: g.description
                  ? `${g.description}\n[Dimensioni reali trovate in rete: ${webResult.width}×${webResult.height}×${webResult.depth} cm (${webResult.source})]`
                  : `Dimensioni reali trovate in rete (${webResult.width} × ${webResult.height} × ${webResult.depth} cm - ${webResult.source}).`,
              },
              { thumbnail: safeThumb, image: safeImg },
              false
            );
          }
          return g;
        });
        try {
          localStorage.setItem('kallaxbox_games', JSON.stringify(updated));
        } catch {
          // ignore
        }
        return updated;
      });

      setPlacedBoxes((prev) => {
        const affectedCubes = new Set<string>();
        for (const p of prev) {
          if (resultsMap.has(p.gameId)) {
            affectedCubes.add(`${p.cubeRow},${p.cubeCol}`);
          }
        }
        if (affectedCubes.size === 0) return prev;
        let current = [...prev];
        for (const key of affectedCubes) {
          const [r, c] = key.split(',').map(Number);
          current = syncCubePlacements(current, r, c);
        }
        try {
          localStorage.setItem('kallaxbox_placements', JSON.stringify(current));
        } catch {
          // ignore
        }
        return current;
      });
    };

    // 1. Prima passa dal catalogo locale verificato per aggiornamenti immediati
    const immediateMap = new Map<
      string,
      { width: number; height: number; depth: number; source: string; bggId?: number; thumbnail?: string; image?: string }
    >();
    for (const g of needsWebSearch) {
      const local = lookupBoardGameInfo({ bggId: g.bggId, name: g.name });
      if (local.found) {
        immediateMap.set(g.id, {
          width: local.width,
          height: local.height,
          depth: local.depth,
          source: 'Catalogo verificato BGG',
          bggId: local.bggId,
          thumbnail: sanitizeBoxImageUrl(local.thumbnail),
          image: sanitizeBoxImageUrl(local.image),
        });
      }
    }
    if (immediateMap.size > 0) {
      applyWebResults(immediateMap);
    }

    const remainingForWeb = needsWebSearch.filter((g) => !totalUpdatedIds.has(g.id));

    // 2. Interroga il backend a piccoli blocchi di 2 giochi alla volta con timeout generoso (evita interruzioni durante fallback AI)
    let backendAvailable = true;
    const backendBatchSize = 2;
    for (let i = 0; i < remainingForWeb.length && backendAvailable; i += backendBatchSize) {
      const batch = remainingForWeb.slice(i, i + backendBatchSize);
      try {
        const resp = await fetch('/api/games/batch-web-dimensions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: createTimeoutSignal(60000),
          body: JSON.stringify({
            games: batch.map((g) => ({
              id: g.id,
              name: g.name,
              bggId: g.bggId,
              year: g.year,
            })),
          }),
        });

        if (!resp.ok) {
          if (resp.status === 404 || resp.status === 405) {
            backendAvailable = false;
          }
          continue;
        }

        const data = await resp.json();
        if (Array.isArray(data.results)) {
          const batchMap = new Map<
            string,
            { width: number; height: number; depth: number; source: string; bggId?: number; thumbnail?: string; image?: string }
          >();
          const coverOnlyMap = new Map<string, { bggId?: number; thumbnail?: string; image?: string }>();
          for (const r of data.results) {
            if (r.foundOnWeb && r.width && r.height && r.depth) {
              batchMap.set(r.id, r);
            } else if (r?.id && (r.thumbnail || r.image || r.bggId)) {
              coverOnlyMap.set(r.id, {
                bggId: r.bggId,
                thumbnail: sanitizeBoxImageUrl(r.thumbnail),
                image: sanitizeBoxImageUrl(r.image),
              });
            }
          }
          if (batchMap.size > 0) {
            applyWebResults(batchMap);
          }
          if (coverOnlyMap.size > 0) {
            setAllGames((prev) =>
              prev.map((g) => {
                const hit = coverOnlyMap.get(g.id);
                if (!hit) return g;
                return mergeBoxCoverFields(
                  { ...g, bggId: g.bggId || hit.bggId },
                  { thumbnail: hit.thumbnail, image: hit.image },
                  false
                );
              })
            );
          }
        }
      } catch {
        // Se il primo batch fallisce per assenza server (es. GitHub Pages), passa subito al fallback client
        if (i === 0) {
          backendAvailable = false;
        }
      }
    }

    // 3. Fallback diretto dal browser (Wikipedia EN + IT CORS open API) per i giochi non ancora risolti
    const pendingBrowserSearch = needsWebSearch.filter((g) => !totalUpdatedIds.has(g.id));
    if (pendingBrowserSearch.length > 0) {
      const chunkSize = 3;
      for (let i = 0; i < pendingBrowserSearch.length; i += chunkSize) {
        const chunk = pendingBrowserSearch.slice(i, i + chunkSize);
        const chunkMap = new Map<
          string,
          { width: number; height: number; depth: number; source: string; thumbnail?: string; image?: string }
        >();
        const wikiCoverOnlyMap = new Map<string, { thumbnail: string; image: string }>();
        await Promise.all(
          chunk.map(async (g) => {
            try {
              const cleanName = (g.name || '').replace(/(\(.*?\)|\[.*?\])/g, '').trim();
              if (!cleanName) return;

              const wikiQueries = [
                { lang: 'en', q: `"${cleanName}" "board game"` },
                { lang: 'it', q: `${cleanName} gioco` },
              ];
              const wikiResponses = await Promise.all(
                wikiQueries.map(async ({ lang, q }) => {
                  const wikiRes = await fetch(
                    `https://${lang}.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
                      q
                    )}&gsrlimit=2&prop=extracts|pageimages&explaintext=1&exchars=4000&pithumbsize=400&format=json&origin=*`,
                    { signal: createTimeoutSignal(4000) }
                  ).catch(() => null);
                  if (!wikiRes || !wikiRes.ok) return [];
                  const wikiData = await wikiRes.json().catch(() => null);
                  return Object.values(wikiData?.query?.pages || {}) as any[];
                })
              );

              const pages = wikiResponses.flat();
              const wikiThumb = sanitizeBoxImageUrl(
                pages.find((p) => typeof p?.thumbnail?.source === 'string')?.thumbnail?.source
              );

              for (const p of pages) {
                const parsed = parseDimensionsFromText(p.extract || '');
                if (parsed && parsed.width > 0 && parsed.height > 0 && parsed.depth > 0) {
                  chunkMap.set(g.id, {
                    width: parsed.width,
                    height: parsed.height,
                    depth: parsed.depth,
                    source: 'Wikipedia',
                    thumbnail: wikiThumb,
                    image: wikiThumb,
                  });
                  return;
                }
              }

              if (wikiThumb) {
                wikiCoverOnlyMap.set(g.id, { thumbnail: wikiThumb, image: wikiThumb });
              }
            } catch {
              // Ignore single item error
            }
          })
        );
        if (chunkMap.size > 0) {
          applyWebResults(chunkMap);
        }
        if (wikiCoverOnlyMap.size > 0) {
          setAllGames((prev) =>
            prev.map((g) => {
              const hit = wikiCoverOnlyMap.get(g.id);
              return hit ? mergeBoxCoverFields(g, hit, false) : g;
            })
          );
        }
      }
    }

    setIsSearchingOnline(false);

    if (totalUpdatedIds.size > 0) {
      setToast({
        type: 'success',
        message: `Dimensioni reali della scatola aggiornate online per ${totalUpdatedIds.size} ${
          totalUpdatedIds.size === 1 ? 'gioco' : 'giochi'
        }!`,
      });
    } else {
      setToast({
        type: 'info',
        message: 'Ricerca online completata. Per i giochi non reperibili in rete rimangono attive le misure stimate.',
      });
    }
  };

  const handleUpdateGrid = (newRows: number, newCols: number) => {
    setConfig((prev) => ({ ...prev, rows: newRows, cols: newCols }));
    // Move any boxes that fall outside the resized shelf back to unplaced library
    setPlacedBoxes((prev) =>
      prev.filter((p) => p.cubeRow < newRows && p.cubeCol < newCols)
    );
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans pb-16 md:pb-6">
      
      {/* Navigation Top Bar */}
      <ShelfHeader
        unplacedCount={unplacedGames.length}
        totalGamesCount={allGames.length}
        onOpenBggModal={() => setIsBggModalOpen(true)}
        onOpenBgStatsModal={() => setIsBgStatsModalOpen(true)}
        onOpenConfigModal={() => {
          setShelfMenuInitialTab('capacity');
          setIsShelfMenuOpen(true);
        }}
        onToggleLibrary={() => setIsLibraryDrawerOpen((prev) => !prev)}
      />

      {/* Main Workspace: Shelf Overview + Library Tray */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-3 sm:p-6 flex flex-col lg:flex-row gap-6">
        
        {/* Left Column: Full Kallax Shelf Visualizer */}
        <ShelfOverview
          config={config}
          allGames={allGames}
          placedBoxes={placedBoxes}
          gamesMap={gamesMap}
          selectedBoxId={selectedBoxId}
          onSelectBox={(boxId, shelfId) => {
            if (shelfId && shelfId !== activeShelf.id) {
              setActiveShelfId(shelfId);
            }
            setSelectedBoxId(boxId);
          }}
          onOpenCubeDetail={(r, c, shelfId) => {
            if (shelfId && shelfId !== activeShelf.id) {
              setActiveShelfId(shelfId);
            }
            setCubeDetailCoords({ row: r, col: c });
          }}
          onRotateBox={handleRotateBox}
          onToggleOrientation={handleToggleOrientation}
          onSetOrientation={handleSetOrientation}
          onAutoOptimizeCube={handleAutoOptimizeCube}
          onAutoOptimizeAll={handleAutoOptimizeAll}
          onDropGame={handleDropGame}
          onMoveBoxToCube={handleMoveToCube}
          onUpdatePlacement={handleUpdatePlacement}
          onReorderBoxes={handleReorderBoxes}
          onShowToast={(type, message) => setToast({ type, message })}
          onOpenConfigModal={() => setIsConfigModalOpen(true)}
          onOpenShelfMenu={() => {
            setShelfMenuInitialTab('capacity');
            setIsShelfMenuOpen(true);
          }}
          onUpdateGrid={handleUpdateGrid}
          viewMode={viewMode}
          onToggleViewMode={() => setViewMode((prev) => (prev === '3d' ? '2d' : '3d'))}
          showBoxColors={showBoxColors}
          onToggleBoxColors={() => setShowBoxColors((prev) => !prev)}
          shelves={shelves}
          activeShelfId={activeShelf.id}
          onSelectShelf={handleSelectShelf}
          onAddShelf={handleAddShelf}
          onRenameShelf={handleRenameShelf}
          onClearAllShelves={handleClearAllShelves}
          onUpdateShelvesLayout={handleUpdateShelvesLayout}
        />

        {/* Right Column: Game Collection Drawer / Side Tray */}
        <LibraryDrawer
          allGames={allGames}
          placedBoxes={placedBoxes}
          config={config}
          isOpen={isLibraryDrawerOpen}
          onClose={() => setIsLibraryDrawerOpen(false)}
          onEditGame={(game) => setEditingGame(game)}
          onAddManualGame={() => setEditingGame('new')}
          onOpenBggModal={() => setIsBggModalOpen(true)}
          onOpenBgStatsModal={() => setIsBgStatsModalOpen(true)}
          onPlaceGameInCube={handleDropGame}
          onDeleteGame={handleDeleteGame}
          onClearCollection={handleClearCollection}
          onResetSampleGames={handleResetSampleGames}
          onSearchEstimatedGamesOnline={() => searchAndApplyOnlineDimensions(allGames)}
          onOpenBackup={() => {
            setIsLibraryDrawerOpen(false);
            setShelfMenuInitialTab('backup');
            setIsShelfMenuOpen(true);
          }}
          isSearchingOnline={isSearchingOnline}
        />
      </main>

      {/* Cube Inspector Modal */}
      {cubeDetailCoords && (
        <CubeDetailModal
          row={cubeDetailCoords.row}
          col={cubeDetailCoords.col}
          config={config}
          placedBoxes={placedBoxes
            .filter(
              (p) =>
                p.cubeRow === cubeDetailCoords.row &&
                p.cubeCol === cubeDetailCoords.col
            )
            .sort((a, b) => a.order - b.order)}
          allPlacedBoxes={placedBoxes}
          gamesMap={gamesMap}
          unplacedGames={unplacedGames}
          onClose={() => setCubeDetailCoords(null)}
          onUpdatePlacement={handleUpdatePlacement}
          onRemovePlacement={handleRemovePlacement}
          onAddPlacement={handleDropGame}
          onMoveToCube={handleMoveToCube}
          onReorderBoxes={handleReorderBoxes}
          onEditGame={(g) => setEditingGame(g)}
          showBoxColors={showBoxColors}
          onToggleBoxColors={() => setShowBoxColors((prev) => !prev)}
        />
      )}

      {/* Manual Box Creation or Edit Modal */}
      {editingGame && (
        <BoxEditModal
          game={
            editingGame === 'new'
              ? null
              : allGames.find((g) => g.id === editingGame.id) || editingGame
          }
          onClose={() => setEditingGame(null)}
          onSave={handleSaveGame}
          onAutoSyncGame={handleAutoSyncGame}
          onDelete={editingGame !== 'new' ? handleDeleteGame : undefined}
        />
      )}

      {/* BoardGameGeek Search & Import Modal */}
      {isBggModalOpen && (
        <BggSearchModal
          onClose={() => setIsBggModalOpen(false)}
          onAddGame={(game) => {
            handleSaveGame(game);
            searchAndApplyOnlineDimensions([game]);
          }}
          onAddMultipleGames={handleAddMultipleGames}
        />
      )}

      {/* BG Stats Import Modal */}
      {isBgStatsModalOpen && (
        <BgStatsImportModal
          onClose={() => setIsBgStatsModalOpen(false)}
          onImportGames={handleAddMultipleGames}
        />
      )}

      {/* Kallax Shelf Config Modal */}
      {isConfigModalOpen && (
        <KallaxConfigModal
          config={config}
          onClose={() => setIsConfigModalOpen(false)}
          onSave={(newCfg) => setConfig(newCfg)}
        />
      )}

      {/* Dedicated Shelf Menu Modal */}
      <ShelfMenuModal
        isOpen={isShelfMenuOpen}
        onClose={() => setIsShelfMenuOpen(false)}
        initialTab={shelfMenuInitialTab}
        config={config}
        onUpdateConfig={(newCfg) => setConfig(newCfg)}
        placedBoxes={placedBoxes}
        gamesMap={gamesMap}
        onAutoOptimizeAll={handleAutoOptimizeAll}
        onClearShelf={handleClearShelf}
        onClearAllShelves={handleClearAllShelves}
        shelvesCount={shelves.length}
        totalPlacedCount={placedGameIds.size}
        totalGamesCount={allGames.length}
        onDeleteShelf={handleDeleteShelf}
        onAddShelf={handleAddShelf}
        onExportBackup={handleExportFullBackup}
        onImportBackup={handleImportFullBackup}
      />

      {/* Real-time Physical Dimension Overflow & Action Toast Alert */}
      {toast && (
        <div
          className={`fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-50 max-w-md w-[92%] p-3.5 rounded-2xl bg-slate-900/95 border shadow-2xl backdrop-blur-md flex items-center justify-between gap-3 animate-in fade-in slide-in-from-bottom-5 ${
            toast.type === 'success'
              ? 'border-emerald-500/80 shadow-emerald-950/40'
              : toast.type === 'warning'
              ? 'border-amber-500/80 shadow-amber-950/40'
              : toast.type === 'info'
              ? 'border-sky-500/80 shadow-sky-950/40'
              : 'border-red-500/80 shadow-red-950/40'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                toast.type === 'success'
                  ? 'bg-emerald-500/20 text-emerald-400'
                  : toast.type === 'warning'
                  ? 'bg-amber-500/20 text-amber-400'
                  : toast.type === 'info'
                  ? 'bg-sky-500/20 text-sky-400'
                  : 'bg-red-500/20 text-red-400'
              }`}
            >
              {toast.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4" />
              ) : toast.type === 'info' ? (
                <Sparkles className="w-4 h-4" />
              ) : (
                <AlertTriangle className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0 text-xs">
              <span
                className={`font-bold block ${
                  toast.type === 'success'
                    ? 'text-emerald-300'
                    : toast.type === 'warning'
                    ? 'text-amber-300'
                    : toast.type === 'info'
                    ? 'text-sky-300'
                    : 'text-red-300'
                }`}
              >
                {toast.type === 'success'
                  ? 'Operazione Completata'
                  : toast.type === 'warning'
                  ? 'Attenzione Dimensioni'
                  : toast.type === 'info'
                  ? 'Ricerca Dimensioni Reali'
                  : 'Azione Bloccata'}
              </span>
              <span className="text-slate-200 leading-tight block mt-0.5">
                {toast.message}
              </span>
            </div>
          </div>
          <button
            onClick={() => setToast(null)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors shrink-0"
            aria-label="Chiudi notifica"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
