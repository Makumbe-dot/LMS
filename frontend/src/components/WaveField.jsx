import { useEffect, useRef } from 'react'

import { drawWaveField } from '../lib/waveField.js'

/* The ground behind the sign-in panel, the dashboard banner and the foot of the
   sidebar: a field of dots rolling like a slow swell (lib/waveField.js draws it).

   Decoration only. The dark gradient it sits on is CSS on the parent, so where
   the canvas cannot draw (an old browser, the test environment) the panel is
   simply plain. It fills whatever it is put in, stops while off screen, and
   holds still for anyone who has asked their device for less motion.

   `still` draws one frame and stops. `phase` starts the swell somewhere else,
   so two fields on one screen do not move as one. */
export default function WaveField({ still = false, density = 1, phase = 0 }) {
  const ref = useRef(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas || typeof ResizeObserver === 'undefined') return undefined
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined

    const calm = still || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
    let width = 0
    let height = 0
    let frame = 0
    let last = 0
    let visible = true
    const started = performance.now()

    const paint = (now) => {
      drawWaveField(ctx, width, height, phase + (calm ? 0 : (now - started) / 1000), density)
    }

    const tick = (now) => {
      frame = requestAnimationFrame(tick)
      // Thirty frames a second is as smooth as a swell this slow can look.
      if (now - last < 32) return
      last = now
      paint(now)
    }

    const run = () => {
      cancelAnimationFrame(frame)
      if (!width || !height) return
      if (calm || !visible) paint(performance.now())
      else frame = requestAnimationFrame(tick)
    }

    const sizer = new ResizeObserver(() => {
      const box = canvas.getBoundingClientRect()
      const ratio = Math.min(window.devicePixelRatio || 1, 2)
      width = Math.round(box.width)
      height = Math.round(box.height)
      canvas.width = Math.max(1, Math.round(width * ratio))
      canvas.height = Math.max(1, Math.round(height * ratio))
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      run()
    })
    sizer.observe(canvas)

    let watcher = null
    if (typeof IntersectionObserver !== 'undefined') {
      watcher = new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting
        run()
      })
      watcher.observe(canvas)
    }

    return () => {
      cancelAnimationFrame(frame)
      sizer.disconnect()
      watcher?.disconnect()
    }
  }, [still, density, phase])

  return <canvas ref={ref} className="wave-field" aria-hidden="true" />
}
