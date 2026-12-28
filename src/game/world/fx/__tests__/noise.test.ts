import { describe, expect, it } from 'vitest';
import { cellEdge, detailData, noiseData, spreadEvenly } from '../noise';

const SIZE = 64;

describe('effect noise', () => {
  it('spreads values evenly, keeping their order', () => {
    expect([...spreadEvenly(Float32Array.of(0.4, 0.1, 0.9))]).toEqual([0.5, 0, 1]);
  });

  it('covers the share of the ground a threshold asks for', () => {
    const data = noiseData(SIZE);
    let above = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i]! > 255 * 0.7) above++;
    expect(above / (SIZE * SIZE)).toBeCloseTo(0.3, 1);
  });

  it('draws cell edges that tile', () => {
    for (const v of [0.13, 0.5, 0.77]) {
      expect(cellEdge(0, v, 8)).toBeCloseTo(cellEdge(1, v, 8), 6);
      expect(cellEdge(v, 0, 8)).toBeCloseTo(cellEdge(v, 1, 8), 6);
    }
  });

  it('makes a relief that points up on average and is the same every time', () => {
    const data = detailData(SIZE);
    let x = 0;
    for (let i = 0; i < data.length; i += 4) x += data[i]!;
    expect(x / (SIZE * SIZE)).toBeCloseTo(127.5, -1);
    expect(detailData(SIZE)).toEqual(data);
  });
});
