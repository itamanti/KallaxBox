import { GameBox, PlacedBox, ShelfOrientation } from '../types/kallax';
import { getEffectiveDimensions } from './kallaxMath';

/**
 * 2D AABB Box Collision and Stacking Physics Engine for Kallax Cube Compartments.
 * Coordinates are represented in centimeters (cm):
 * x: [0, cubeWidth - boxWidth] (distance from left wall)
 * y: [0, cubeHeight - boxHeight] (distance from bottom floor)
 */

export interface Box2D {
  id: string;
  x: number; // cm from left
  y: number; // cm from floor (0 = sitting on shelf floor)
  width: number; // displayWidth in cm
  height: number; // displayHeight in cm
}

export interface ShelfBounds {
  width: number; // 33.5 cm
  height: number; // 33.5 cm
}

export const clamp = (val: number, min: number, max: number): number => {
  if (min > max) return min;
  return Math.max(min, Math.min(val, max));
};

/**
 * Clamps a box to remain strictly within the physical boundaries of the Kallax shelf compartment.
 * Keeps x between 0 and (shelf.width - box.width), and y between 0 and (shelf.height - box.height).
 */
export const clampToShelf = (box: Box2D, shelf: ShelfBounds): { x: number; y: number } => {
  const minX = 0;
  const maxX = Math.max(0, shelf.width - box.width);
  const minY = 0;
  const maxY = Math.max(0, shelf.height - box.height);

  return {
    x: clamp(box.x, minX, maxX),
    y: clamp(box.y, minY, maxY),
  };
};

/**
 * Computes 2D axis-aligned bounding box (AABB) overlap between two boxes.
 * Returns { overlapX, overlapY } if overlapping, or null if separated.
 */
export const getOverlap = (
  boxA: Box2D,
  boxB: Box2D
): { overlapX: number; overlapY: number } | null => {
  const left = Math.max(boxA.x, boxB.x);
  const right = Math.min(boxA.x + boxA.width, boxB.x + boxB.width);
  const bottom = Math.max(boxA.y, boxB.y);
  const top = Math.min(boxA.y + boxA.height, boxB.y + boxB.height);

  const overlapX = right - left;
  const overlapY = top - bottom;

  // Numerical epsilon of 0.05 cm (0.5 mm) prevents false positive edge contacts
  if (overlapX > 0.05 && overlapY > 0.05) {
    return { overlapX, overlapY };
  }
  return null;
};

/**
 * Checks whether targetBox overlaps with any box in others array.
 */
export const hasAnyOverlap = (targetBox: Box2D, others: Box2D[]): boolean => {
  for (const other of others) {
    if (other.id === targetBox.id) continue;
    if (getOverlap(targetBox, other) !== null) return true;
  }
  return false;
};

/**
 * Finds the closest canonical contact point (wall, floor, or surface of other boxes)
 * where targetBox fits with zero overlap inside the shelf compartment.
 * If no zero-overlap point exists, finds the position that minimizes overlap area.
 */
export const findBestCanonicalPosition = (
  targetBox: Box2D,
  otherBoxes: Box2D[],
  shelf: ShelfBounds
): { x: number; y: number } | null => {
  const maxX = Math.max(0, shelf.width - targetBox.width);
  const maxY = Math.max(0, shelf.height - targetBox.height);

  const xs = new Set<number>([0]);
  const ys = new Set<number>([0]);

  for (const other of otherBoxes) {
    if (other.id === targetBox.id) continue;
    xs.add(other.x);
    xs.add(other.x + other.width);
    xs.add(other.x - targetBox.width);
    ys.add(other.y);
    ys.add(other.y + other.height);
    ys.add(other.y - targetBox.height);
  }

  let bestZeroOverlapPos: { x: number; y: number } | null = null;
  let bestDistSq = Infinity;
  let minOverlapArea = Infinity;
  let bestFallbackPos: { x: number; y: number } | null = null;

  const validXs = Array.from(xs).map((x) => clamp(x, 0, maxX));
  const validYs = Array.from(ys).map((y) => clamp(y, 0, maxY));

  for (const cx of validXs) {
    for (const cy of validYs) {
      const candidate: Box2D = { ...targetBox, x: cx, y: cy };
      let totalOverlap = 0;

      for (const other of otherBoxes) {
        if (other.id === candidate.id) continue;
        const ov = getOverlap(candidate, other);
        if (ov) {
          totalOverlap += ov.overlapX * ov.overlapY;
        }
      }

      if (totalOverlap === 0) {
        const dx = candidate.x - targetBox.x;
        const dy = candidate.y - targetBox.y;
        const distSq = dx * dx + dy * dy;
        if (distSq < bestDistSq) {
          bestDistSq = distSq;
          bestZeroOverlapPos = { x: candidate.x, y: candidate.y };
        }
      } else if (totalOverlap < minOverlapArea) {
        minOverlapArea = totalOverlap;
        bestFallbackPos = { x: candidate.x, y: candidate.y };
      }
    }
  }

  return bestZeroOverlapPos || bestFallbackPos;
};

