import { afterEach, describe, expect, it } from 'vitest'

import { setCurrency } from './format.js'
import { amountRange, productCurrency, productSummary, termRange } from './products.js'

afterEach(() => setCurrency('USD'))

const SALARY = {
  name: 'Salary Advance',
  interest_rate_pct: '8.000',
  rate_method: 'flat',
  min_amount: '100.00',
  max_amount: '2000.00',
  min_term_months: 1,
  max_term_months: 6,
  repayment_frequency: 'monthly',
  currency: '',
}

describe('product summaries', () => {
  it('reads a blank currency as the organisation’s and names any other', () => {
    expect(productCurrency(SALARY)).toBe('USD')
    expect(productCurrency({ ...SALARY, currency: 'ZWG' })).toBe('ZWG')
    expect(productCurrency(undefined)).toBe('USD')
  })

  it('puts the product’s currency on its limits', () => {
    expect(productSummary(SALARY)).toBe(
      'Salary Advance · 8% a month flat · USD 100.00 to 2,000.00 · 1–6 months',
    )
    expect(amountRange({ ...SALARY, currency: 'ZWG' })).toBe('ZWG 100.00 to 2,000.00')
  })

  it('says a single term once, in the singular when it is one', () => {
    expect(termRange(SALARY)).toBe('1 to 6 months')
    expect(termRange({ ...SALARY, min_term_months: 6 })).toBe('6 months')
    expect(termRange({ ...SALARY, max_term_months: 1, repayment_frequency: 'weekly' })).toBe(
      '1 week',
    )
  })
})
