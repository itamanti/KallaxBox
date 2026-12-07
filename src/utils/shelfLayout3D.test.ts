import test from 'node:test';
import assert from 'node:assert/strict';
import { KallaxConfig, ShelfUnit } from '../types/kallax';
import {
  getShelfPhysicalSize,
  resolveShelfPositions,
  moveAndSnapShelf3D,
  stackShelfOnTop,
  unstackShelfToFloor,
  resetShelfPositionsLayout,
  computeMultiShelfBounds,
} from './shelfLayout3D';

function makeShelf(id: string, name: string, rows = 2, cols = 2, posX?: number, posY?: number): ShelfUnit {
  const config: KallaxConfig = {
    rows,
    cols,
    cubeWidth: 33.5,
    cubeHeight: 33.5,
    cubeDepth: 39.0,
    shelfColor: 'white',
    name,
  };
  return {
    id,
    name,
    config,
    placedBoxes: [],
    posX,
    posY,
  };
}

test('getShelfPhysicalSize computes accurate IKEA Kallax outer dimensions', () => {
  const size2x2 = getShelfPhysicalSize(makeShelf('s1', '2x2', 2, 2).config);
  // 2*33.5 + 1*1.6 + 2*3.8 = 67 + 1.6 + 7.6 = 76.2 cm
  assert.equal(size2x2.width, 76.2);
  assert.equal(size2x2.height, 76.2);
  assert.equal(size2x2.depth, 39);

  const size2x4 = getShelfPhysicalSize(makeShelf('s2', '2x4', 2, 4).config);
  // 4*33.5 + 3*1.6 + 7.6 = 134 + 4.8 + 7.6 = 146.4 cm
  assert.equal(size2x4.width, 146.4);
  assert.equal(size2x4.height, 76.2);
});

test('resolveShelfPositions places multiple unsaved shelves side-by-side centered around X=0 on floor', () => {
  const shelves = [makeShelf('s1', 'A', 2, 2), makeShelf('s2', 'B', 2, 2)];
  const layouts = resolveShelfPositions(shelves);
  assert.equal(layouts.length, 2);
  assert.equal(layouts[0].posY, 0);
  assert.equal(layouts[1].posY, 0);
  // Centered symmetrically with 8 cm gap: (76.2 + 8) / 2 = 42.1 cm
  assert.equal(layouts[0].posX, -42.1);
  assert.equal(layouts[1].posX, 42.1);
});

test('resolveShelfPositions appends a newly added shelf to the right without disturbing saved positions', () => {
  const shelves = [
    makeShelf('s1', 'A', 2, 2, 0, 0),
    makeShelf('s2', 'B', 2, 2),
  ];
  const layouts = resolveShelfPositions(shelves);
  assert.equal(layouts[0].posX, 0);
  assert.equal(layouts[0].posY, 0);
  assert.ok(layouts[1].posX > 76.2, 'new shelf placed cleanly to the right');
  assert.equal(layouts[1].posY, 0);
});

test('stackShelfOnTop stacks shelf 2 flush on top of shelf 1 without overlap', () => {
  const shelves = [makeShelf('s1', 'Base', 2, 2, -42.1, 0), makeShelf('s2', 'Top', 2, 2, 42.1, 0)];
  const res = stackShelfOnTop(shelves, 's2', 's1');
  assert.equal(res.isStacked, true);
  assert.equal(res.stackedOnShelfId, 's1');
  const top = res.layouts.find((l) => l.shelf.id === 's2')!;
  const base = res.layouts.find((l) => l.shelf.id === 's1')!;
  assert.equal(top.posX, base.posX);
  assert.equal(top.posY, 76.2);
});

test('stackShelfOnTop supports 3-tier vertical towers', () => {
  const shelves = [
    makeShelf('s1', 'Tier1', 2, 2, 0, 0),
    makeShelf('s2', 'Tier2', 2, 2, 0, 76.2),
    makeShelf('s3', 'Tier3', 1, 2, 100, 0),
  ];
  const res = stackShelfOnTop(shelves, 's3', 's1');
  const t3 = res.layouts.find((l) => l.shelf.id === 's3')!;
  assert.equal(t3.posX, 0);
  assert.equal(t3.posY, 152.4);
});

test('moveAndSnapShelf3D snaps magnetically onto another shelf top when dragged above it', () => {
  const shelves = [makeShelf('s1', 'Left', 2, 2, -45, 0), makeShelf('s2', 'Right', 2, 2, 45, 0)];
  const res = moveAndSnapShelf3D(shelves, 's2', -41, 74);
  assert.equal(res.isStacked, true);
  assert.equal(res.stackedOnShelfId, 's1');
  const moved = res.movedLayout!;
  assert.equal(moved.posX, -45); // Magnetic center alignment
  assert.equal(moved.posY, 76.2); // Flush on top of 2x2 shelf
});

test('moveAndSnapShelf3D drops an upper shelf cleanly to floor if the base shelf moves away', () => {
  const shelves = [
    makeShelf('s1', 'Base', 2, 2, 0, 0),
    makeShelf('s2', 'Upper', 2, 2, 0, 76.2),
  ];
  // Move base shelf far right away from upper shelf
  const res = moveAndSnapShelf3D(shelves, 's1', 120, 0);
  const upper = res.layouts.find((l) => l.shelf.id === 's2')!;
  const base = res.layouts.find((l) => l.shelf.id === 's1')!;
  assert.equal(upper.posY, 0);
  assert.equal(base.posY, 0);
  assert.ok(Math.abs(base.posX - upper.posX) >= 76.2);
});

test('unstackShelfToFloor returns a stacked shelf to the floor next to remaining shelf', () => {
  const shelves = [
    makeShelf('s1', 'Base', 2, 2, 0, 0),
    makeShelf('s2', 'Top', 2, 2, 0, 76.2),
  ];
  const res = unstackShelfToFloor(shelves, 's2');
  assert.equal(res.isStacked, false);
  const s1 = res.layouts.find((l) => l.shelf.id === 's1')!;
  const s2 = res.layouts.find((l) => l.shelf.id === 's2')!;
  assert.equal(s2.posY, 0);
  assert.ok(Math.abs(s2.posX - s1.posX) >= 76.2);
});

test('resetShelfPositionsLayout resets stacked shelves back to centered floor row', () => {
  const shelves = [
    makeShelf('s1', 'Base', 2, 2, 0, 0),
    makeShelf('s2', 'Top', 2, 2, 0, 76.2),
  ];
  const reset = resetShelfPositionsLayout(shelves);
  assert.equal(reset[0].posY, 0);
  assert.equal(reset[1].posY, 0);
  assert.equal(reset[0].posX, -42.1);
  assert.equal(reset[1].posX, 42.1);
});

test('computeMultiShelfBounds reflects stacked vertical height accurately', () => {
  const shelves = [
    makeShelf('s1', 'Base', 2, 2, 0, 0),
    makeShelf('s2', 'Top', 2, 2, 0, 76.2),
  ];
  const layouts = resolveShelfPositions(shelves);
  const bounds = computeMultiShelfBounds(layouts);
  assert.equal(bounds.minY, 0);
  assert.equal(bounds.maxY, 152.4);
  assert.equal(bounds.centerX, 0);
  assert.equal(bounds.centerY, 76.2);
  assert.equal(bounds.width, 76.2);
});