/**
 * Minimum-penetration separating axis push-away collision resolution.
 * When targetBox is dragged onto otherBoxes, it pushes away along the closest valid
 * boundary outside the colliding obstacles (e.g. stacking above, sliding beside)
 * while strictly adhering to shelf compartment borders.
 */
export const resolveCollisionsAndClamp = (
  targetBox: Box2D,
  otherBoxes: Box2D[],
  shelf: ShelfBounds,
  maxIterations: number = 20
): Box2D => {
  let resolved: Box2D = { ...targetBox };

  // Limit immediately within shelf boundaries
  const initialClamped = clampToShelf(resolved, shelf);
  resolved.x = initialClamped.x;
  resolved.y = initialClamped.y;

  const maxX = Math.max(0, shelf.width - resolved.width);
  const maxY = Math.max(0, shelf.height - resolved.height);

  for (let iter = 0; iter < maxIterations; iter++) {
    let hasCollided = false;

    for (const other of otherBoxes) {
      if (other.id === resolved.id) continue;

      const overlap = getOverlap(resolved, other);
      if (overlap) {
        hasCollided = true;
        const { overlapX, overlapY } = overlap;

        // Candidate placement positions strictly outside the collided box:
        // 1. Stack on top of other
        // 2. Beside other on the right
        // 3. Beside other on the left
        // 4. Slide under other
        interface Candidate {
          x: number;
          y: number;
          bias: number;
        }
        const candidates: Candidate[] = [];

        // Top candidate (stack above) - slight bias for natural top stacking
        const topY = other.y + other.height;
        if (topY <= maxY + 0.05) {
          candidates.push({
            x: clamp(resolved.x, 0, maxX),
            y: clamp(topY, 0, maxY),
            bias: 0.85,
          });
        }

        // Right candidate (beside right)
        const rightX = other.x + other.width;
        if (rightX <= maxX + 0.05) {
          candidates.push({
            x: clamp(rightX, 0, maxX),
            y: clamp(resolved.y, 0, maxY),
            bias: 1.0,
          });
        }

        // Left candidate (beside left)
        const leftX = other.x - resolved.width;
        if (leftX >= -0.05) {
          candidates.push({
            x: clamp(leftX, 0, maxX),
            y: clamp(resolved.y, 0, maxY),
            bias: 1.0,
          });
        }

        // Bottom candidate (under other, if other was suspended)
        const bottomY = other.y - resolved.height;
        if (bottomY >= -0.05) {
          candidates.push({
            x: clamp(resolved.x, 0, maxX),
            y: clamp(bottomY, 0, maxY),
            bias: 1.1,
          });
        }

        if (candidates.length > 0) {
          let bestCand: Candidate | null = null;
          let minScore = Infinity;

          for (const cand of candidates) {
            // Verify candidate is actually separated from this other box
            const testBox: Box2D = { ...resolved, x: cand.x, y: cand.y };
            if (!getOverlap(testBox, other)) {
              const dx = cand.x - resolved.x;
              const dy = cand.y - resolved.y;
              const score = Math.sqrt(dx * dx + dy * dy) * cand.bias;
              if (score < minScore) {
                minScore = score;
                bestCand = cand;
              }
            }
          }

          if (bestCand) {
            resolved.x = bestCand.x;
            resolved.y = bestCand.y;
          }
        } else {
          // Boundary push-away fallback if direct placement candidates hit shelf boundaries
          if (overlapX < overlapY) {
            if (resolved.x + resolved.width / 2 < other.x + other.width / 2) {
              resolved.x = Math.max(0, other.x - resolved.width);
            } else {
              resolved.x = Math.min(maxX, other.x + other.width);
            }
          } else {
            if (resolved.y + resolved.height / 2 < other.y + other.height / 2) {
              resolved.y = Math.max(0, other.y - resolved.height);
            } else {
              resolved.y = Math.min(maxY, other.y + other.height);
            }
          }
        }

        // Re-clamp to shelf borders
        const clamped = clampToShelf(resolved, shelf);
        resolved.x = clamped.x;
        resolved.y = clamped.y;
      }
    }

    if (!hasCollided) break;
  }

  // If still colliding after direct iterations, perform canonical contact point placement
  if (hasAnyOverlap(resolved, otherBoxes)) {
    const canonical = findBestCanonicalPosition(targetBox, otherBoxes, shelf);
    if (canonical) {
      resolved.x = canonical.x;
      resolved.y = canonical.y;
    }
  }

  // Round coordinates to 1 decimal place (millimeter precision)
  resolved.x = Math.round(resolved.x * 10) / 10;
  resolved.y = Math.round(resolved.y * 10) / 10;

  return resolved;
};

