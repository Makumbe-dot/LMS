/* The drawing behind components/WaveField.jsx: a sheet of dots seen from above
   and a little to one side, rolling like a slow swell. Steel blue, with a warm
   light that travels across it.

   It is one height field, a few sine waves added together, laid out as rows of
   dots that grow and spread as they come towards the eye. A wave lifts its dots
   up the picture, so on the face that tilts towards the eye the rows bunch
   together, and further back one row climbs right over the next. Those faces
   are also drawn brighter. That bunching and brightness is all the "ribbons"
   are.

   Pure arithmetic on a 2D context, so it can be drawn, measured and tuned
   without a page around it. */

const TAU = Math.PI * 2

// How much smaller the back row is drawn than the front one.
const BACK = 0.46

// rgb of the three inks, and the opacities a dot may take. Dots are sorted into
// one bucket per pair and each bucket is filled in a single stroke of the pen.
const INKS = ['136, 160, 178', '222, 200, 166', '240, 166, 92'] // steel, sand, amber
const ALPHAS = [0.14, 0.26, 0.44, 0.68, 0.95]

// The swell: [height, across, into the distance, speed, offset] for each wave.
// `DEPTH` is how many radians of it lie between the back row and the front one.
const WAVES = [
  [0.55, 1.8, 0.95, 0.16, 0],
  [0.3, 0.5, -0.2, 0.1, 1.3],
  [0.06, 2.4, 1.3, -0.2, 0],
]
const DEPTH = 16
const STEEPEST = WAVES.reduce((sum, [size, , into]) => sum + Math.abs(size * into), 0)

/**
 * Draw the field at time `t` (seconds) on a canvas `width` by `height` CSS pixels.
 * `density` scales how many dots there are: 1 is about one every 7px at the back
 * of a tall panel. A short one (a banner) gets a finer grain, or its few rows of
 * dots would read as beads on a string.
 */
export function drawWaveField(ctx, width, height, t, density = 1) {
  ctx.clearRect(0, 0, width, height)

  // The back row just covers the width; the front one overshoots it.
  const halfSpan = 0.56 / BACK
  const grain = Math.min(1, Math.max(0.55, height / 640))
  const pitch = (7 * grain) / density
  const cols = Math.max(36, Math.round(width / pitch))
  const dx = (halfSpan * 2) / cols
  // As many rows as keep the dots as far apart up the picture as across it.
  const rows = Math.max(24, Math.round(((1.16 * height) / (pitch * (1 + BACK))) * 2 * BACK * 1.3))

  // Rows run from just above the top edge to just below the bottom one, the
  // gap between them growing in step with the dots.
  const top = -0.06 * height
  const k = (1.16 * height) / ((1 + BACK) / 2)
  // How tall a crest stands in the front row.
  const lift = height * 0.32

  // Two warm lights wandering over the picture, as fractions of its width and height.
  const lights = [
    { x: 0.16 + Math.sin(t * 0.07) * 0.1, y: 0.26 + Math.cos(t * 0.05) * 0.06, r: 0.2 },
    { x: 0.62 + Math.cos(t * 0.06) * 0.14, y: 0.8 + Math.sin(t * 0.045) * 0.05, r: 0.22 },
  ]

  const buckets = INKS.map(() => ALPHAS.map(() => []))

  // A quarter more rows than reach the bottom edge: a crest in front lifts its
  // dots up the picture, and something has to come up from below to follow.
  for (let j = 0; j < rows * 1.25; j += 1) {
    const u = j / (rows - 1)
    const s = BACK + (1 - BACK) * u
    const flat = top + k * (BACK * u + ((1 - BACK) * u * u) / 2)
    const d = u * DEPTH
    const radius = (1 + 1.7 * Math.min(1, u)) * grain ** 0.6
    const depthFade = 0.62 + 0.38 * Math.min(1, u)
    // Only the columns that can land on the canvas.
    const reach = (width * 0.5 + 12) / (s * width)
    const first = Math.max(0, Math.floor((halfSpan - reach) / dx))
    const last = Math.min(cols, Math.ceil((halfSpan + reach) / dx))

    for (let i = first; i <= last; i += 1) {
      // Alternate rows sit half a step across, like the weave of a net.
      const x = -halfSpan + (i + (j % 2) * 0.5) * dx
      let h = 0
      let rise = 0 // how fast the sheet climbs towards the eye
      for (const [size, across, into, speed, offset] of WAVES) {
        const phase = x * across + d * into + t * speed + offset
        h += size * Math.sin(phase)
        rise += size * into * Math.cos(phase)
      }
      const sx = width * 0.5 + x * s * width
      const sy = flat - h * lift * s
      if (sy < -6 || sy > height + 6) continue

      // A face tilted towards the eye catches the light.
      const face = Math.min(1, Math.max(0, rise) / (STEEPEST * 0.6))
      const strength = (0.26 + 0.74 * face) * depthFade

      let warm = 0
      for (const light of lights) {
        const d2 = ((sx / width - light.x) ** 2 + (sy / height - light.y) ** 2) / (light.r * light.r)
        if (d2 < 4) warm = Math.max(warm, Math.exp(-d2 * 1.6) * (0.3 + 0.7 * face))
      }
      // The inks are stippled into one another, not cut along a line.
      const stipple = warm + (((i * 7 + j * 13) % 10) / 10 - 0.5) * 0.3
      const ink = stipple > 0.5 ? 2 : stipple > 0.2 ? 1 : 0
      const level = Math.min(ALPHAS.length - 1, Math.floor((strength + warm * 0.4) * ALPHAS.length))
      buckets[ink][level].push(sx, sy, radius * (1 + warm * 0.2))
    }
  }

  for (let ink = 0; ink < INKS.length; ink += 1) {
    for (let level = 0; level < ALPHAS.length; level += 1) {
      const dots = buckets[ink][level]
      if (!dots.length) continue
      ctx.fillStyle = `rgba(${INKS[ink]}, ${ALPHAS[level]})`
      ctx.beginPath()
      for (let n = 0; n < dots.length; n += 3) {
        const r = dots[n + 2]
        ctx.moveTo(dots[n] + r, dots[n + 1])
        ctx.arc(dots[n], dots[n + 1], r, 0, TAU)
      }
      ctx.fill()
    }
  }
}
