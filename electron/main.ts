import { app } from 'electron'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseCliIntent } from './cli'
import { runMcpStdioBridge } from './mcpBridge'
import { AppRuntime } from './appRuntime'
import { registerSmooSchemePrivileges } from './protocolHandler'
import { installAppLifecycle, installAppShutdownHandlers } from './appLifecycle'
import { registerAllIpc } from './ipc/registerAll'

registerSmooSchemePrivileges()

const appDir = path.dirname(fileURLToPath(import.meta.url))

const earlyCliIntent = parseCliIntent(process.argv, process.cwd())
if (earlyCliIntent.kind === 'mcp') {
  void runMcpStdioBridge()
    .then((code) => app.exit(code))
    .catch((error: unknown) => {
      process.stderr.write(`[smoo mcp] ${error instanceof Error ? error.message : String(error)}\n`)
      app.exit(1)
    })
} else {
  const runtime = new AppRuntime(appDir, { userDataDir: app.getPath('userData') })
  const gotSingleInstanceLock = app.requestSingleInstanceLock()
  if (!gotSingleInstanceLock) {
    app.quit()
  } else {
    installAppLifecycle(runtime)
  }
  installAppShutdownHandlers(runtime)
  registerAllIpc(runtime)
}
