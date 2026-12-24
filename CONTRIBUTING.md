# 参与贡献

感谢帮助改进 Smoo。

- 新功能或较大改动请先开 Issue 对齐范围；一个 PR 只做一件事，不要混入无关重构。
- Bug 修复请先补一个会失败的回归测试。
- 提交 PR 前运行完整检查，并把输出作为验证证据贴到 PR 描述中：

  ```bash
  npm run ci:local
  ```

  该命令依次执行 `npm run typecheck`、`npm test` 与 `npx vite build`，不会触发远程 CI。开发与打包命令见 `README.md`，需要 Node.js `>= 22.12.0`。
- 在 PR 描述中说明风险等级和回滚方式（revert 本 PR、关闭功能或重新发布上一版本）；高风险路径见 `REVIEW.md`。
- 欢迎 AI 生成的代码，但提交者必须理解并对其负责；AI 审查不能替代人工审查。
- 安全漏洞请勿公开提 Issue；请通过仓库启用的 GitHub 私密漏洞报告（Private Vulnerability Reporting）或私下联系维护者，不要公开披露细节。
- 外部贡献者的 PR 合并前需要人工审查；仅通过 CI 或 AI 批准不算审查通过。
- 面向用户的文档与 UI 文案使用简体中文；`AGENTS.md` 与 `REVIEW.md` 为英文技术文档。
- 用户可见的行为或用法变化需要同步更新文档；发布时在 `CHANGELOG.md` 汇总变更。
