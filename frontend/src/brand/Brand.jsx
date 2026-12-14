/* The Zinmad Capital artwork.

   The logo is the company's own and is never redrawn or recoloured here: both
   images are cropped from the file as supplied (scripts/make_brand_assets.py).
   It is always set on white, because the black of the Z vanishes on anything
   dark - so on the dark sidebar and the sign-in panel it sits on a white tile. */
import logo from './zinmad-logo.png'
import mark from './zinmad-mark.png'

// The cropped artwork's proportions, so the page reserves its space before it loads.
const MARK_RATIO = 360 / 212
const LOGO_RATIO = 640 / 602

/** The ZM monogram on its white tile: the sidebar, the sign-in banner. */
export function LogoMark({ height = 26, className = '' }) {
  return (
    <span className={`logo-tile ${className}`.trim()}>
      <img src={mark} alt="" height={height} width={Math.round(height * MARK_RATIO)} />
    </span>
  )
}

/** The whole logo: monogram, name and strapline. For the sign-in card. */
export function LogoFull({ width = 190 }) {
  return (
    <img
      className="logo-full"
      src={logo}
      alt="Zinmad Capital Private Limited. Reliable Finance, Real Impact."
      width={width}
      height={Math.round(width / LOGO_RATIO)}
    />
  )
}
