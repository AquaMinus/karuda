import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import {
  ARENA_H,
  ARENA_W,
  CARD_H,
  CARD_W,
  CENTER_BUFFER_HALF,
  DEFAULT_12_SLOTS,
  DEFAULT_25_SLOTS,
  GRID_COLS,
  GRID_ROWS,
  R_JUDGE,
  R_VISUAL,
  TOTAL_SLOTS,
  clampPointToCommittedZone,
  detectZoneFromZ,
  distPointToSegment2D,
  getSlotPosition3x16,
} from './arena3x16'

describe('3×16 物理场地与两翼布局契约 (1 unit = 1 cm)', () => {
  it('严格对齐 87×52cm 桌面、5.2×7.3 卡牌与 48 槽位参数', () => {
    expect(ARENA_W).toBe(87)
    expect(ARENA_H).toBe(52)
    expect(CARD_W).toBe(5.2)
    expect(CARD_H).toBe(7.3)
    expect(GRID_ROWS).toBe(3)
    expect(GRID_COLS).toBe(16)
    expect(TOTAL_SLOTS).toBe(48)
    expect(R_VISUAL).toBe(4.0)
    expect(R_JUDGE).toBe(3.2)
    expect(DEFAULT_25_SLOTS.length).toBe(25)
    expect(DEFAULT_12_SLOTS.length).toBe(12)
  })

  it('敌阵按 180° 对坐视角镜像映射 (15 - col, -z)', () => {
    for (let i = 0; i < TOTAL_SLOTS; i++) {
      const s = getSlotPosition3x16('self', i)
      const e = getSlotPosition3x16('enemy', i)
      expect(s.z).toBeGreaterThan(CENTER_BUFFER_HALF)
      expect(e.z).toBeCloseTo(-s.z, 5)
      expect(e.x).toBeCloseTo(-s.x, 5)
    }
  })

  it('中线缓冲区识别与单侧锁定防跨阵钳制', () => {
    expect(detectZoneFromZ(0)).toBeNull()
    expect(detectZoneFromZ(CENTER_BUFFER_HALF - 0.1)).toBeNull()
    expect(detectZoneFromZ(-CENTER_BUFFER_HALF + 0.1)).toBeNull()
    expect(detectZoneFromZ(5.15)).toBe('self')
    expect(detectZoneFromZ(-5.15)).toBe('enemy')

    const crossedIntoEnemy = clampPointToCommittedZone(new THREE.Vector3(10, 0, -12), 'self')
    expect(crossedIntoEnemy.z).toBe(CENTER_BUFFER_HALF)

    const crossedIntoSelf = clampPointToCommittedZone(new THREE.Vector3(-8, 0, 9), 'enemy')
    expect(crossedIntoSelf.z).toBe(-CENTER_BUFFER_HALF)
  })

  it('连续线段碰牌距离计算防高速穿模', () => {
    expect(distPointToSegment2D(4, 5.15, -4, 5.15, 12, 5.15)).toBeCloseTo(0, 5)
  })
})
