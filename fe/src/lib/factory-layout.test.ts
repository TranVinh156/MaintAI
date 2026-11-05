import { describe, expect, it } from 'vitest';
import type { Machine } from '@/domain';
import { buildAreaGrid, FACTORY_PLAN, machineKindOf, machineSeq, planOf, positionLabel } from './factory-layout';
import { areaCodeOf, areaNameOf } from './constants';

// Bậc 1 — unit: mặt bằng xưởng (khớp machines.layout_bay / layout_slot của V008 và AdminController.machineKind).
const machine = (id: string, area: string, bay?: number, slot?: number) => ({ id, area, bay, slot }) as unknown as Machine;
const planA = planOf('Khu A')!;
const planC = planOf('Khu C')!;

describe('buildAreaGrid', () => {
  it('places machines by bay/slot and counts only machines of the area', () => {
    const grid = buildAreaGrid(planA, [machine('CNCA0001', 'Khu A', 1, 1), machine('CNCA0002', 'Khu A', 2, 3), machine('CNCB0001', 'Khu B', 1, 1)]);
    expect(grid.machineCount).toBe(2);
    expect(grid.slots).toBe(planA.slots);
    const bay1 = grid.rows.find(r => r.bay === 1)!;
    expect(bay1.cells[0]?.id).toBe('CNCA0001');
    expect(grid.rows.find(r => r.bay === 2)!.cells[2]?.id).toBe('CNCA0002');
  });

  it('draws north areas deepest bay first so bay 1 sits next to the main aisle', () => {
    expect(buildAreaGrid(planA, []).rows.map(r => r.bay)).toEqual([2, 1]); // phía bắc
    expect(buildAreaGrid(planC, []).rows.map(r => r.bay)).toEqual([1, 2]); // phía nam
  });

  it('puts machines without position or on an occupied cell into unplaced', () => {
    const grid = buildAreaGrid(planA, [machine('CNCA0001', 'Khu A', 1, 1), machine('CNCA0009', 'Khu A', 1, 1), machine('CNCA0010', 'Khu A')]);
    expect(grid.unplaced.map(m => m.id)).toEqual(['CNCA0009', 'CNCA0010']);
  });

  it('grows the grid when a machine sits outside the designed layout', () => {
    const grid = buildAreaGrid(planA, [machine('CNCA0020', 'Khu A', 3, 9)]);
    expect(grid.rows).toHaveLength(3);
    expect(grid.slots).toBe(9);
    expect(grid.unplaced).toHaveLength(0);
  });
});

describe('machine codes', () => {
  it('extracts kind and sequence from <kind><area><4 digits>', () => {
    expect(machineKindOf('CNCA0004', 'A')).toBe('CNC');
    expect(machineKindOf('LATHEB0012', 'B')).toBe('LATHE');
    expect(machineKindOf('A0004', 'A')).toBe('CNC'); // thiếu loại => mặc định
    expect(machineSeq('CNCA0004')).toBe('0004');
    expect(machineSeq('MAY-LA')).toBe('MAY-LA');
  });

  it('labels position', () => {
    expect(positionLabel({ bay: 2, slot: 5 })).toBe('Dãy 2 · Vị trí 5');
    expect(positionLabel({ bay: null, slot: 5 } as never)).toBe('Chưa xếp vị trí');
  });

  it('keeps area code <-> name mapping consistent with the factory plan', () => {
    for (const plan of FACTORY_PLAN) {
      expect(areaNameOf(plan.code)).toBe(plan.name);
      expect(areaCodeOf(plan.name)).toBe(plan.code);
    }
    expect(areaCodeOf('Khu lạ')).toBe('Khu lạ');
  });
});
