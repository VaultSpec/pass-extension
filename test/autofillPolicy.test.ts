import { describe, expect, it } from 'vitest'
import { decideFill } from '../src/shared/autofillPolicy'
import type { FieldContext } from '../src/shared/autofillPolicy'
import { DEFAULTS } from '../src/shared/settings'
import type { AutofillMode } from '../src/shared/settings'

const opts = (mode: AutofillMode, openOnFocus = true) => ({ ...DEFAULTS.autofill, mode, openOnFocus })
const ctx = (c: Partial<FieldContext> = {}): FieldContext => ({
  trigger: 'click', role: 'username', kind: 'login', matches: 1, crossOrigin: false, insecure: false, topFrame: true, empty: true, ...c,
})

describe('decideFill', () => {
  it('suggest: clicks and focus open the menu, never fill', () => {
    expect(decideFill(opts('suggest'), ctx())).toBe('menu')
    expect(decideFill(opts('suggest'), ctx({ trigger: 'focus' }))).toBe('menu')
    expect(decideFill(opts('suggest'), ctx({ trigger: 'load' }))).toBe('nothing')
  })

  it('click: fills with exactly one match, otherwise the menu', () => {
    expect(decideFill(opts('click'), ctx())).toBe('fill')
    expect(decideFill(opts('click'), ctx({ role: 'current-password' }))).toBe('fill')
    expect(decideFill(opts('click'), ctx({ matches: 2 }))).toBe('menu')
    expect(decideFill(opts('click'), ctx({ matches: 0 }))).toBe('menu')
    expect(decideFill(opts('click'), ctx({ trigger: 'load' }))).toBe('nothing')
  })

  it('pageLoad: fills on load in the top frame of a secure page, once the field is empty', () => {
    expect(decideFill(opts('pageLoad'), ctx({ trigger: 'load' }))).toBe('fill')
    expect(decideFill(opts('pageLoad'), ctx({ trigger: 'load', topFrame: false }))).toBe('nothing')
    expect(decideFill(opts('pageLoad'), ctx({ trigger: 'load', empty: false }))).toBe('nothing')
    expect(decideFill(opts('pageLoad'), ctx({ trigger: 'load', matches: 2 }))).toBe('nothing')
    expect(decideFill(opts('pageLoad'), ctx({ trigger: 'load', role: 'totp', kind: 'totp' }))).toBe('nothing')
    expect(decideFill(opts('pageLoad'), ctx())).toBe('fill')
  })

  it('never fills without a pick across sites, on http, or on sign-up', () => {
    for (const mode of ['click', 'pageLoad'] as const) {
      for (const trigger of ['click', 'load'] as const) {
        expect(decideFill(opts(mode), ctx({ trigger, crossOrigin: true }))).not.toBe('fill')
        expect(decideFill(opts(mode), ctx({ trigger, insecure: true }))).not.toBe('fill')
        expect(decideFill(opts(mode), ctx({ trigger, kind: 'signup' }))).not.toBe('fill')
        expect(decideFill(opts(mode), ctx({ trigger, role: 'new-password', kind: 'change-password' }))).not.toBe('fill')
      }
    }
  })

  it('the icon always opens the menu', () => {
    for (const mode of ['suggest', 'click', 'pageLoad'] as const) expect(decideFill(opts(mode), ctx({ trigger: 'icon' }))).toBe('menu')
  })

  it('focus opens the menu only with openOnFocus, and never fills', () => {
    expect(decideFill(opts('click', false), ctx({ trigger: 'focus' }))).toBe('nothing')
    expect(decideFill(opts('pageLoad'), ctx({ trigger: 'focus' }))).toBe('menu')
  })

  it('a field that already has a value is left alone', () => {
    expect(decideFill(opts('click'), ctx({ empty: false }))).toBe('nothing')
    expect(decideFill(opts('suggest'), ctx({ trigger: 'focus', empty: false }))).toBe('nothing')
  })

  it('code fields fill on click with one code', () => {
    expect(decideFill(opts('click'), ctx({ role: 'totp', kind: 'totp' }))).toBe('fill')
  })
})