/**
 * Snaps a box onto the floor (y = 0) or onto the top surface of a supporting box below it.
 * Re-validates that the snapped position does not produce overlaps with any other box.
 */
export const snapToSupportOrFloor = (
  box: Box2D,
  otherBoxes: Box2D[],
  snapThreshold: number = 1.8 // cm threshold
): Box2D => {
  let bestY = 0; // default floor

  // Find if there is any box directly underneath whose top surface can support this box
  for (const other of otherBoxes) {
    if (other.id === box.id) continue;

    // Check if horizontal spans overlap significantly
    const spanOverlapLeft = Math.max(box.x, other.x);
    const spanOverlapRight = Math.min(box.x + box.width, other.x + other.width);

    if (spanOverlapRight - spanOverlapLeft > 1.0) {
      const otherTop = other.y + other.height;
      if (box.y >= otherTop - 0.5 && box.y <= otherTop + snapThreshold) {
        bestY = Math.max(bestY, otherTop);
      }
    }
  }

  let candidateY = box.y;
  if (bestY === 0 && box.y <= snapThreshold) {
    candidateY = 0;
  } else if (bestY > 0) {
    candidateY = Math.round(bestY * 10) / 10;
  }

  const snapped: Box2D = { ...box, y: candidateY };

  // Verify snap does not cause collision
  if (hasAnyOverlap(snapped, otherBoxes)) {
    return box; // Reject snap if collision created
  }

  return snapped;
};

/**
 * Resolves all box positions within a compartment to guarantee zero overlaps among all boxes.
 */
export const resolveAllCubePositions = (
  boxes: Box2D[],
  shelf: ShelfBounds
): Box2D[] => {
  // Sort boxes to settle lower boxes first
  const sorted = [...boxes].sort((a, b) => {
    if (Math.abs(a.y - b.y) > 0.5) return a.y - b.y;
    return a.x - b.x;
  });

  const settled: Box2D[] = [];
  for (const box of sorted) {
    const resolved = resolveCollisionsAndClamp(box, settled, shelf);
    settled.push(resolved);
  }

  // Return boxes preserving their original IDs and order
  return boxes.map((b) => settled.find((s) => s.id === b.id) || b);
};

/**
 * Synchronizes and updates PlacedBox instances in a cube with non-overlapping physical positions.
 */
