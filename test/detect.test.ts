// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { detectForms, roleOf } from '../src/content/detect'
import { fillForm } from '../src/content/fill'

const page = (html: string) => {
  document.body.innerHTML = html
  return detectForms(document, { isVisible: () => true })
}
const roles = (html: string) => page(html).map((f) => [f.kind, f.fields.map((x) => x.role)])

describe('field detection', () => {
  it('finds a plain login form', () => {
    expect(roles(`<form><input name="email" type="email"><input type="password" name="pw"><button>Sign in</button></form>`))
      .toEqual([['login', ['username', 'current-password']]])
  })

  it('trusts autocomplete tokens', () => {
    expect(roles(`<form><input autocomplete="username" name="a"><input type="password" autocomplete="current-password"></form>`))
      .toEqual([['login', ['username', 'current-password']]])
    expect(roles(`<form><input autocomplete="email"><input type="password" autocomplete="new-password"><input type="password" autocomplete="new-password" name="confirm"></form>`))
      .toEqual([['signup', ['username', 'new-password', 'confirm-password']]])
  })

  it('recognises a sign-up form from its wording and confirm field', () => {
    expect(roles(`<form action="/register"><input name="username"><input type="password" name="password"><input type="password" name="password_confirm"><button>Create account</button></form>`))
      .toEqual([['signup', ['username', 'new-password', 'confirm-password']]])
    expect(roles(`<form id="signup"><input type="email" name="email"><input type="password" name="password"><button>Sign up</button></form>`))
      .toEqual([['signup', ['username', 'new-password']]])
  })

  it('recognises change-password forms', () => {
    expect(roles(`<form><input type="password" name="current"><input type="password" name="new"><input type="password" name="new2"></form>`))
      .toEqual([['change-password', ['current-password', 'new-password', 'confirm-password']]])
  })

  it('finds one-time-code fields', () => {
    expect(roles(`<form><input autocomplete="one-time-code" name="x"></form>`)).toEqual([['totp', ['totp']]])
    expect(roles(`<form><label for="c">Authentication code</label><input id="c" inputmode="numeric" maxlength="6"></form>`)).toEqual([['totp', ['totp']]])
    expect(roles(`<form><input name="otp" maxlength="6"></form>`)).toEqual([['totp', ['totp']]])
  })

  it('treats one box per digit as a single code field', () => {
    const forms = page(`<form><div>${'<input maxlength="1" inputmode="numeric">'.repeat(6)}</div></form>`)
    expect(forms).toHaveLength(1)
    expect(forms[0].fields[0].segments).toHaveLength(6)
    fillForm(forms[0], { totp: '123456' })
    expect(Array.from(document.querySelectorAll('input')).map((i) => i.value).join('')).toBe('123456')
  })

  it('ignores search boxes, postcodes and unrelated forms', () => {
    expect(roles(`<form><input type="search" name="q"></form>`)).toEqual([])
    expect(roles(`<form><input name="zip" maxlength="5" inputmode="numeric" placeholder="ZIP code"></form>`)).toEqual([])
    expect(roles(`<form><input name="first_name"><input name="last_name"><input name="email" type="email"><textarea></textarea><input name="phone" type="tel"><input name="company"></form>`)).toEqual([])
  })

  it('finds the identifier step of a two-step sign-in', () => {
    expect(roles(`<form><input type="email" autocomplete="username" name="identifier"><button>Next</button></form>`)).toEqual([['login', ['username']]])
  })

  it('handles fields without a form', () => {
    expect(roles(`<div><input name="login"><input type="password"></div>`)).toEqual([['login', ['username', 'current-password']]])
  })

  it('skips hidden, disabled and read-only fields', () => {
    document.body.innerHTML = `<form><input name="user" disabled><input type="hidden" name="password"><input type="password" readonly></form>`
    expect(detectForms(document, { isVisible: () => true })).toEqual([])
  })

  it('keeps the username nearest the password', () => {
    const forms = page(`<form><input name="newsletter_email" type="email"><input name="username"><input type="password"></form>`)
    expect(forms[0].fields.map((f) => (f.el as HTMLInputElement).name)).toEqual(['username', ''])
  })

  it('reads labels', () => {
    document.body.innerHTML = `<label for="a">Email or username</label><input id="a">`
    expect(roleOf(document.querySelector('input')!)).toBe('username')
  })

  it('fills a login form and fires input events', () => {
    const forms = page(`<form><input name="email"><input type="password"></form>`)
    let events = 0
    document.querySelectorAll('input').forEach((i) => i.addEventListener('input', () => events++))
    expect(fillForm(forms[0], { username: 'me@example.com', password: 'hunter2' })).toBe(2)
    const [u, p] = Array.from(document.querySelectorAll('input'))
    expect([u.value, p.value, events]).toEqual(['me@example.com', 'hunter2', 2])
  })

  it('puts a new password into both new and confirm fields', () => {
    const forms = page(`<form><input name="username"><input type="password" name="password"><input type="password" name="confirm_password"></form>`)
    fillForm(forms[0], { username: 'me', newPassword: 'N3w-Pass!' })
    expect(Array.from(document.querySelectorAll('input')).map((i) => i.value)).toEqual(['me', 'N3w-Pass!', 'N3w-Pass!'])
  })
})
