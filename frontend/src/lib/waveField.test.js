import { describe, expect, it } from 'vitest'

import { drawWaveField } from './waveField.js'

/** A 2D context that only remembers the dots it was asked for. */
function pen() {
  const dots = []
  const fills = new Set()
  return {
    dots,
    fills,
    clearRect() {},
    beginPath() {},
    moveTo() {},
    fill() {},
    arc(x, y, r) {
      dots.push({ x, y, r })
    },
    set fillStyle(value) {
      fills.add(value)
    },
  }
}

describe('the field of dots', () => {
  it('fills the panel it is given, and nothing far outside it', () => {
    const ctx = pen()
    drawWaveField(ctx, 800, 900, 3)

    expect(ctx.dots.length).toBeGreaterThan(2000)
    for (const { x, y, r } of ctx.dots) {
      expect(x).toBeGreaterThan(-40)
      expect(x).toBeLessThan(840)
      expect(y).toBeGreaterThanOrEqual(-6)
      expect(y).toBeLessThanOrEqual(906)
      expect(r).toBeGreaterThan(0)
    }
    // Dots reach all four quarters: no corner is left bare.
    const quarter = (left, top) =>
      ctx.dots.some((d) => d.x < 400 === left && d.y < 450 === top && d.x > 0 && d.y > 0)
    expect([quarter(true, true), quarter(false, true), quarter(true, false), quarter(false, false)]).toEqual(
      [true, true, true, true],
    )
  })

  it('is steel with a warm light somewhere on it', () => {
    const ctx = pen()
    drawWaveField(ctx, 800, 900, 3)
    const inks = [...ctx.fills].map((fill) => fill.match(/rgba\((\d+, \d+, \d+)/)[1])
    expect(new Set(inks).size).toBe(3)
  })

  it('moves with time, and draws the same picture for the same moment', () => {
    const at = (t) => {
      const ctx = pen()
      drawWaveField(ctx, 400, 300, t)
      return JSON.stringify(ctx.dots.slice(0, 200))
    }
    expect(at(5)).toBe(at(5))
    expect(at(5)).not.toBe(at(9))
  })

  it('gives a short banner a finer grain than a tall panel', () => {
    const tall = pen()
    const short = pen()
    drawWaveField(tall, 800, 900, 0)
    drawWaveField(short, 800, 200, 0)
    const largest = (ctx) => Math.max(...ctx.dots.map((d) => d.r))
    expect(largest(short)).toBeLessThan(largest(tall))
  })
})