export const syncCubePlacedBoxesPositions = (
  cubeBoxes: PlacedBox[],
  gamesMap: Record<string, GameBox>,
  shelf: ShelfBounds
): PlacedBox[] => {
  if (cubeBoxes.length === 0) return [];

  const defaultHorizBoxes = cubeBoxes.filter(
    (p) => p.orientation === 'horizontal' && (p.posX === undefined || p.posY === undefined)
  );
  const sortedHoriz = [...defaultHorizBoxes].sort((a, b) => a.order - b.order);
  const nonHoriz = cubeBoxes
    .filter((p) => !(p.orientation === 'horizontal' && (p.posX === undefined || p.posY === undefined)))
    .filter((p) => p.posX === undefined || p.posY === undefined)
    .sort((a, b) => a.order - b.order);

  // 1. Convert to initial Box2D representation
  const initialBoxes2D: Box2D[] = cubeBoxes.map((placed) => {
    const game = gamesMap[placed.gameId];
    const eff = game
      ? getEffectiveDimensions(game, placed.orientation, placed.rotation90)
      : { displayWidth: 10, displayHeight: 10, shelfDepth: 10 };

    let x = placed.posX;
    let y = placed.posY;

    if (x === undefined || y === undefined) {
      if (placed.orientation === 'horizontal') {
        let accumulatedY = 0;
        for (const h of sortedHoriz) {
          if (h.id === placed.id) break;
          const hg = gamesMap[h.gameId];
          if (hg) {
            const he = getEffectiveDimensions(hg, h.orientation, h.rotation90);
            accumulatedY += he.displayHeight;
          }
        }
        x = 0;
        y = accumulatedY;
      } else {
        let accumulatedX = 0;
        if (defaultHorizBoxes.length > 0) {
          let maxHW = 0;
          for (const h of defaultHorizBoxes) {
            const hg = gamesMap[h.gameId];
            if (hg) {
              const he = getEffectiveDimensions(hg, h.orientation, h.rotation90);
              maxHW = Math.max(maxHW, he.displayWidth);
            }
          }
          accumulatedX = maxHW;
        }
        for (const nh of nonHoriz) {
          if (nh.id === placed.id) break;
          const nhGame = gamesMap[nh.gameId];
          if (nhGame) {
            const nhEff = getEffectiveDimensions(nhGame, nh.orientation, nh.rotation90);
            accumulatedX += nhEff.displayWidth;
          }
        }
        x = accumulatedX;
        y = 0;
      }
    }

    return {
      id: placed.id,
      x,
      y,
      width: eff.displayWidth,
      height: eff.displayHeight,
    };
  });

  // 2. Resolve all collisions and clamps
  const resolved2D = resolveAllCubePositions(initialBoxes2D, shelf);

  // 3. Map back to PlacedBox
  return cubeBoxes.map((p) => {
    const r = resolved2D.find((b) => b.id === p.id);
    if (!r) return p;
    return {
      ...p,
      posX: r.x,
      posY: r.y,
    };
  });
};

/**
 * Computes deterministic visual order indices (0..n-1) for boxes inside a cube
 * based on their current physical coordinates (left-to-right across columns,
 * bottom-to-top within stacked columns), breaking overlapping ties using lastMovedAt.
 */
