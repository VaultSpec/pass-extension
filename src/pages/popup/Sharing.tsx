/**
 * Stands in for the web app's sharing screen (screens/Sharing.tsx): inviting people, comparing fingerprints and
 * changing access happen at pass.vaultspec.me, like the account's other settings. Single items are shared from here.
 */
import { Button, Modal } from '../../../pass-fe/web/src/ui/kit'
import type { VaultInfo } from '../remoteStore'
import { ext } from '../../shared/ext'
import { WEB_APP } from './SettingsView'

export function SharingModal({ vault, onClose }: { vault: VaultInfo; onClose: () => void }) {
  return (
    <Modal title={vault.name} onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button onClick={() => { void ext.tabs.create({ url: `${WEB_APP}/#/shared` }); onClose() }}>Open in a Tab</Button>
    </>}>
      <p className="muted">See who can open this vault, and change it, at pass.vaultspec.me.</p>
    </Modal>
  )
}
