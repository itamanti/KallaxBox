import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  GameBox,
  PlacedBox,
  KallaxConfig,
  ShelfOrientation,
  ShelfUnit,
} from '../types/kallax';
import { KallaxCubeView } from './KallaxCubeView';
import { Kallax3DScene } from './Kallax3DScene';
import { canGameFitInCube } from '../utils/kallaxMath';
import { countPlacedBoxesAcrossShelves } from '../utils/shelfActions';
import {
  MIN_SHELF_ZOOM,
  MAX_SHELF_ZOOM,
  clampShelfZoom,
  stepShelfZoom,
  computeShelfFitLayout,
  computePinchZoomAndScroll,
} from '../utils/shelfZoom';
import { resolveBoxCoverUrl, shouldShowBoxCoverImage } from '../utils/boxCover';
import {
  SlidersHorizontal,
  Grid,
  Box as BoxIcon,
  Layers,
  RotateCw,
  Eye,
  EyeOff,
  Check,
  Plus,
  Minus,
  Info,
  ArrowRightLeft,
  X,
  MoveVertical,
  Lock,
  Unlock,
  PieChart,
  LayoutGrid,
  ChevronDown,
  Pencil,
  PackageOpen,
  RotateCcw,
  Palette,
} from 'lucide-react';

interface ShelfOverviewProps {
  config: KallaxConfig;
  allGames: GameBox[];
  placedBoxes: PlacedBox[];
  gamesMap: Record<string, GameBox>;
  selectedBoxId: string | null;
  onSelectBox: (boxId: string | null, shelfId?: string) => void;
  onOpenCubeDetail: (row: number, col: number, shelfId?: string) => void;
  onRotateBox: (placedId: string, e?: React.MouseEvent, shelfId?: string) => void;
  onToggleOrientation?: (placedId: string, e?: React.MouseEvent) => void;
  onSetOrientation?: (placedId: string, orientation: ShelfOrientation, e?: React.MouseEvent) => void;
  onAutoOptimizeCube?: (row: number, col: number, e?: React.MouseEvent) => void;
  onAutoOptimizeAll?: () => void;
  onDropGame: (gameId: string, row: number, col: number) => void;
  onMoveBoxToCube?: (placedId: string, targetRow: number, targetCol: number, dropPosX?: number, dropPosY?: number) => void;
  onUpdatePlacement?: (placedId: string, updates: Partial<PlacedBox>) => void;
  onReorderBoxes?: (newBoxes: PlacedBox[]) => void;
  onShowToast?: (type: 'success' | 'warning' | 'error', message: string) => void;
  onOpenConfigModal: () => void;
  onOpenShelfMenu: () => void;
  onUpdateGrid?: (rows: number, cols: number) => void;
  viewMode: '2d' | '3d';
  onToggleViewMode: () => void;
  showBoxColors?: boolean;
  onToggleBoxColors?: () => void;
  shelves?: ShelfUnit[];
  activeShelfId?: string;
  onSelectShelf?: (shelfId: string) => void;
  onAddShelf?: () => void;
  onRenameShelf?: (shelfId: string, newName: string) => void;
  onClearAllShelves?: () => void;
  onUpdateShelvesLayout?: (nextShelves: ShelfUnit[], toastMessage?: string) => void;
}

// Official IKEA Kallax standard models
const KALLAX_OFFICIAL_MODELS = [
  { id: '1x1', label: '1 vano', rows: 1, cols: 1, subtitle: '1x1 Cubo' },
  { id: '1x2', label: '2 vani (1x2)', rows: 1, cols: 2, subtitle: '1x2 Panca' },
  { id: '2x1', label: '2 vani (2x1)', rows: 2, cols: 1, subtitle: '2x1 Colonna' },
  { id: '1x3', label: '3 vani (1x3)', rows: 1, cols: 3, subtitle: '1x3 Orizzontale' },
  { id: '3x1', label: '3 vani (3x1)', rows: 3, cols: 1, subtitle: '3x1 Torre' },
  { id: '1x4', label: '4 vani (1x4)', rows: 1, cols: 4, subtitle: '1x4 Panca/Parete' },
  { id: '4x1', label: '4 vani (4x1)', rows: 4, cols: 1, subtitle: '4x1 Torre' },
  { id: '2x2', label: '4 vani (2x2)', rows: 2, cols: 2, subtitle: '2x2 Classico' },
  { id: '2x3', label: '6 vani (2x3)', rows: 2, cols: 3, subtitle: '2x3 Medio' },
  { id: '3x2', label: '6 vani (3x2)', rows: 3, cols: 2, subtitle: '3x2 Verticale' },
  { id: '2x4', label: '8 vani (2x4)', rows: 2, cols: 4, subtitle: '2x4 Orizzontale' },
  { id: '4x2', label: '8 vani (4x2)', rows: 4, cols: 2, subtitle: '4x2 Verticale' },
  { id: '3x3', label: '9 vani (3x3)', rows: 3, cols: 3, subtitle: '3x3 Quadrato' },
  { id: '3x4', label: '12 vani (3x4)', rows: 3, cols: 4, subtitle: '3x4 Parete' },
  { id: '4x4', label: '16 vani (4x4)', rows: 4, cols: 4, subtitle: '4x4 Grande' },
  { id: '5x5', label: '25 vani (5x5)', rows: 5, cols: 5, subtitle: '5x5 Libreria Intera' },
];