export const reorderCubeBoxesByVisualPosition = (
  cubeBoxes: PlacedBox[],
  gamesMap: Record<string, GameBox>
): PlacedBox[] => {
  if (cubeBoxes.length <= 1) {
    return cubeBoxes.map((b, idx) => ({ ...b, order: idx }));
  }

  const items = cubeBoxes.map((b) => {
    const g = gamesMap[b.gameId];
    const eff = g
      ? getEffectiveDimensions(g, b.orientation, b.rotation90)
      : { displayWidth: 10, displayHeight: 10, shelfDepth: 10 };
    const x = b.posX ?? 0;
    const y = b.posY ?? 0;
    return {
      placed: b,
      x,
      y,
      width: eff.displayWidth,
      height: eff.displayHeight,
    };
  });

  const allHorizontal = cubeBoxes.every((b) => b.orientation === 'horizontal');
  if (allHorizontal) {
    const sorted = [...items].sort((a, b) => {
      const yBucketA = Math.round(a.y);
      const yBucketB = Math.round(b.y);
      if (yBucketA !== yBucketB) return yBucketA - yBucketB;
      const xBucketA = Math.round(a.x);
      const xBucketB = Math.round(b.x);
      if (xBucketA !== xBucketB) return xBucketA - xBucketB;
      const tA = a.placed.lastMovedAt ?? 0;
      const tB = b.placed.lastMovedAt ?? 0;
      if (tA !== tB) return tB - tA;
      if (Math.abs(a.y - b.y) > 0.05) return a.y - b.y;
      return a.placed.order - b.placed.order;
    });

    return sorted.map((it, idx) => ({
      ...it.placed,
      order: idx,
    }));
  }

  // Identify base (floor-level) boxes vs upper (stacked) boxes resting on top of lower boxes.
  const supportIndex = new Array<number>(items.length).fill(-1);
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.y < 1.5) continue;
    let bestBelowIdx = -1;
    let bestOverlap = 0;
    for (let j = 0; j < items.length; j++) {
      if (i === j) continue;
      const below = items[j];
      if (below.y + below.height <= it.y + 1.0) {
        const overlapX = Math.min(it.x + it.width, below.x + below.width) - Math.max(it.x, below.x);
        if ((overlapX >= Math.min(it.width, below.width) * 0.25 || overlapX >= 1.5) && overlapX > bestOverlap) {
          bestOverlap = overlapX;
          bestBelowIdx = j;
        }
      }
    }
    supportIndex[i] = bestBelowIdx;
  }

  const getRootBaseIndex = (idx: number): number => {
    let curr = idx;
    const visited = new Set<number>();
    while (supportIndex[curr] !== -1 && !visited.has(curr)) {
      visited.add(curr);
      curr = supportIndex[curr];
    }
    return curr;
  };

  const baseIndices = items
    .map((_, idx) => idx)
    .filter((idx) => supportIndex[idx] === -1);

  baseIndices.sort((ia, ib) => {
    const a = items[ia];
    const b = items[ib];
    const xBucketA = Math.round(a.x);
    const xBucketB = Math.round(b.x);
    if (xBucketA !== xBucketB) return xBucketA - xBucketB;
    const tA = a.placed.lastMovedAt ?? 0;
    const tB = b.placed.lastMovedAt ?? 0;
    if (tA !== tB) return tB - tA;
    if (Math.abs(a.x - b.x) > 0.05) return a.x - b.x;
    return a.placed.order - b.placed.order;
  });

  const uppersByBase = new Map<number, number[]>();
  for (let idx = 0; idx < items.length; idx++) {
    if (supportIndex[idx] === -1) continue;
    const rootIdx = getRootBaseIndex(idx);
    const list = uppersByBase.get(rootIdx) || [];
    list.push(idx);
    uppersByBase.set(rootIdx, list);
  }

  const orderedIndices: number[] = [];
  for (const baseIdx of baseIndices) {
    orderedIndices.push(baseIdx);
    const uppers = uppersByBase.get(baseIdx);
    if (uppers && uppers.length > 0) {
      uppers.sort((ia, ib) => {
        const a = items[ia];
        const b = items[ib];
        const yBucketA = Math.round(a.y);
        const yBucketB = Math.round(b.y);
        if (yBucketA !== yBucketB) return yBucketA - yBucketB;
        const xBucketA = Math.round(a.x);
        const xBucketB = Math.round(b.x);
        if (xBucketA !== xBucketB) return xBucketA - xBucketB;
        const tA = a.placed.lastMovedAt ?? 0;
        const tB = b.placed.lastMovedAt ?? 0;
        if (tA !== tB) return tB - tA;
        return a.placed.order - b.placed.order;
      });
      orderedIndices.push(...uppers);
    }
  }

  return orderedIndices.map((idx, orderIdx) => ({
    ...items[idx].placed,
    order: orderIdx,
  }));
};

/**
 * Packs boxes without leaving gaps between them (affiancamento perfetto a contatto).
 * Orders columns and boxes according to the exact positions the user placed them on screen:
 * - Eliminates all gaps by packing columns flush from left to right (currentX += col.width).
 * - Preserves vertical stacking within columns from bottom to top (currentY += box.height).
 * - Distinguishes between stacks and side-by-side boxes.
 * - Handles ties using user interaction timestamps (lastMovedAt) and initial order.
 */
