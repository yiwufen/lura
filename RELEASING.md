# 发布流程（维护者指南）

本文是维护者执行 `@lihangcz/lura` 发布的简明操作清单。**版本号定级规则、多套版本体系及 1.0.0 准入条件的权威说明见 [docs/implementation.md §11.1](docs/implementation.md#versioning)**，本文不重复定义。

## 自动化载体

| 工作流 | 触发方式 | 产物与职责 |
| --- | --- | --- |
| [.github/workflows/ci.yml](.github/workflows/ci.yml) | `pull_request` / 手动 | 构建、主测试套件、两插件测试套件及 delegate 产物零漂移校验（零模型调用） |
| [.github/workflows/npm-release.yml](.github/workflows/npm-release.yml) | push `v*` tag / 手动补发 | tag 与版本一致性校验、默认分支祖先校验、构建打包、全量离线测试、npm OIDC 可信发布、GitHub Release（`.tgz` + `SHA256SUMS.txt`） |
| [.github/workflows/plugins-marketplace.yml](.github/workflows/plugins-marketplace.yml) | `main` 上 `plugins/**` 或 `packages/delegate/**` 变更 | 校验 `plugins/dsh-delegate` 零漂移后，将 `plugins/` 快照同步到 `yiwufen/lura-plugins` |
| [.github/workflows/website-image.yml](.github/workflows/website-image.yml) | push `main` | 构建并推送 `ghcr.io/yiwufen/lura-web`（标签为 `latest` 与 `sha-<short>`，与 npm 版本解耦） |

## 正式版 / 预发布版操作步骤

1. **确认基线与门禁**：确保所有待发布改动已合入 `main`，且 [.github/workflows/ci.yml](.github/workflows/ci.yml) 已绿。
2. **盘点变更并定级**：
   - 执行 `git log <上个正式版 tag>..HEAD` 逐项盘点用户可见变化。
   - 按 [docs/implementation.md §11.1](docs/implementation.md#versioning) 定级（修订 / 次版本 / 预发布 `beta.n`、`rc.n`；1.0 前破坏性变更升次版本并在说明中单列迁移步骤）。
   - 纯内部变更（文档、测试、CI、评估）不单独发版。
3. **准备发版 PR**：
   - 基于最新 `main` 新建 `release/vX.Y.Z` 分支。
   - 更新根目录 [package.json](package.json) 的 `version`（及锁文件，如有需要）；确保 `repository.url` 仍指向 `yiwufen/lura`（由 [scripts/check-release-binding.mjs](scripts/check-release-binding.mjs) 与 [test/release.test.ts](test/release.test.ts) 钉住）。
   - 若涉及命令参考变更，确认 `npm run skill:refs:check` 通过。
   - 在 PR 描述中写清本次变更盘点与定级依据，审阅合并到 `main`。
4. **在 `main` 上打 tag 并推送**：
   - 必须等发版 PR 合入 `main` 后，从最新 `main` 提交打 tag（不要在侧分支 tip 打 tag——工作流会拒绝祖先不含默认分支全部历史的 tag）。
   - tag 名必须为 `v<package.json version>`（如 `v0.13.0`）。

```bash
git checkout main
git pull origin main
git tag vX.Y.Z
git push origin vX.Y.Z
```

5. **核对发布结果**：
   - GitHub Actions `npm-release` 全部通过。
   - 正式版发布到 npm `latest`；预发布版 `x.y.z-<channel>.n` 发布到 `--tag <channel>`，GitHub Release 标记为 `--prerelease`。
   - 确认 GitHub Release 附件含 `.tgz` 与 `SHA256SUMS.txt`，并与 CI 留存的 `npm-tarball-vX.Y.Z` artifact 一致。

## 凭据与补发

- **OIDC 可信发布**：`npm-release.yml` 使用 npm Trusted Publisher（`id-token: write`），不配置长期 `NPM_TOKEN` 或 `NODE_AUTH_TOKEN`。流程变更须先合入 `main` 再打 tag，因为 Actions 读取 tag 所指提交上的 workflow 文件。
- **失败补发**：若某个已合入 `main` 的 tag 发布中断，可在 GitHub Actions 手动触发 `npm-release`（`workflow_dispatch`），传入该 `tag`。工作流具备幂等保护：npm 已存在同版本会跳过发布，GitHub Release 已存在同名资产会覆盖更新。

## 发布后检查

- 用 `npm view @lihangcz/lura version`（或对应 dist-tag）确认版本可见。
- 如包含 `plugins/**` 或 `packages/delegate/**` 变更，确认 `plugins-marketplace` 工作流同步成功。
