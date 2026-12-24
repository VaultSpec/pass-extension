// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { detailFields, detailRole, fillDetails } from '../src/content/details'
import type { DetailRole } from '../src/content/details'
import { detailValues, expiry, suggests } from '../src/background/details'
import type { Item } from '../pass-fe/web/src/lib/store'

const fields = (html: string) => {
  document.body.innerHTML = html
  return detailFields(document.querySelector('input, select, textarea'), () => true)
}
const roles = (html: string) => fields(html).map((f) => f.role)
const item = (payload: Record<string, unknown>) => ({ id: 'i', vaultId: 'v', payload: { title: 'x', ...payload } }) as unknown as Item

describe('card, address and ID fields', () => {
  it('reads autocomplete tokens', () => {
    expect(roles(`<form><input autocomplete="cc-name"><input autocomplete="cc-number"><input autocomplete="cc-exp"><input autocomplete="cc-csc"></form>`))
      .toEqual(['cc-name', 'cc-number', 'cc-exp', 'cc-csc'])
    expect(roles(`<form><input autocomplete="shipping given-name"><input autocomplete="shipping postal-code"></form>`)).toEqual(['given-name', 'postal-code'])
  })

  it('reads names, labels and placeholders', () => {
    expect(roles(`<form>
      <label for="a">Aadhaar Number</label><input id="a">
      <input name="pan_no" placeholder="ABCDE1234F">
      <input name="card-number"><select name="exp_month"><option>01</option></select><select name="exp_year"><option>2030</option></select>
      <input placeholder="CVV">
      <input name="company_name"><input name="fullName"><input name="pincode">
    </form>`)).toEqual(['aadhaar', 'pan', 'cc-number', 'cc-exp-month', 'cc-exp-year', 'cc-csc', 'organization', 'name', 'postal-code'])
  })

  it('tells an ID number from the name and address printed on it', () => {
    expect(roles(`<form><input name="pan_name" aria-label="Name as on PAN"><input name="pan"><input aria-label="Address as per Aadhaar"><input name="aadhaar_no"></form>`))
      .toEqual(['name', 'pan', 'street-address', 'aadhaar'])
  })

  it('leaves sign-in, search and code fields alone', () => {
    document.body.innerHTML = `<input type="password" name="card_pin"><input autocomplete="username" name="name"><input name="q" placeholder="Search"><input name="otp_code">`
    for (const el of document.querySelectorAll('input')) expect(detailRole(el)).toBeNull()
  })

  it('does not mistake company or user names for a person name', () => {
    document.body.innerHTML = `<input name="user name"><input name="company"><input name="father_name">`
    const [user, company, father] = [...document.querySelectorAll('input')].map(detailRole)
    expect(user).toBeNull()
    expect(company).toBe('organization')
    expect(father).toBeNull()
  })
})