export const packAndAlignWithoutGaps = (
  cubeBoxes: PlacedBox[],
  gamesMap: Record<string, GameBox>,
  shelf: ShelfBounds
): PlacedBox[] => {
  if (cubeBoxes.length === 0) return [];

  // Compute effective dimensions and visual coordinates for every box
  const items = cubeBoxes.map((b) => {
    const g = gamesMap[b.gameId];
    const eff = g
      ? getEffectiveDimensions(g, b.orientation, b.rotation90)
      : { displayWidth: 10, displayHeight: 10, shelfDepth: 10 };
    const x = b.posX ?? 0;
    const y = b.posY ?? 0;
    return {
      placed: b,
      eff,
      x,
      y,
      width: eff.displayWidth,
      height: eff.displayHeight,
      centerX: x + eff.displayWidth / 2,
      centerY: y + eff.displayHeight / 2,
    };
  });

  // Check if ALL boxes are horizontal
  const allHorizontal = cubeBoxes.every((b) => b.orientation === 'horizontal');
  if (allHorizontal) {
    // Sort vertically by y (bottom to top: ascending Y)
    const sortedByY = [...items].sort((a, b) => {
      const yBucketA = Math.round(a.y);
      const yBucketB = Math.round(b.y);
      if (yBucketA !== yBucketB) return yBucketA - yBucketB;
      if (Math.abs(a.centerY - b.centerY) > 0.3) {
        return a.centerY - b.centerY;
      }
      const tA = a.placed.lastMovedAt ?? 0;
      const tB = b.placed.lastMovedAt ?? 0;
      if (tA !== tB) return tB - tA;
      return a.placed.order - b.placed.order;
    });

    let currentY = 0;
    return sortedByY.map((item, idx) => {
      const placedY = Math.round(currentY * 10) / 10;
      currentY += item.height;
      return {
        ...item.placed,
        order: idx,
        posX: 0,
        posY: placedY,
      };
    });
  }

  // Mixed or side-by-side:
  // Identify base (floor-level) boxes vs upper (stacked) boxes resting on top of other boxes.
  const isUpper = new Array<boolean>(items.length).fill(false);
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.y < 1.5) continue;
    for (let j = 0; j < items.length; j++) {
      if (i === j) continue;
      const below = items[j];
      if (below.y + below.height <= it.y + 1.0) {
        const overlapX = Math.min(it.x + it.width, below.x + below.width) - Math.max(it.x, below.x);
        if (overlapX >= Math.min(it.width, below.width) * 0.25 || overlapX >= 1.5) {
          isUpper[i] = true;
          break;
        }
      }
    }
  }

  const baseItems = items.filter((_, i) => !isUpper[i]);
  const upperItems = items.filter((_, i) => isUpper[i]);

  // Sort base items left to right (bucketed to 1cm so overlapping boxes at the same edge sort by lastMovedAt)
  baseItems.sort((a, b) => {
    const xBucketA = Math.round(a.x);
    const xBucketB = Math.round(b.x);
    if (xBucketA !== xBucketB) return xBucketA - xBucketB;
    const tA = a.placed.lastMovedAt ?? 0;
    const tB = b.placed.lastMovedAt ?? 0;
    if (tA !== tB) return tB - tA;
    if (Math.abs(a.x - b.x) > 0.05) return a.x - b.x;
    return a.placed.order - b.placed.order;
  });

  // Pack base items flush side-by-side from left (x = 0) on the shelf floor (y = 0)
  let currentX = 0;
  let globalOrder = 0;
  const result: PlacedBox[] = [];
  const settled2D: Box2D[] = [];
  const shiftMap = new Map<string, number>();

  for (const item of baseItems) {
    const packedX = Math.round(currentX * 10) / 10;
    shiftMap.set(item.placed.id, packedX - item.x);
    settled2D.push({
      id: item.placed.id,
      x: packedX,
      y: 0,
      width: item.width,
      height: item.height,
    });
    result.push({
      ...item.placed,
      order: globalOrder++,
      posX: packedX,
      posY: 0,
    });
    currentX += item.width;
  }

  // Sort upper items from bottom to top, then left to right
  upperItems.sort((a, b) => {
    if (Math.abs(a.y - b.y) > 0.3) return a.y - b.y;
    if (Math.abs(a.centerX - b.centerX) > 0.5) return a.centerX - b.centerX;
    return a.placed.order - b.placed.order;
  });

  // Settle upper items onto supporting boxes underneath without horizontal gaps or vertical tower merges
  for (const item of upperItems) {
    // Inherit horizontal shift from the primary supporting box underneath
    let shiftX = 0;
    let bestSupportOverlap = 0;
    for (const orig of items) {
      if (orig.placed.id === item.placed.id) continue;
      if (orig.y + orig.height <= item.y + 1.0) {
        const ov = Math.min(item.x + item.width, orig.x + orig.width) - Math.max(item.x, orig.x);
        if (ov > bestSupportOverlap) {
          bestSupportOverlap = ov;
          shiftX = shiftMap.get(orig.placed.id) ?? 0;
        }
      }
    }

    const desiredX = clamp(Math.round((item.x + shiftX) * 10) / 10, 0, Math.max(0, shelf.width - item.width));
    // Find highest supporting surface directly underneath [desiredX, desiredX + width]
    let supportY = 0;
    for (const s of settled2D) {
      const ov = Math.min(desiredX + item.width, s.x + s.width) - Math.max(desiredX, s.x);
      if (ov > 0.5 && s.y + s.height <= item.y + item.height * 0.5) {
        supportY = Math.max(supportY, s.y + s.height);
      }
    }

    const candidate: Box2D = {
      id: item.placed.id,
      x: desiredX,
      y: Math.round(supportY * 10) / 10,
      width: item.width,
      height: item.height,
    };

    const resolved = hasAnyOverlap(candidate, settled2D)
      ? resolveCollisionsAndClamp(candidate, settled2D, shelf)
      : candidate;

    shiftMap.set(item.placed.id, resolved.x - item.x);
    settled2D.push(resolved);
    result.push({
      ...item.placed,
      order: globalOrder++,
      posX: resolved.x,
      posY: resolved.y,
    });
  }

  return reorderCubeBoxesByVisualPosition(result, gamesMap);
};

