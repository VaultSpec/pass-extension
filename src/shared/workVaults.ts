/** Vaults as the prompts offer them (business plan B2): an organisation's carry its name, and a work login suggests one. */
import { workSiteOrg } from '../../pass-fe/web/src/lib/orgs'
import type { OrgInfo, VaultInfo } from '../../pass-fe/web/src/lib/store'

type Vaults = { vaults: Pick<VaultInfo, 'id' | 'name' | 'canEdit' | 'orgId' | 'kind'>[]; orgs: Pick<OrgInfo, 'id' | 'name' | 'status' | 'domains'>[] }
export interface VaultChoice { id: string; name: string }
export interface WorkVault { org: string; id: string; name: string; others: string[] }

export function vaultChoices({ vaults, orgs }: Vaults): VaultChoice[] {
  return vaults.filter((v) => v.canEdit).map((v) => {
    const org = v.orgId ? orgs.find((o) => o.id === v.orgId) : null
    return { id: v.id, name: org ? `${v.name} · ${org.name}` : v.name }
  })
}

/** The vault to suggest for a login on a work site: your private work vault first. `others`: vaults already fitting. */
export function workVault({ vaults, orgs }: Vaults, url: string, username = ''): WorkVault | null {
  const org = workSiteOrg(orgs.filter((o) => o.status === 'active'), [url], username)
  if (!org) return null
  const own = vaults.filter((v) => v.canEdit && v.orgId === org.id)
  const pick = own.find((v) => v.kind === 'private') ?? own[0]
  return pick ? { org: org.name, id: pick.id, name: pick.name, others: own.filter((v) => v !== pick).map((v) => v.id) } : null
}
