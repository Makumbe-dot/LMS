import { currencyOf } from './currency.js'
import { fmt, plural, termUnit } from './format.js'

/**
 * The currency a product lends in. A product stores the organisation's own as
 * blank, so "" reads as the organisation's code.
 */
export const productCurrency = (p) => currencyOf(p?.currency)

/**
 * A product's terms: "1 to 6 months", or "6 months" when it allows only the one
 * (and "1 month", not "1 months"). `dash` gives the tighter "1–6 months".
 */
export function termRange(p, { dash = false } = {}) {
  const unit = termUnit(p.repayment_frequency)
  if (Number(p.min_term_months) === Number(p.max_term_months)) {
    return plural(p.max_term_months, unit.replace(/s$/, ''), unit)
  }
  return `${p.min_term_months}${dash ? '–' : ' to '}${p.max_term_months} ${unit}`
}

/** "USD 100.00 to 2,000.00": a product's limits, in its own currency. */
export const amountRange = (p) =>
  `${productCurrency(p)} ${fmt(p.min_amount)} to ${fmt(p.max_amount)}`

/**
 * One line per product for a select: "Salary Advance · 8% a month · USD 100.00
 * to 2,000.00 · 1–6 months". The limits carry the product's currency, because
 * beside the dollar products a ZWG product's figures were read in dollars.
 */
export function productSummary(p) {
  const rate = Number(p.interest_rate_pct).toLocaleString('en-US', { maximumFractionDigits: 3 })
  return [
    p.name,
    `${rate}% a month${p.rate_method === 'flat' ? ' flat' : ''}`,
    amountRange(p),
    termRange(p, { dash: true }),
  ].join(' · ')
}