export interface PackingValidationResult {
  isValid: boolean;
  errorMessage?: string;
  packedBoxes?: PlacedBox[];
}

/**
 * Validates whether boxes in a cube can be packed flush without exceeding Kallax shelf limits (width, height, depth).
 * Returns isValid: false with an explanatory error message if dimensions are exceeded.
 */
export const validateAndPackCubeBoxes = (
  cubeBoxes: PlacedBox[],
  gamesMap: Record<string, GameBox>,
  shelf: ShelfBounds,
  shelfDepth: number = 39.0
): PackingValidationResult => {
  if (cubeBoxes.length === 0) {
    return { isValid: true, packedBoxes: [] };
  }

  // 1. Pack boxes flush without gaps
  const packed = packAndAlignWithoutGaps(cubeBoxes, gamesMap, shelf);

  // 2. Check each packed box's physical bounds against the Kallax shelf
  let maxPackedX = 0;
  let maxPackedY = 0;
  for (const p of packed) {
    const g = gamesMap[p.gameId];
    if (!g) continue;
    const eff = getEffectiveDimensions(g, p.orientation, p.rotation90);
    const right = (p.posX ?? 0) + eff.displayWidth;
    const top = (p.posY ?? 0) + eff.displayHeight;
    if (right > maxPackedX) maxPackedX = right;
    if (top > maxPackedY) maxPackedY = top;
  }

  // Check if width is exceeded (33.5 cm)
  if (maxPackedX > shelf.width + 0.1) {
    const excess = Math.round((maxPackedX - shelf.width) * 10) / 10;
    return {
      isValid: false,
      errorMessage: `Larghezza superata di ${excess} cm: le scatole affiancate occupano ${Math.round(maxPackedX * 10) / 10} cm su ${shelf.width} cm max. Ruota o sposta una scatola.`,
    };
  }

  // Check if height is exceeded (33.5 cm)
  if (maxPackedY > shelf.height + 0.1) {
    const excess = Math.round((maxPackedY - shelf.height) * 10) / 10;
    return {
      isValid: false,
      errorMessage: `Altezza superata di ${excess} cm: le scatole impilate occupano ${Math.round(maxPackedY * 10) / 10} cm su ${shelf.height} cm max. Ruota o sposta una scatola.`,
    };
  }

  return {
    isValid: true,
    packedBoxes: packed,
  };
};

