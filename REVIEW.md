# Review focus

- Only report issues that affect behavior, data, API compatibility, security, or correctness of docs/examples.
- Do not report formatting, naming, style, dead code, or anything already covered by linters.
- Every finding must include: `file:line`, a concrete failure scenario (preferably a failing test), and whether it is pre-existing.
- At most 2 nits. Skip generated files (`dist/`, `dist-electron/`, `release/`, `node_modules/`, workspace `.smoo/` runtime data), lockfiles (`package-lock.json`), vendored code, and build output; only flag a lockfile if it is stale relative to the manifests.
- High-risk paths:
  - CI/release and build config: `.github/workflows/ci.yml`, `.github/workflows/release.yml`, `scripts/ci-local.mjs`, `scripts/release.mjs`, `scripts/trigger-workflow.mjs`, `package.json`, `package-lock.json`, `vite.config.ts`, `tsconfig.json`, `tsconfig.node.json`, `build/installer.nsh`
  - IPC boundary and preload: `electron/main.ts`, `electron/preload.ts`, `electron/types.ts`
  - Security, trust, approval, and document writes: `electron/pathSafety.ts`, `electron/mcpTrust.ts`, `electron/agentPermissions.ts`, `electron/documentService.ts`
  - Agent, MCP, Git, auto-update, CLI, and workspace persistence: `electron/agentSession.ts`, `electron/agentSessionStore.ts`, `electron/agentContext.ts`, `electron/modelContext.ts`, `electron/mcpConfig.ts`, `electron/mcpClient.ts`, `electron/mcpServer.ts`, `electron/mcpBridge.ts`, `electron/git.ts`, `electron/gitFallback.ts`, `electron/appUpdate.ts`, `electron/cli.ts`, `electron/workspaceStore.ts`, `electron/workspaceMeta.ts`, `electron/workspaceConfig.ts`, `electron/imageAssets.ts`, `electron/commands.ts`
  - Page format and save/rename semantics: `src/lib/pageTitle.ts`, `src/components/Editor/PageEditor.tsx`
- End with a summary counting findings by severity. If none, write: "No issues".