describe('values', () => {
  const card = item({ type: 'card', cardholder: 'Asha Rao', number: '4111 1111 1111 1111', expiry: '08/29', cvv: '123' })
  const aadhaar = item({ type: 'aadhaar', full_name: 'Asha Rao', aadhaar_number: '2345 6789 0123', birthday: '1990-04-05', address: 'Flat 4\nMG Road\nPune 411001' })
  const pan = item({ type: 'pan', full_name: 'Asha Rao', pan_number: 'abcde1234f' })
  const identity = item({ type: 'identity', full_name: 'Asha K Rao', email: 'a@example.com', phone: '9999999999', address: '12 Hill Rd\nBandra\nMumbai 400050' })

  it('parses expiry dates', () => {
    expect(expiry('08/29')).toEqual(['08', '2029'])
    expect(expiry('8/2029')).toEqual(['08', '2029'])
    expect(expiry('2029-08')).toEqual(['08', '2029'])
    expect(expiry('13/29')).toBeNull()
  })

  it('fills a card form', () => {
    const roles: DetailRole[] = ['cc-name', 'cc-number', 'cc-exp', 'cc-csc']
    expect(detailValues(card.payload, roles)).toMatchObject({ 'cc-name': 'Asha Rao', 'cc-number': '4111111111111111', 'cc-exp-month': '08', 'cc-exp-year': '2029', 'cc-csc': '123' })
    expect(suggests(card, roles)).toBe(true)
    expect(suggests(identity, roles)).toBe(false)
  })

  it('fills IDs, and the name and birthday next to them', () => {
    const roles: DetailRole[] = ['name', 'aadhaar', 'bday']
    expect(detailValues(aadhaar.payload, roles)).toEqual({ name: 'Asha Rao', aadhaar: '234567890123', bday: '1990-04-05' })
    expect(detailValues(pan.payload, ['pan'])).toEqual({ pan: 'ABCDE1234F' })
    expect(suggests(pan, roles)).toBe(false)
    // Without an ID field, ID items don't fill a plain address form
    expect(suggests(aadhaar, ['name', 'street-address'])).toBe(false)
    expect(suggests(identity, ['name', 'street-address'])).toBe(true)
  })

  it('splits names and addresses', () => {
    expect(detailValues(identity.payload, ['given-name', 'family-name', 'address-line1', 'address-line2', 'postal-code', 'email'])).toEqual({
      'given-name': 'Asha', 'family-name': 'K Rao', 'address-line1': '12 Hill Rd', 'address-line2': 'Bandra', 'postal-code': '400050', email: 'a@example.com',
    })
  })

  it('fills fields and drop-downs the way they ask', () => {
    const found = fields(`<form>
      <input autocomplete="cc-number"><input autocomplete="cc-exp" placeholder="MM / YY">
      <select autocomplete="cc-exp-month"><option value="">Month</option><option value="7">July</option><option value="8">August</option></select>
      <select autocomplete="cc-exp-year"><option value="28">28</option><option value="29">29</option></select>
      <input name="dob" placeholder="DD/MM/YYYY">
    </form>`)
    const n = fillDetails(found, { 'cc-number': '4111111111111111', 'cc-exp-month': '08', 'cc-exp-year': '2029', bday: '1990-04-05' })
    expect(n).toBe(5)
    const [num, exp, month, year, dob] = document.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')
    expect(num.value).toBe('4111111111111111')
    expect(exp.value).toBe('08/29')
    expect(month.value).toBe('8')
    expect(year.value).toBe('29')
    expect(dob.value).toBe('05/04/1990')
  })
})

describe('SSH public key boxes', () => {
  const pub = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAILu6ivupMSF+2oQi7VeSyts6rmhXpGY+a3t/P2Id4395 me@laptop'

  it('finds the box on Hostinger- and GitHub-style forms, not the name next to it', () => {
    expect(roles(`<form><label for="k">SSH key content</label><textarea id="k"></textarea><label for="n">Name</label><input id="n"></form>`))
      .toEqual(['ssh-public-key'])
    expect(roles(`<form><input name="ssh_key[title]"><label for="key">Key</label>
      <textarea id="key" name="ssh_key[key]" placeholder="Begins with 'ssh-rsa', 'ecdsa-sha2-nistp256', 'ssh-ed25519'"></textarea></form>`))
      .toEqual(['ssh-public-key'])
    expect(roles(`<form><label for="p">Public key</label><textarea id="p"></textarea></form>`)).toEqual(['ssh-public-key'])
  })

  it('never takes a private key, passphrase or key name box', () => {
    expect(roles(`<form><label for="a">SSH private key</label><textarea id="a"></textarea>
      <label for="b">SSH key passphrase</label><input id="b"><label for="c">SSH key name</label><input id="c"></form>`)).toEqual([])
    expect(detailRole(Object.assign(document.createElement('input'), { type: 'password', name: 'ssh_key' }))).toBeNull()
  })

  it('fills only the public key of an SSH key item', () => {
    const key = item({ type: 'ssh_key', private_key: '-----BEGIN OPENSSH PRIVATE KEY-----\nsecret\n-----END OPENSSH PRIVATE KEY-----\n', public_key: pub })
    const r: DetailRole[] = ['ssh-public-key']
    expect(suggests(key, r)).toBe(true)
    expect(detailValues(key.payload, r)).toEqual({ 'ssh-public-key': pub })
    expect(suggests(key, ['name', 'email'])).toBe(false)
    expect(suggests(item({ type: 'ssh_key', public_key: 'not a key' }), r)).toBe(false)
    expect(suggests(item({ type: 'identity', full_name: 'Me' }), r)).toBe(false)
    const [field] = fields(`<form><label for="k">SSH key</label><textarea id="k"></textarea></form>`)
    expect(fillDetails([field], detailValues(key.payload, r))).toBe(1)
    expect((field.el as HTMLTextAreaElement).value).toBe(pub)
  })
})
