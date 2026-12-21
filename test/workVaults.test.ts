import { describe, expect, it } from 'vitest'
import { vaultChoices, workVault } from '../src/shared/workVaults'

const vault = (id: string, name: string, orgId: string | null = null, own = false, canEdit = true) => ({ id, name, orgId, kind: !orgId ? null : own ? 'private' as const : 'shared' as const, canEdit })
const acme = { id: 'acme', name: 'Acme', status: 'active' as const, domains: ['acme.com'] }
const state = { orgs: [acme], vaults: [vault('1', 'Personal'), vault('2', 'Engineering', 'acme'), vault('3', 'Private', 'acme', true), vault('4', 'Read only', 'acme', false, false)] }

describe('work vaults in the prompts', () => {
  it('names the organisation and leaves out vaults you can’t save to', () => {
    expect(vaultChoices(state).map((v) => v.name)).toEqual(['Personal', 'Engineering · Acme', 'Private · Acme'])
  })
  it('suggests the private work vault on a work site or for a work username', () => {
    expect(workVault(state, 'https://mail.acme.com/login')).toEqual({ org: 'Acme', id: '3', name: 'Private', others: ['2'] })
    expect(workVault(state, 'https://github.com', 'priya@acme.com')?.id).toBe('3')
    expect(workVault({ ...state, vaults: state.vaults.filter((v) => v.id !== '3') }, 'acme.com')?.id).toBe('2')
  })
  it('suggests nothing elsewhere, while suspended, or with no vault to save to', () => {
    expect(workVault(state, 'https://acme.com.evil.example')).toBeNull()
    expect(workVault({ ...state, orgs: [{ ...acme, status: 'suspended' }] }, 'acme.com')).toBeNull()
    expect(workVault({ ...state, vaults: [vault('1', 'Personal'), vault('4', 'Read only', 'acme', false, false)] }, 'acme.com')).toBeNull()
  })
})
