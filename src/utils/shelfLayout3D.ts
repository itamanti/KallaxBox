import { KallaxConfig, ShelfUnit } from '../types/kallax';

export const KALLAX_OUTER_THICKNESS_CM = 3.8;
export const KALLAX_INNER_THICKNESS_CM = 1.6;
export const DEFAULT_SHELF_GAP_CM = 8;
const EPS = 0.05;
const MIN_SUPPORT_OVERLAP_CM = 4;

export interface ShelfPhysicalSize {
  width: number;
  height: number;
  depth: number;
}

export interface ResolvedShelfLayout {
  shelf: ShelfUnit;
  size: ShelfPhysicalSize;
  posX: number; // Center X in cm
  posY: number; // Bottom Y in cm (0 = floor)
  posZ: number; // Center Z in cm
}

export interface MultiShelfBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  centerX: number;
  centerY: number;
  centerZ: number;
  width: number;
  height: number;
  depth: number;
}

export interface MoveShelfResult {
  shelves: ShelfUnit[];
  layouts: ResolvedShelfLayout[];
  movedLayout: ResolvedShelfLayout | null;
  stackedOnShelfId: string | null;
  isStacked: boolean;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function getShelfPhysicalSize(config: KallaxConfig): ShelfPhysicalSize {
  const rows = Math.max(1, Math.round(config.rows || 1));
  const cols = Math.max(1, Math.round(config.cols || 1));
  const cubeW = config.cubeWidth > 0 ? config.cubeWidth : 33.5;
  const cubeH = config.cubeHeight > 0 ? config.cubeHeight : 33.5;
  const cubeD = config.cubeDepth > 0 ? config.cubeDepth : 39.0;

  return {
    width: round2(cols * cubeW + (cols - 1) * KALLAX_INNER_THICKNESS_CM + 2 * KALLAX_OUTER_THICKNESS_CM),
    height: round2(rows * cubeH + (rows - 1) * KALLAX_INNER_THICKNESS_CM + 2 * KALLAX_OUTER_THICKNESS_CM),
    depth: round2(cubeD),
  };
}

function hasSavedPosition(shelf: ShelfUnit): boolean {
  return (
    typeof shelf.posX === 'number' &&
    Number.isFinite(shelf.posX) &&
    typeof shelf.posY === 'number' &&
    Number.isFinite(shelf.posY) &&
    shelf.posY >= 0
  );
}

function horizontalOverlap(x1: number, w1: number, x2: number, w2: number): number {
  return Math.min(x1 + w1 / 2, x2 + w2 / 2) - Math.max(x1 - w1 / 2, x2 - w2 / 2);
}

function boxesOverlap2D(
  a: { posX: number; posY: number; size: ShelfPhysicalSize },
  b: { posX: number; posY: number; size: ShelfPhysicalSize }
): boolean {
  const overlapX = horizontalOverlap(a.posX, a.size.width, b.posX, b.size.width);
  if (overlapX <= EPS) return false;
  const overlapY =
    Math.min(a.posY + a.size.height, b.posY + b.size.height) - Math.max(a.posY, b.posY);
  return overlapY > EPS;
}

function findNearestFreeFloorX(
  preferredX: number,
  width: number,
  height: number,
  others: ResolvedShelfLayout[]
): number {
  const candidateBox = (x: number) => ({
    posX: x,
    posY: 0,
    size: { width, height, depth: 39 },
  });

  if (!others.some((o) => boxesOverlap2D(candidateBox(preferredX), o))) {
    return round2(preferredX);
  }

  const candidates: number[] = [];
  for (const o of others) {
    candidates.push(o.posX - o.size.width / 2 - width / 2 - DEFAULT_SHELF_GAP_CM);
    candidates.push(o.posX + o.size.width / 2 + width / 2 + DEFAULT_SHELF_GAP_CM);
    candidates.push(o.posX - o.size.width / 2 - width / 2);
    candidates.push(o.posX + o.size.width / 2 + width / 2);
  }

  candidates.sort((a, b) => Math.abs(a - preferredX) - Math.abs(b - preferredX));
  for (const c of candidates) {
    if (!others.some((o) => boxesOverlap2D(candidateBox(c), o))) {
      return round2(c);
    }
  }

  const maxRight = others.reduce(
    (max, o) => Math.max(max, o.posX + o.size.width / 2),
    0
  );
  return round2(maxRight + DEFAULT_SHELF_GAP_CM + width / 2);
}

/**
 * Ensures no shelf floats mid-air and no two shelves intersect.
 * Lower shelves stay grounded first; any upper shelf missing support settles down cleanly.
 */
function settleAndGroundLayouts(items: ResolvedShelfLayout[]): ResolvedShelfLayout[] {
  const sorted = [...items].sort((a, b) => a.posY - b.posY);
  const settled: ResolvedShelfLayout[] = [];

  for (const item of sorted) {
    let x = round2(item.posX);
    let y = Math.max(0, round2(item.posY));

    // Drop onto highest valid supporting surface underneath (or floor y = 0)
    let highestSupportY = 0;
    for (const below of settled) {
      const topY = round2(below.posY + below.size.height);
      const overlapX = horizontalOverlap(x, item.size.width, below.posX, below.size.width);
      if (overlapX >= Math.min(MIN_SUPPORT_OVERLAP_CM, item.size.width * 0.3, below.size.width * 0.3)) {
        if (topY <= y + 1.5 && topY > highestSupportY) {
          highestSupportY = topY;
        }
      }
    }
    y = highestSupportY;

    // Resolve any residual 2D overlap against already settled items
    for (let pass = 0; pass < 10; pass++) {
      const colliding = settled.find((other) =>
        boxesOverlap2D({ posX: x, posY: y, size: item.size }, other)
      );
      if (!colliding) break;
      const collidingTop = round2(colliding.posY + colliding.size.height);
      if (y >= colliding.posY + colliding.size.height * 0.4) {
        y = collidingTop;
      } else {
        x = findNearestFreeFloorX(x, item.size.width, item.size.height, settled);
        y = 0;
        break;
      }
    }

    settled.push({
      ...item,
      posX: round2(x),
      posY: round2(y),
      posZ: round2(item.posZ),
    });
  }

  // Re-map in original order
  const byId = new Map(settled.map((s) => [s.shelf.id, s]));
  return items.map((orig) => byId.get(orig.shelf.id) || orig);
}

/**
 * Computes concrete 3D room coordinates for every shelf.
 * Shelves without saved positions are placed side-by-side on the floor without overlap.
 */
export function resolveShelfPositions(shelves: ShelfUnit[]): ResolvedShelfLayout[] {
  if (shelves.length === 0) return [];

  const withSaved = shelves.filter(hasSavedPosition);
  const withoutSaved = shelves.filter((s) => !hasSavedPosition(s));

  const resolvedMap = new Map<string, ResolvedShelfLayout>();

  if (withSaved.length === 0) {
    // Center all shelves side-by-side around X = 0
    const sizes = shelves.map((s) => getShelfPhysicalSize(s.config));
    const totalWidth =
      sizes.reduce((sum, sz) => sum + sz.width, 0) +
      Math.max(0, shelves.length - 1) * DEFAULT_SHELF_GAP_CM;

    let cursorX = -totalWidth / 2;
    shelves.forEach((shelf, idx) => {
      const size = sizes[idx];
      const posX = round2(cursorX + size.width / 2);
      cursorX += size.width + DEFAULT_SHELF_GAP_CM;
      resolvedMap.set(shelf.id, {
        shelf,
        size,
        posX,
        posY: 0,
        posZ: typeof shelf.posZ === 'number' && Number.isFinite(shelf.posZ) ? round2(shelf.posZ) : 0,
      });
    });

    return shelves.map((s) => resolvedMap.get(s.id)!);
  }

  // Keep saved positions and ground them safely
  const savedLayouts: ResolvedShelfLayout[] = withSaved.map((shelf) => ({
    shelf,
    size: getShelfPhysicalSize(shelf.config),
    posX: round2(shelf.posX!),
    posY: Math.max(0, round2(shelf.posY!)),
    posZ: typeof shelf.posZ === 'number' && Number.isFinite(shelf.posZ) ? round2(shelf.posZ) : 0,
  }));
  const groundedSaved = settleAndGroundLayouts(savedLayouts);
  for (const item of groundedSaved) {
    resolvedMap.set(item.shelf.id, item);
  }

  // Place newly added shelves cleanly to the right of existing shelves
  const placedList = [...groundedSaved];
  for (const shelf of withoutSaved) {
    const size = getShelfPhysicalSize(shelf.config);
    const maxRight = placedList.reduce(
      (max, item) => Math.max(max, item.posX + item.size.width / 2),
      0
    );
    const posX =
      placedList.length === 0 ? 0 : round2(maxRight + DEFAULT_SHELF_GAP_CM + size.width / 2);
    const layout: ResolvedShelfLayout = {
      shelf,
      size,
      posX,
      posY: 0,
      posZ: typeof shelf.posZ === 'number' && Number.isFinite(shelf.posZ) ? round2(shelf.posZ) : 0,
    };
    placedList.push(layout);
    resolvedMap.set(shelf.id, layout);
  }

  return shelves.map((s) => resolvedMap.get(s.id)!);
}

/**
 * Applies resolved (posX, posY, posZ) coordinates onto ShelfUnit objects.
 */
export function applyShelfLayouts(
  shelves: ShelfUnit[],
  layouts: ResolvedShelfLayout[]
): ShelfUnit[] {
  const map = new Map(layouts.map((l) => [l.shelf.id, l]));
  return shelves.map((s) => {
    const layout = map.get(s.id);
    if (!layout) return s;
    return {
      ...s,
      posX: layout.posX,
      posY: layout.posY,
      posZ: layout.posZ,
    };
  });
}

/**
 * Resets all shelves to a clean, centered side-by-side floor arrangement.
 */
export function resetShelfPositionsLayout(shelves: ShelfUnit[]): ShelfUnit[] {
  const cleared = shelves.map((s) => ({
    ...s,
    posX: undefined,
    posY: undefined,
    posZ: 0,
  }));
  const resolved = resolveShelfPositions(cleared);
  return applyShelfLayouts(shelves, resolved);
}

/**
 * Moves a shelf toward (targetX, targetY) in the 3D room wall plane,
 * magnetically snapping either side-by-side on the floor or stacked flush on top of another shelf.
 */
export function moveAndSnapShelf3D(
  shelves: ShelfUnit[],
  shelfId: string,
  targetX: number,
  targetY: number,
  options?: {
    snapMarginCm?: number;
  }
): MoveShelfResult {
  const currentLayouts = resolveShelfPositions(shelves);
  const movingCurr = currentLayouts.find((l) => l.shelf.id === shelfId);
  if (!movingCurr) {
    return {
      shelves,
      layouts: currentLayouts,
      movedLayout: null,
      stackedOnShelfId: null,
      isStacked: false,
    };
  }

  const snapMargin = options?.snapMarginCm ?? 12;
  const rawOthers = currentLayouts.filter((l) => l.shelf.id !== shelfId);
  // Settle others first so anything that was stacked on the moving shelf grounds cleanly
  const others = settleAndGroundLayouts(rawOthers);

  let candX = round2(targetX);
  let candY = Math.max(0, round2(targetY));
  let stackedOn: ResolvedShelfLayout | null = null;

  // 1. Check stacking candidates (another shelf whose top is near or below targetY with horizontal overlap)
  const stackCandidates: Array<{ target: ResolvedShelfLayout; topY: number; overlap: number }> = [];
  for (const b of others) {
    const bTop = round2(b.posY + b.size.height);
    const overlapX = horizontalOverlap(targetX, movingCurr.size.width, b.posX, b.size.width);
    const minRequiredOverlap = Math.min(movingCurr.size.width, b.size.width) * 0.25;
    if (overlapX >= minRequiredOverlap || Math.abs(targetX - b.posX) <= (b.size.width + movingCurr.size.width) * 0.35) {
      if (targetY >= b.posY + b.size.height * 0.4 || Math.abs(targetY - bTop) <= snapMargin + 4) {
        stackCandidates.push({ target: b, topY: bTop, overlap: overlapX });
      }
    }
  }

  if (stackCandidates.length > 0) {
    // Pick the candidate whose topY is closest to targetY (prefer highest valid top when dragging above)
    stackCandidates.sort((a, b) => {
      const distA = Math.abs(a.topY - targetY);
      const distB = Math.abs(b.topY - targetY);
      if (Math.abs(distA - distB) > 4) return distA - distB;
      return b.topY - a.topY;
    });
    const best = stackCandidates[0];
    stackedOn = best.target;
    candY = best.topY;

    // Magnetic X alignment (center, flush left, flush right)
    const targetLeftAlignX = round2(best.target.posX - best.target.size.width / 2 + movingCurr.size.width / 2);
    const targetRightAlignX = round2(best.target.posX + best.target.size.width / 2 - movingCurr.size.width / 2);
    if (Math.abs(targetX - best.target.posX) <= snapMargin) {
      candX = best.target.posX;
    } else if (Math.abs(targetX - targetLeftAlignX) <= snapMargin * 0.75) {
      candX = targetLeftAlignX;
    } else if (Math.abs(targetX - targetRightAlignX) <= snapMargin * 0.75) {
      candX = targetRightAlignX;
    }
  } else {
    // 2. Floor placement & side-by-side magnetic snap
    if (candY <= snapMargin + 4) {
      candY = 0;
    }
    for (const b of others) {
      if (Math.abs(b.posY - candY) > 6) continue;
      const snapLeftX = round2(b.posX - b.size.width / 2 - movingCurr.size.width / 2);
      const snapRightX = round2(b.posX + b.size.width / 2 + movingCurr.size.width / 2);
      const snapLeftGapX = round2(snapLeftX - DEFAULT_SHELF_GAP_CM);
      const snapRightGapX = round2(snapRightX + DEFAULT_SHELF_GAP_CM);

      const sideChoices = [snapLeftX, snapRightX, snapLeftGapX, snapRightGapX];
      const closest = sideChoices.reduce((bestVal, curVal) =>
        Math.abs(curVal - candX) < Math.abs(bestVal - candX) ? curVal : bestVal
      );
      if (Math.abs(closest - candX) <= snapMargin * 0.85) {
        candX = closest;
        break;
      }
    }
  }

  // 3. Strict 2D collision resolution against all other shelves
  for (let pass = 0; pass < 12; pass++) {
    const hit = others.find((b) =>
      boxesOverlap2D({ posX: candX, posY: candY, size: movingCurr.size }, b)
    );
    if (!hit) break;

    const hitTop = round2(hit.posY + hit.size.height);
    if (targetY >= hit.posY + hit.size.height * 0.4) {
      candY = hitTop;
      stackedOn = hit;
    } else {
      const leftSideX = round2(hit.posX - hit.size.width / 2 - movingCurr.size.width / 2);
      const rightSideX = round2(hit.posX + hit.size.width / 2 + movingCurr.size.width / 2);
      candX = Math.abs(candX - leftSideX) <= Math.abs(candX - rightSideX) ? leftSideX : rightSideX;
    }
  }

  // 4. Grounding check: if candY > 0, verify physical support underneath; otherwise drop to highest valid support
  if (candY > EPS) {
    let supportY = 0;
    let supportTarget: ResolvedShelfLayout | null = null;
    for (const b of others) {
      const bTop = round2(b.posY + b.size.height);
      const overlapX = horizontalOverlap(candX, movingCurr.size.width, b.posX, b.size.width);
      if (overlapX >= Math.min(MIN_SUPPORT_OVERLAP_CM, movingCurr.size.width * 0.25, b.size.width * 0.25)) {
        if (bTop <= candY + 0.5 && bTop >= supportY) {
          supportY = bTop;
          supportTarget = b;
        }
      }
    }
    candY = supportY;
    stackedOn = supportY > EPS ? supportTarget : null;
  }

  // Final overlap guard (if lowering onto floor collided, slide to nearest free floor X)
  if (others.some((b) => boxesOverlap2D({ posX: candX, posY: candY, size: movingCurr.size }, b))) {
    candX = findNearestFreeFloorX(candX, movingCurr.size.width, movingCurr.size.height, others);
    candY = 0;
    stackedOn = null;
  }

  const movedLayout: ResolvedShelfLayout = {
    ...movingCurr,
    posX: round2(candX),
    posY: round2(candY),
  };

  const combined = [...others, movedLayout];
  const byId = new Map(combined.map((l) => [l.shelf.id, l]));
  const orderedLayouts = shelves.map((s) => byId.get(s.id)!);

  return {
    shelves: applyShelfLayouts(shelves, orderedLayouts),
    layouts: orderedLayouts,
    movedLayout,
    stackedOnShelfId: stackedOn?.shelf.id ?? null,
    isStacked: movedLayout.posY > EPS,
  };
}

/**
 * One-click helper: stacks sourceShelfId flush on top of targetShelfId (or the top of targetShelfId's stack).
 */
export function stackShelfOnTop(
  shelves: ShelfUnit[],
  sourceShelfId: string,
  targetShelfId: string
): MoveShelfResult {
  if (sourceShelfId === targetShelfId) {
    const layouts = resolveShelfPositions(shelves);
    return {
      shelves,
      layouts,
      movedLayout: layouts.find((l) => l.shelf.id === sourceShelfId) || null,
      stackedOnShelfId: null,
      isStacked: false,
    };
  }

  const current = resolveShelfPositions(shelves);
  const withoutSource = settleAndGroundLayouts(current.filter((l) => l.shelf.id !== sourceShelfId));
  const target = withoutSource.find((l) => l.shelf.id === targetShelfId);
  if (!target) {
    return {
      shelves,
      layouts: current,
      movedLayout: null,
      stackedOnShelfId: null,
      isStacked: false,
    };
  }

  // Find the top-most shelf already sitting directly above target's X span
  let stackTopY = round2(target.posY + target.size.height);
  for (const item of withoutSource) {
    const overlapX = horizontalOverlap(target.posX, target.size.width, item.posX, item.size.width);
    if (overlapX >= Math.min(target.size.width, item.size.width) * 0.3) {
      const top = round2(item.posY + item.size.height);
      if (top > stackTopY) {
        stackTopY = top;
      }
    }
  }

  // Use grounded-without-source shelves temporarily so moveAndSnapShelf3D sees settled target
  const settledShelves = applyShelfLayouts(shelves, [
    ...withoutSource,
    current.find((l) => l.shelf.id === sourceShelfId)!,
  ]);

  return moveAndSnapShelf3D(settledShelves, sourceShelfId, target.posX, stackTopY);
}

/**
 * One-click helper: unstacks a shelf back onto the floor (posY = 0) next to the other shelves.
 */
export function unstackShelfToFloor(
  shelves: ShelfUnit[],
  shelfId: string
): MoveShelfResult {
  const current = resolveShelfPositions(shelves);
  const moving = current.find((l) => l.shelf.id === shelfId);
  if (!moving) {
    return {
      shelves,
      layouts: current,
      movedLayout: null,
      stackedOnShelfId: null,
      isStacked: false,
    };
  }
  const others = settleAndGroundLayouts(current.filter((l) => l.shelf.id !== shelfId));
  const targetX = findNearestFreeFloorX(
    moving.posX,
    moving.size.width,
    moving.size.height,
    others
  );

  const settledShelves = applyShelfLayouts(shelves, [...others, moving]);
  return moveAndSnapShelf3D(settledShelves, shelfId, targetX, 0);
}

export function computeMultiShelfBounds(layouts: ResolvedShelfLayout[]): MultiShelfBounds {
  if (layouts.length === 0) {
    return {
      minX: -38,
      maxX: 38,
      minY: 0,
      maxY: 76,
      minZ: -19.5,
      maxZ: 19.5,
      centerX: 0,
      centerY: 38,
      centerZ: 0,
      width: 76,
      height: 76,
      depth: 39,
    };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (const item of layouts) {
    minX = Math.min(minX, item.posX - item.size.width / 2);
    maxX = Math.max(maxX, item.posX + item.size.width / 2);
    minY = Math.min(minY, item.posY);
    maxY = Math.max(maxY, item.posY + item.size.height);
    minZ = Math.min(minZ, item.posZ - item.size.depth / 2);
    maxZ = Math.max(maxZ, item.posZ + item.size.depth / 2);
  }

  return {
    minX: round2(minX),
    maxX: round2(maxX),
    minY: round2(minY),
    maxY: round2(maxY),
    minZ: round2(minZ),
    maxZ: round2(maxZ),
    centerX: round2((minX + maxX) / 2),
    centerY: round2((minY + maxY) / 2),
    centerZ: round2((minZ + maxZ) / 2),
    width: round2(maxX - minX),
    height: round2(maxY - minY),
    depth: round2(maxZ - minZ),
  };
}
