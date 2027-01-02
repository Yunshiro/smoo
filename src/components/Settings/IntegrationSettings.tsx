import './IntegrationSettings.css'
import { BuiltInServerSection } from './integrations/BuiltInServerSection'
import { GitSection } from './integrations/GitSection'
import { LinkAndCommandsSection } from './integrations/LinkAndCommandsSection'
import { McpClientSection } from './integrations/McpClientSection'
import { WorkspaceConfigSection } from './integrations/WorkspaceConfigSection'

export function IntegrationSettings() {
  return (
    <div className="integration-settings">
      <WorkspaceConfigSection />
      <McpClientSection />
      <BuiltInServerSection />
      <GitSection />
      <LinkAndCommandsSection />
    </div>
  )
}