export const ShelfOverview: React.FC<ShelfOverviewProps> = ({
  config,
  allGames,
  placedBoxes,
  gamesMap,
  selectedBoxId,
  onSelectBox,
  onOpenCubeDetail,
  onRotateBox,
  onToggleOrientation,
  onSetOrientation,
  onAutoOptimizeCube,
  onAutoOptimizeAll,
  onDropGame,
  onMoveBoxToCube,
  onUpdatePlacement,
  onReorderBoxes,
  onShowToast,
  onOpenConfigModal,
  onOpenShelfMenu,
  onUpdateGrid,
  viewMode,
  onToggleViewMode,
  showBoxColors: showBoxColorsProp,
  onToggleBoxColors,
  shelves,
  activeShelfId,
  onSelectShelf,
  onAddShelf,
  onRenameShelf,
  onClearAllShelves,
  onUpdateShelvesLayout,
}) => {
  const [isRenaming, setIsRenaming] = useState(false);
  const [tempShelfName, setTempShelfName] = useState(config.name);
  const [isConfirmClearShelvesOpen, setIsConfirmClearShelvesOpen] = useState(false);

  const totalPlacedCount = shelves
    ? countPlacedBoxesAcrossShelves(shelves)
    : placedBoxes.length;

  // Synchronize when config.name or shelf changes
  React.useEffect(() => {
    setTempShelfName(config.name);
    setIsRenaming(false);
  }, [config.name, activeShelfId]);

  const handleSaveRename = () => {
    const trimmed = tempShelfName.trim();
    if (trimmed && activeShelfId && onRenameShelf) {
      onRenameShelf(activeShelfId, trimmed);
    }
    setIsRenaming(false);
  };

  const handleCancelRename = () => {
    setTempShelfName(config.name);
    setIsRenaming(false);
  };

  // Traccia quali vani hanno il lucchetto aperto: se ce ne sono, gli altri con il lucchetto chiuso vengono resi meno luminosi
  const [unlockedCubeKeys, setUnlockedCubeKeys] = useState<Set<string>>(new Set());
  const [pointerTargetCube, setPointerTargetCube] = useState<{ row: number; col: number; canFit: boolean } | null>(null);

  // Responsive fit-to-screen + 2-finger pinch & +/- zoom state for 2D Kallax
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const shelfFrameRef = useRef<HTMLDivElement | null>(null);
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? Math.max(280, window.innerWidth - 24) : 800
  );
  const [naturalShelfHeight, setNaturalShelfHeight] = useState<number>(360);
  const [userZoom, setUserZoom] = useState<number>(1);
  const [isPinching, setIsPinching] = useState<boolean>(false);
  const suppressTapAfterPinchRef = useRef<number>(0);
  const [showOrientationSymbols, setShowOrientationSymbols] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('kallaxbox_show_orientation_symbols');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('kallaxbox_show_orientation_symbols', String(showOrientationSymbols));
    } catch {
      // ignore
    }
  }, [showOrientationSymbols]);

  const [localShowBoxColors, setLocalShowBoxColors] = useState<boolean>(false);
  const effectiveShowBoxColors =
    showBoxColorsProp !== undefined ? showBoxColorsProp : localShowBoxColors;
  const handleToggleBoxColors = () => {
    if (onToggleBoxColors) {
      onToggleBoxColors();
    } else {
      setLocalShowBoxColors((prev) => !prev);
    }
  };

  const isDesktopViewport = viewportWidth >= 640;
  const { naturalShelfWidth, fitScale } = computeShelfFitLayout({
    viewportWidth,
    cols: config.cols,
    isDesktop: isDesktopViewport,
  });
  const effectiveScale = fitScale * userZoom;
  const scaledWidth = Math.max(120, Math.round(naturalShelfWidth * effectiveScale));
  const scaledHeight = Math.max(120, Math.round(naturalShelfHeight * effectiveScale));

  const zoomStateRef = useRef({
    userZoom,
    effectiveScale,
    fitScale,
  });
  zoomStateRef.current = { userZoom, effectiveScale, fitScale };

  const pinchRef = useRef<{
    active: boolean;
    startDist: number;
    startZoom: number;
    startScale: number;
    startScrollLeft: number;
    startScrollTop: number;
    startMidpointX: number;
    startMidpointY: number;
  } | null>(null);

  // Reset zoom cleanly when switching shelves or resizing Kallax grid dimensions
  useEffect(() => {
    setUserZoom(1);
    if (viewportRef.current) {
      viewportRef.current.scrollLeft = 0;
      viewportRef.current.scrollTop = 0;
    }
  }, [activeShelfId, config.rows, config.cols]);

  // Observe container & shelf frame sizes
  useEffect(() => {
    if (viewMode !== '2d') return;
    const vp = viewportRef.current;
    const frame = shelfFrameRef.current;

    const updateSizes = () => {
      if (vp && vp.clientWidth > 0) {
        setViewportWidth(vp.clientWidth);
      }
      if (frame && frame.offsetHeight > 0) {
        setNaturalShelfHeight(frame.offsetHeight);
      }
    };

    updateSizes();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateSizes);
      return () => window.removeEventListener('resize', updateSizes);
    }

    const observer = new ResizeObserver(updateSizes);
    if (vp) observer.observe(vp);
    if (frame) observer.observe(frame);
    return () => observer.disconnect();
  }, [viewMode, config.rows, config.cols, naturalShelfWidth]);

  // Two-finger pinch-to-zoom & trackpad Ctrl+Wheel zoom on 2D shelf viewport
  useEffect(() => {
    if (viewMode !== '2d') return;
    const vp = viewportRef.current;
    if (!vp) return;

    const getTouchMetrics = (t1: Touch, t2: Touch) => {
      const rect = vp.getBoundingClientRect();
      const dist = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
      const midX = (t1.clientX + t2.clientX) / 2 - rect.left;
      const midY = (t1.clientY + t2.clientY) / 2 - rect.top;
      return { dist, midX, midY };
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        const { dist, midX, midY } = getTouchMetrics(e.touches[0], e.touches[1]);
        const { userZoom: uz, effectiveScale: es } = zoomStateRef.current;
        pinchRef.current = {
          active: true,
          startDist: Math.max(10, dist),
          startZoom: uz,
          startScale: es,
          startScrollLeft: vp.scrollLeft,
          startScrollTop: vp.scrollTop,
          startMidpointX: midX,
          startMidpointY: midY,
        };
        setIsPinching(true);
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && pinchRef.current?.active) {
        e.preventDefault();
        const { dist, midX, midY } = getTouchMetrics(e.touches[0], e.touches[1]);
        const p = pinchRef.current;
        const result = computePinchZoomAndScroll({
          startZoom: p.startZoom,
          startScale: p.startScale,
          startDist: p.startDist,
          currentDist: dist,
          startScrollLeft: p.startScrollLeft,
          startScrollTop: p.startScrollTop,
          startMidpointX: p.startMidpointX,
          startMidpointY: p.startMidpointY,
          currentMidpointX: midX,
          currentMidpointY: midY,
          fitScale: zoomStateRef.current.fitScale,
        });
        setUserZoom(result.nextZoom);
        requestAnimationFrame(() => {
          if (viewportRef.current) {
            viewportRef.current.scrollLeft = result.nextScrollLeft;
            viewportRef.current.scrollTop = result.nextScrollTop;
          }
        });
      }
    };

    const handleTouchEnd = (e: TouchEvent) => {
      if (pinchRef.current?.active && e.touches.length < 2) {
        pinchRef.current = null;
        setIsPinching(false);
        suppressTapAfterPinchRef.current = Date.now() + 260;
      }
    };

    const handleWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const { userZoom: uz, effectiveScale: es, fitScale: fs } = zoomStateRef.current;
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      const nextZoom = clampShelfZoom(uz * factor);
      if (nextZoom === uz) return;
      const rect = vp.getBoundingClientRect();
      const midX = e.clientX - rect.left;
      const midY = e.clientY - rect.top;
      const nextScale = fs * nextZoom;
      const contentX = (vp.scrollLeft + midX) / Math.max(0.1, es);
      const contentY = (vp.scrollTop + midY) / Math.max(0.1, es);
      setUserZoom(nextZoom);
      requestAnimationFrame(() => {
        if (viewportRef.current) {
          viewportRef.current.scrollLeft = Math.max(0, contentX * nextScale - midX);
          viewportRef.current.scrollTop = Math.max(0, contentY * nextScale - midY);
        }
      });
    };

    vp.addEventListener('touchstart', handleTouchStart, { passive: false, capture: true });
    vp.addEventListener('touchmove', handleTouchMove, { passive: false, capture: true });
    vp.addEventListener('touchend', handleTouchEnd, { capture: true });
    vp.addEventListener('touchcancel', handleTouchEnd, { capture: true });
    vp.addEventListener('wheel', handleWheel, { passive: false });

    return () => {
      vp.removeEventListener('touchstart', handleTouchStart, { capture: true });
      vp.removeEventListener('touchmove', handleTouchMove, { capture: true });
      vp.removeEventListener('touchend', handleTouchEnd, { capture: true });
      vp.removeEventListener('touchcancel', handleTouchEnd, { capture: true });
      vp.removeEventListener('wheel', handleWheel);
    };
  }, [viewMode]);

  const handleButtonZoom = useCallback((direction: 'in' | 'out' | 'reset') => {
    const vp = viewportRef.current;
    const prevZoom = zoomStateRef.current.userZoom;
    const prevScale = zoomStateRef.current.effectiveScale;
    const fs = zoomStateRef.current.fitScale;

    const nextZoom =
      direction === 'reset' ? 1 : stepShelfZoom(prevZoom, direction);

    if (nextZoom === prevZoom && direction !== 'reset') return;
    setUserZoom(nextZoom);

    if (vp) {
      if (direction === 'reset' || nextZoom <= 1) {
        requestAnimationFrame(() => {
          if (viewportRef.current) {
            viewportRef.current.scrollLeft = 0;
            viewportRef.current.scrollTop = 0;
          }
        });
      } else {
        const nextScale = fs * nextZoom;
        const centerX = vp.clientWidth / 2;
        const centerY = vp.clientHeight / 2;
        const contentX = (vp.scrollLeft + centerX) / Math.max(0.1, prevScale);
        const contentY = (vp.scrollTop + centerY) / Math.max(0.1, prevScale);
        requestAnimationFrame(() => {
          if (viewportRef.current) {
            viewportRef.current.scrollLeft = Math.max(0, contentX * nextScale - centerX);
            viewportRef.current.scrollTop = Math.max(0, contentY * nextScale - centerY);
          }
        });
      }
    }
  }, []);

  const handleSetCubeUnlocked = (r: number, c: number, unlocked: boolean) => {
    const key = `${r}-${c}`;
    setUnlockedCubeKeys((prev) => {
      const next = new Set(prev);
      if (unlocked) {
        next.add(key);
      } else {
        next.delete(key);
      }
      return next;
    });
  };

  // Color palette for the outer frame and dividers (IKEA Kallax wood finishes)
  const frameStyle =
    config.shelfColor === 'white'
      ? {
          frameBg: 'bg-white',
          dividerBg: 'bg-white',
          borderColor: 'border-white',
        }
      : config.shelfColor === 'oak'
      ? {
          frameBg: 'bg-amber-950',
          dividerBg: 'bg-amber-900',
          borderColor: 'border-amber-900',
        }
      : config.shelfColor === 'grey'
      ? {
          frameBg: 'bg-slate-800',
          dividerBg: 'bg-slate-700',
          borderColor: 'border-slate-600',
        }
      : {
          frameBg: 'bg-neutral-900',
          dividerBg: 'bg-neutral-800',
          borderColor: 'border-neutral-950',
        };

  const selectedPlaced = selectedBoxId
    ? placedBoxes.find((p) => p.id === selectedBoxId)
    : null;
  const selectedGame = selectedPlaced ? gamesMap[selectedPlaced.gameId] : null;

  return (
    <div className="flex-1 min-w-0 w-full flex flex-col space-y-2.5 sm:space-y-3.5">
      
      {/* Shelf Control & Top Bar */}
      <div className="p-2.5 sm:p-4 rounded-2xl bg-slate-900 border border-slate-800 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 shadow-lg">
        {/* Left: Shelf Name or Dropdown Menu if multiple shelves exist */}
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center font-bold shrink-0">
            <Grid className="w-5 h-5" />
          </div>
          <div>
            {isRenaming ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleSaveRename();
                }}
                className="flex items-center gap-1.5"
              >
                <input
                  type="text"
                  autoFocus
                  required
                  value={tempShelfName}
                  onChange={(e) => setTempShelfName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      handleCancelRename();
                    }
                  }}
                  className="bg-slate-950 border border-amber-500 rounded-xl px-3 py-1.5 text-xs sm:text-sm font-bold text-white focus:outline-none focus:ring-2 focus:ring-amber-500/30 min-w-[170px] sm:min-w-[240px] shadow-sm"
                  placeholder="Nome dello scaffale..."
                />
                <button
                  type="submit"
                  className="p-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 transition-colors cursor-pointer shadow-sm active:scale-95"
                  title="Salva nuovo nome"
                >
                  <Check className="w-3.5 h-3.5 stroke-[3]" />
                </button>
                <button
                  type="button"
                  onClick={handleCancelRename}
                  className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white transition-colors cursor-pointer active:scale-95"
                  title="Annulla"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </form>
            ) : shelves && shelves.length > 1 ? (
              <div className="flex items-center gap-2 flex-wrap">
                <div className="relative inline-flex items-center">
                  <select
                    value={activeShelfId || ''}
                    onChange={(e) => {
                      if (e.target.value === '__add_new__') {
                        onAddShelf?.();
                      } else {
                        onSelectShelf?.(e.target.value);
                      }
                    }}
                    className="text-sm sm:text-base font-bold text-white bg-slate-950 border border-slate-700 hover:border-amber-500/60 rounded-xl px-3 py-1.5 pr-8 appearance-none focus:outline-none focus:ring-2 focus:ring-amber-500/30 cursor-pointer shadow-sm transition-all"
                    aria-label="Seleziona libreria o scaffale"
                  >
                    {shelves.map((s) => (
                      <option key={s.id} value={s.id} className="bg-slate-900 text-white py-1">
                        {s.name}
                      </option>
                    ))}
                    <option value="__add_new__" className="bg-slate-900 text-amber-400 font-semibold py-1">
                      + Aggiungi un altro scaffale...
                    </option>
                  </select>
                  <ChevronDown className="w-4 h-4 text-amber-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                </div>

                {onRenameShelf && (
                  <button
                    type="button"
                    onClick={() => {
                      setTempShelfName(config.name);
                      setIsRenaming(true);
                    }}
                    className="p-1.5 rounded-xl text-slate-400 hover:text-amber-300 hover:bg-slate-800 border border-transparent hover:border-slate-700 transition-colors cursor-pointer"
                    title="Modifica nome di questo scaffale"
                    aria-label="Modifica nome scaffale"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                )}

                {onAddShelf && (
                  <button
                    type="button"
                    onClick={() => onAddShelf()}
                    className="text-xs font-semibold text-slate-300 hover:text-amber-300 px-2.5 py-1.5 rounded-xl border border-slate-700 hover:border-amber-500/50 bg-slate-950/80 transition-colors flex items-center gap-1.5 cursor-pointer shadow-sm active:scale-95"
                    title="Aggiungi una nuova libreria o scaffale Kallax"
                  >
                    <Plus className="w-3.5 h-3.5 text-amber-400" />
                    <span className="hidden sm:inline">Nuovo scaffale</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-sm sm:text-base font-bold text-white tracking-tight">
                  {config.name}
                </h1>

                {onRenameShelf && (
                  <button
                    type="button"
                    onClick={() => {
                      setTempShelfName(config.name);
                      setIsRenaming(true);
                    }}
                    className="p-1.5 rounded-xl text-slate-400 hover:text-amber-300 hover:bg-slate-800 border border-transparent hover:border-slate-700 transition-colors cursor-pointer"
                    title="Modifica nome di questo scaffale"
                    aria-label="Modifica nome scaffale"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                )}

                {onAddShelf && (
                  <button
                    type="button"
                    onClick={() => onAddShelf()}
                    className="text-xs font-semibold text-slate-300 hover:text-amber-300 px-2.5 py-1.5 rounded-xl border border-slate-700 hover:border-amber-500/50 bg-slate-950/80 transition-colors flex items-center gap-1.5 cursor-pointer shadow-sm active:scale-95"
                    title="Aggiungi una nuova libreria o scaffale Kallax"
                  >
                    <Plus className="w-3.5 h-3.5 text-amber-400" />
                    <span>Nuovo scaffale</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right: 2D/3D View Switch + Clear Shelves + Dedicated Shelf Menu */}
        <div className="flex flex-wrap items-center gap-2">
          {/* 2D / 3D Segmented Switch */}
          <div className="flex items-center bg-slate-950 p-1 rounded-xl border border-slate-800 shadow-sm">
            <button
              type="button"
              onClick={() => {
                if (viewMode !== '2d') onToggleViewMode();
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer ${
                viewMode === '2d'
                  ? 'bg-amber-500 text-slate-950 font-bold shadow-md'
                  : 'text-slate-400 hover:text-white hover:bg-slate-900'
              }`}
              title="Vista 2D: Griglia ortografica per ordinare, misurare e posizionare"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Vista 2D</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (viewMode !== '3d') onToggleViewMode();
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer ${
                viewMode === '3d'
                  ? 'bg-amber-500 text-slate-950 font-bold shadow-md'
                  : 'text-slate-400 hover:text-white hover:bg-slate-900'
              }`}
              title="Vista 3D: Modello tridimensionale interattivo a 360°"
            >
              <BoxIcon className="w-3.5 h-3.5" />
              <span>Vista 3D</span>
            </button>
          </div>

          {/* Empty Shelves (keeps library intact) */}
          {onClearAllShelves && (
            <button
              type="button"
              onClick={() => setIsConfirmClearShelvesOpen(true)}
              disabled={totalPlacedCount === 0}
              className="px-3 py-1.5 rounded-xl bg-slate-950 hover:bg-sky-950/50 border border-slate-800 hover:border-sky-500/50 text-slate-200 hover:text-sky-300 text-xs font-semibold transition-all flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-slate-950 disabled:hover:border-slate-800 disabled:hover:text-slate-200"
              title={
                totalPlacedCount > 0
                  ? 'Svuota gli scaffali mantenendo tutti i giochi nella libreria'
                  : 'Gli scaffali sono già vuoti'
              }
            >
              <PackageOpen className="w-3.5 h-3.5 text-sky-400" />
              <span>Svuota scaffali</span>
            </button>
          )}

          {/* Dedicated Shelf Menu Button */}
          <button
            onClick={onOpenShelfMenu}
            className="px-3.5 py-1.5 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 hover:border-amber-500/50 text-slate-200 hover:text-amber-300 text-xs font-semibold transition-all flex items-center gap-2 shadow-sm cursor-pointer"
            title="Apri menu scaffale: capienza, volume, formato vani e impostazioni"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400" />
            <span>Menu Scaffale</span>
          </button>
        </div>
      </div>

      {/* Interactive Quick Transfer Bar when a box is selected */}
      {selectedPlaced && selectedGame && (
        <div className="p-3 sm:p-3.5 bg-slate-900 border-2 border-amber-500/80 rounded-xl flex flex-col gap-3 shadow-xl animate-in fade-in slide-in-from-top-1 w-full overflow-hidden">
          {/* Row 1: Box Icon + Full-Width Horizontal Game Name + Close Button */}
          <div className="flex items-start justify-between gap-2.5">
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              {(() => {
                const selectedCover = resolveBoxCoverUrl(selectedGame);
                const useCover = shouldShowBoxCoverImage(effectiveShowBoxColors, selectedCover);
                return (
                  <div
                    className="w-9 h-9 rounded-lg flex items-center justify-center font-bold text-white text-xs shrink-0 shadow mt-0.5 relative overflow-hidden border border-white/15"
                    style={{ backgroundColor: selectedGame.color || '#3B82F6' }}
                  >
                    <BoxIcon className="w-5 h-5 drop-shadow" />
                    {useCover && selectedCover && (
                      <img
                        src={selectedCover}
                        alt={selectedGame.name}
                        className="absolute inset-0 w-full h-full object-cover"
                        onError={(e) => {
                          (e.target as HTMLElement).style.display = 'none';
                        }}
                      />
                    )}
                  </div>
                );
              })()}
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-bold text-white leading-snug break-words">
                  {selectedGame.name}
                </h3>
                <div className="flex items-center gap-1.5 flex-wrap mt-1">
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 font-semibold whitespace-nowrap">
                    Vano attuale: [{selectedPlaced.cubeRow + 1},{selectedPlaced.cubeCol + 1}]
                  </span>
                </div>
              </div>
            </div>
            <button
              onClick={() => onSelectBox(null)}
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white transition-colors shrink-0 cursor-pointer"
              title="Deseleziona scatola"
              aria-label="Deseleziona scatola"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Row 2: Rotate + Stacked Orientation Options (one below the other on mobile) */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-slate-950/90 p-2.5 rounded-xl border border-slate-800">
            <div className="flex items-center justify-between sm:justify-start gap-2">
              <span className="text-[11px] text-slate-300 font-semibold">Orientamento:</span>
              <button
                onClick={(e) => onRotateBox(selectedPlaced.id, e)}
                className="px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 transition-all flex items-center justify-center gap-1.5 text-xs font-bold shadow cursor-pointer active:scale-95 shrink-0"
                title={`Ruota 90° (${selectedPlaced.rotation90}°)`}
                aria-label={`Ruota ${selectedGame.name} di 90 gradi`}
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span>Ruota 90°</span>
              </button>
            </div>

            {/* Orientation Options: stacked one under another on mobile, horizontal on sm+ */}
            <div className="flex flex-col sm:flex-row gap-1.5 w-full sm:w-auto">
              <button
                onClick={(e) => onSetOrientation ? onSetOrientation(selectedPlaced.id, 'vertical', e) : onToggleOrientation?.(selectedPlaced.id, e)}
                className={`w-full sm:w-auto px-2.5 py-1.5 rounded-lg text-xs transition-colors flex items-center justify-start sm:justify-center gap-1.5 font-medium cursor-pointer border ${
                  selectedPlaced.orientation === 'vertical'
                    ? 'bg-amber-500 text-slate-950 border-amber-400 font-bold shadow-sm'
                    : 'bg-slate-900/90 text-slate-300 border-slate-800 hover:text-white hover:bg-slate-800'
                }`}
                title="In costa (verticale - tipo libro)"
              >
                <MoveVertical className="w-3.5 h-3.5 shrink-0" />
                <span>In costa</span>
              </button>
              <button
                onClick={(e) => onSetOrientation ? onSetOrientation(selectedPlaced.id, 'horizontal', e) : onToggleOrientation?.(selectedPlaced.id, e)}
                className={`w-full sm:w-auto px-2.5 py-1.5 rounded-lg text-xs transition-colors flex items-center justify-start sm:justify-center gap-1.5 font-medium cursor-pointer border ${
                  selectedPlaced.orientation === 'horizontal'
                    ? 'bg-amber-500 text-slate-950 border-amber-400 font-bold shadow-sm'
                    : 'bg-slate-900/90 text-slate-300 border-slate-800 hover:text-white hover:bg-slate-800'
                }`}
                title="In pila (orizzontale - una sopra l'altra)"
              >
                <Layers className="w-3.5 h-3.5 shrink-0" />
                <span>In pila</span>
              </button>
              <button
                onClick={(e) => onSetOrientation ? onSetOrientation(selectedPlaced.id, 'frontal', e) : onToggleOrientation?.(selectedPlaced.id, e)}
                className={`w-full sm:w-auto px-2.5 py-1.5 rounded-lg text-xs transition-colors flex items-center justify-start sm:justify-center gap-1.5 font-medium cursor-pointer border ${
                  selectedPlaced.orientation === 'frontal'
                    ? 'bg-amber-500 text-slate-950 border-amber-400 font-bold shadow-sm'
                    : 'bg-slate-900/90 text-slate-300 border-slate-800 hover:text-white hover:bg-slate-800'
                }`}
                title="Frontale (copertina a vista)"
              >
                <Eye className="w-3.5 h-3.5 shrink-0" />
                <span>Frontale</span>
              </button>
            </div>
          </div>

          {/* Row 3: Quick Transfer Grid */}
          <div className="flex flex-col gap-1.5">
            <p className="text-xs text-slate-300 flex items-center gap-1.5">
              <ArrowRightLeft className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span>Tocca un vano per trasferire:</span>
            </p>
            <div className="flex items-center gap-1.5 flex-wrap">
              {Array.from({ length: config.rows }).map((_, r) =>
                Array.from({ length: config.cols }).map((_, c) => {
                  const isCurrent = r === selectedPlaced.cubeRow && c === selectedPlaced.cubeCol;
                  const targetCubeBoxes = placedBoxes.filter(
                    (p) => p.cubeRow === r && p.cubeCol === c && p.id !== selectedPlaced.id
                  );
                  let fit = canGameFitInCube(
                    config.cubeWidth,
                    config.cubeHeight,
                    config.cubeDepth,
                    targetCubeBoxes,
                    selectedGame,
                    gamesMap,
                    selectedPlaced.orientation,
                    selectedPlaced.rotation90
                  );
                  if (!fit.canFit) {
                    fit = canGameFitInCube(
                      config.cubeWidth,
                      config.cubeHeight,
                      config.cubeDepth,
                      targetCubeBoxes,
                      selectedGame,
                      gamesMap
                    );
                  }
                  const isDisabled = !isCurrent && !fit.canFit;

                  return (
                    <button
                      key={`transfer-to-${r}-${c}`}
                      disabled={isDisabled}
                      onClick={() => {
                        if (onMoveBoxToCube) {
                          onMoveBoxToCube(selectedPlaced.id, r, c);
                        }
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-mono font-bold transition-all flex items-center gap-1.5 ${
                        isCurrent
                          ? 'bg-emerald-950/60 text-emerald-300 border border-emerald-500/60 hover:bg-emerald-900/50 cursor-pointer shadow-sm ring-1 ring-emerald-500/30'
                          : !fit.canFit
                          ? 'bg-red-950/40 text-red-400/60 border border-red-900/40 cursor-not-allowed'
                          : 'bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-md active:scale-95 cursor-pointer'
                      }`}
                      title={
                        isCurrent
                          ? `Vano attuale [${r + 1},${c + 1}] — "${selectedGame.name}" si trova già qui`
                          : !fit.canFit
                          ? `Non entra: ${fit.reason}`
                          : `Trasferisci nel vano [${r + 1},${c + 1}]`
                      }
                    >
                      <span>Vano {r + 1},{c + 1}</span>
                      {isCurrent ? (
                        <span className="text-[9px] text-emerald-400 font-sans font-semibold">Attuale</span>
                      ) : !fit.canFit ? (
                        <span className="text-[9px] text-red-400/80 font-normal">Pieno</span>
                      ) : null}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Shelf Display: Real Interactive 3D Model OR 2D Interactive Grid */}
      {viewMode === '3d' ? (
        <div className="w-full flex justify-center pb-2">
          <Kallax3DScene
            config={config}
            placedBoxes={placedBoxes}
            shelves={shelves}
            activeShelfId={activeShelfId}
            onSelectShelf={onSelectShelf}
            onAddShelf={onAddShelf}
            onUpdateShelvesLayout={onUpdateShelvesLayout}
            gamesMap={gamesMap}
            selectedBoxId={selectedBoxId}
            onSelectBox={onSelectBox}
            onOpenCubeDetail={onOpenCubeDetail}
            onRotateBox={(placedId, e, shelfId) => onRotateBox(placedId, e, shelfId)}
            showBoxColors={effectiveShowBoxColors}
            onToggleBoxColors={handleToggleBoxColors}
          />
        </div>
      ) : (
        <div className="w-full flex flex-col gap-2">
          {/* 2D Zoom & Fit Controls Bar (+ / - buttons + pinch hint) */}
          <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-slate-900/90 border border-slate-800 shadow-sm">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-[11px] font-mono font-semibold text-slate-300 whitespace-nowrap">
                {config.rows}×{config.cols}
              </span>
              <span className="text-[10px] text-slate-400 truncate sm:hidden">
                2 dita per zoomare
              </span>
              <span className="hidden sm:inline text-[11px] text-slate-400">
                Zoom visuale Kallax
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {/* Eye Toggle Button for Box Orientation Symbols */}
              <button
                type="button"
                onClick={() => setShowOrientationSymbols((prev) => !prev)}
                aria-pressed={showOrientationSymbols}
                aria-label={
                  showOrientationSymbols
                    ? 'Nascondi simboli orientamento scatole'
                    : 'Mostra simboli orientamento scatole'
                }
                title={
                  showOrientationSymbols
                    ? 'Nascondi simboli orientamento sulle scatole'
                    : 'Mostra simboli orientamento sulle scatole'
                }
                className={`w-8 h-8 sm:w-9 sm:h-9 rounded-xl border flex items-center justify-center transition-all cursor-pointer active:scale-95 ${
                  showOrientationSymbols
                    ? 'bg-amber-500/20 border-amber-500/60 text-amber-300 hover:bg-amber-500/30'
                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white hover:bg-slate-900'
                }`}
              >
                {showOrientationSymbols ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
              </button>

              {/* Palette Toggle Button for Box Colors vs Online Cover Images */}
              <button
                type="button"
                onClick={handleToggleBoxColors}
                aria-pressed={effectiveShowBoxColors}
                aria-label={
                  effectiveShowBoxColors
                    ? 'Disattiva colori scatole'
                    : 'Attiva colori scatole'
                }
                title={
                  effectiveShowBoxColors
                    ? 'Colori scatole attivi · Tocca per mostrare le immagini online'
                    : 'Immagini scatole attive · Tocca per attivare i colori delle scatole'
                }
                className={`w-8 h-8 sm:w-9 sm:h-9 rounded-xl border flex items-center justify-center transition-all cursor-pointer active:scale-95 ${
                  effectiveShowBoxColors
                    ? 'bg-amber-500/20 border-amber-500/60 text-amber-300 hover:bg-amber-500/30'
                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white hover:bg-slate-900'
                }`}
              >
                <Palette className="w-4 h-4" />
              </button>

              <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800 shrink-0">
                <button
                  type="button"
                  onClick={() => handleButtonZoom('out')}
                  disabled={userZoom <= MIN_SHELF_ZOOM}
                  className="w-8 h-7 rounded-lg bg-slate-900 hover:bg-slate-800 active:scale-95 text-slate-200 hover:text-amber-300 border border-slate-800 flex items-center justify-center transition-all cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                  title="Rimpicciolisci visuale (-)"
                  aria-label="Rimpicciolisci visuale"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => handleButtonZoom('reset')}
                  className={`px-2.5 h-7 rounded-lg text-[11px] font-mono font-bold transition-all flex items-center gap-1 cursor-pointer ${
                    userZoom === 1
                      ? 'text-slate-300 bg-slate-900/50'
                      : 'text-amber-300 bg-amber-500/15 border border-amber-500/40 hover:bg-amber-500/25'
                  }`}
                  title="Ripristina zoom adattato allo schermo (100%)"
                  aria-label="Adatta visuale allo schermo"
                >
                  <span>{Math.round(userZoom * 100)}%</span>
                  {userZoom !== 1 && <RotateCcw className="w-3 h-3" />}
                </button>

                <button
                  type="button"
                  onClick={() => handleButtonZoom('in')}
                  disabled={userZoom >= MAX_SHELF_ZOOM}
                  className="w-8 h-7 rounded-lg bg-slate-900 hover:bg-slate-800 active:scale-95 text-slate-200 hover:text-amber-300 border border-slate-800 flex items-center justify-center transition-all cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                  title="Ingrandisci visuale (+)"
                  aria-label="Ingrandisci visuale"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Responsive Auto-Fit + Pinch/Button Zoomable Kallax Viewport */}
          <div
            ref={viewportRef}
            data-testid="shelf-2d-viewport"
            className="w-full max-w-full overflow-auto pb-3 rounded-xl touch-pan-x touch-pan-y"
            style={{
              maxHeight: userZoom > 1 ? '75vh' : undefined,
            }}
          >
            {/* Exact scaled layout box so scrollbars & height match visual scale with zero horizontal page overflow */}
            <div
              className="mx-auto relative shrink-0"
              style={{
                width: `${scaledWidth}px`,
                height: `${scaledHeight}px`,
              }}
            >
              {/* Physical IKEA Kallax Shelf Frame */}
              <div
                ref={shelfFrameRef}
                data-testid="shelf-2d-frame"
                className={`absolute top-0 left-0 isolate p-2 sm:p-3.5 rounded-xl sm:rounded-2xl ${frameStyle.frameBg} ${frameStyle.borderColor} border-[6px] sm:border-[12px] shadow-2xl`}
                style={{
                  width: `${naturalShelfWidth}px`,
                  transform: `scale(${effectiveScale})`,
                  transformOrigin: 'top left',
                  boxShadow: '0 10px 25px -5px rgba(0,0,0,0.6)',
                }}
              >
                {/* Kallax Grid with Realistic Dividers */}
                <div
                  className={`grid gap-1.5 sm:gap-2.5 ${frameStyle.dividerBg} rounded-lg p-0.5`}
                  style={{
                    gridTemplateColumns: `repeat(${config.cols}, minmax(0, 1fr))`,
                  }}
                >
                  {Array.from({ length: config.rows }).map((_, r) =>
                    Array.from({ length: config.cols }).map((_, c) => {
                      const cubeBoxes = placedBoxes
                        .filter((p) => p.cubeRow === r && p.cubeCol === c)
                        .sort((a, b) => a.order - b.order);

                      const cubeKey = `${r}-${c}`;
                      const isUnlocked = unlockedCubeKeys.has(cubeKey);
                      const isDimmed = unlockedCubeKeys.size > 0 && !isUnlocked;

                      return (
                        <KallaxCubeView
                          key={`${r}-${c}`}
                          row={r}
                          col={c}
                          config={config}
                          placedBoxes={cubeBoxes}
                          allPlacedBoxes={placedBoxes}
                          gamesMap={gamesMap}
                          selectedBoxId={selectedBoxId}
                          onSelectBox={onSelectBox}
                          onOpenCubeDetail={onOpenCubeDetail}
                          onRotateBox={onRotateBox}
                          onToggleOrientation={onToggleOrientation}
                          onSetOrientation={onSetOrientation}
                          onAutoOptimizeCube={onAutoOptimizeCube}
                          onDropGame={onDropGame}
                          onMoveBoxToCube={onMoveBoxToCube}
                          onUpdatePlacement={onUpdatePlacement}
                          onReorderBoxes={onReorderBoxes}
                          onShowToast={onShowToast}
                          isFreeSortUnlocked={isUnlocked}
                          isDimmed={isDimmed}
                          onSetFreeSortUnlocked={(unlocked) => handleSetCubeUnlocked(r, c, unlocked)}
                          isPointerDropTarget={pointerTargetCube?.row === r && pointerTargetCube?.col === c}
                          pointerDropCanFit={pointerTargetCube?.canFit ?? true}
                          onHoverTargetCube={setPointerTargetCube}
                          isPinching={isPinching}
                          suppressTapAfterPinchRef={suppressTapAfterPinchRef}
                          showOrientationSymbols={showOrientationSymbols}
                          showBoxColors={effectiveShowBoxColors}
                          viewMode={viewMode}
                        />
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Helpful Quick Tips Footer */}
      <div className="p-3 rounded-xl bg-slate-900/50 border border-slate-800/60 text-xs text-slate-400 flex flex-wrap items-center justify-between gap-2">
        {viewMode === '3d' ? (
          <div className="flex items-center gap-2">
            <Eye className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span>
              <strong>Vista 3D Reale:</strong> Trascina col mouse per ruotare lo scaffale a 360°, usa la rotellina per zoomare e clicca su qualsiasi scatola per vederne dettagli e orientamento.
            </span>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <RotateCw className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span>
              <strong>Vista 2D Griglia:</strong> Trascina le scatole per disporle, usa il lucchetto per la modalità libera con sovrapposizione e tocca il pulsante circolare per ruotarle a 90°.
            </span>
          </div>
        )}
        <div className="flex items-center gap-2 text-[11px] text-slate-400 font-mono">
          <span>Interno vano Kallax: 33.5 × 33.5 × 39 cm</span>
        </div>
      </div>

      {/* Modal Conferma Svuota Scaffali (Libreria intatta) */}
      {isConfirmClearShelvesOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="clear-shelves-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-150"
        >
          <div className="bg-slate-900 border border-sky-500/40 rounded-2xl w-full max-w-sm p-5 shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-sky-500/20 text-sky-400 flex items-center justify-center shrink-0">
                <PackageOpen className="w-5 h-5" />
              </div>
              <div>
                <h3 id="clear-shelves-title" className="text-sm font-bold text-white">
                  Svuota Scaffali
                </h3>
                <p className="text-xs text-sky-300 font-semibold">
                  La libreria giochi rimane intatta
                </p>
              </div>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Vuoi togliere tutti i <strong className="text-white">{totalPlacedCount} {totalPlacedCount === 1 ? 'gioco posizionato' : 'giochi posizionati'}</strong> {shelves && shelves.length > 1 ? `da tutti i ${shelves.length} scaffali` : 'dallo scaffale'}? Torneranno subito nella sezione <strong className="text-amber-300">Da Posizionare</strong> della libreria senza eliminare nulla.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsConfirmClearShelvesOpen(false)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-300 hover:bg-slate-800 transition-colors cursor-pointer"
              >
                Annulla
              </button>
              <button
                type="button"
                onClick={() => {
                  onClearAllShelves?.();
                  setUnlockedCubeKeys(new Set());
                  setIsConfirmClearShelvesOpen(false);
                }}
                className="px-3 py-1.5 rounded-lg text-xs font-bold bg-sky-500 hover:bg-sky-400 text-slate-950 transition-colors flex items-center gap-1.5 shadow-md shadow-sky-500/20 cursor-pointer active:scale-95"
              >
                <PackageOpen className="w-3.5 h-3.5" />
                <span>Conferma svuotamento</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

