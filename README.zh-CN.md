<!-- Modified for the Krypton fork, October 2026: application identity and runtime namespace. -->
<!-- Modified for the Krypton fork, October 2026: Mobile app section. -->
<!-- Modified for the Krypton fork, October 2026: README restructured around Krypton Cloud, comparison and features. -->
<!-- Modified for the Krypton fork, November 2026: community and support links, product screenshots. -->
<!-- Modified for the Krypton fork, November 2026: new header, intro and the self-learning section. -->
<!-- Modified for the Krypton fork, November 2026: Apps section, official apps are Krypton Cloud only. -->
<p align="center">
  <a href="https://krypton.bot"><img src="./apps/www/public/brand/krypton-mark.png" width="96" height="96" alt="Krypton Bot 标志"></a>
</p>

<h1 align="center">Krypton Bot：拥有自己电脑的开源自学习 AI 智能体团队</h1>

<p align="center"><strong>在真实电脑上工作、了解你的业务、每完成一个任务就变得更好的机器人。免费自托管，或在 Krypton Cloud 上几秒钟即可开始。</strong></p>

<p align="center">
  <a href="https://discord.gg/x455QKke2M"><img src="https://img.shields.io/badge/Discord-%E5%8A%A0%E5%85%A5%E7%A4%BE%E5%8C%BA-5865F2?logo=discord&logoColor=white" alt="加入 Krypton Bot 的 Discord 社区"></a>
  <a href="https://krypton.bot/support"><img src="https://img.shields.io/badge/%E6%94%AF%E6%8C%81-krypton.bot%2Fsupport-0F172A" alt="Krypton Bot 支持"></a>
  <a href="https://krypton.bot"><img src="https://img.shields.io/badge/%E5%AE%98%E7%BD%91-krypton.bot-2563EB" alt="krypton.bot 官网"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/%E8%AE%B8%E5%8F%AF%E8%AF%81-Apache--2.0-16A34A" alt="Apache-2.0 许可证"></a>
</p>

<p align="center">
  <a href="https://krypton.bot/sign-up"><strong>免费试用 Krypton Cloud</strong></a> &nbsp;·&nbsp; <a href="./docs/self-host.md">几分钟完成自托管</a><br>
  <a href="./README.md">English</a> | <a href="./README.zh-CN.md">简体中文</a> | <a href="./README.ja.md">日本語</a>
</p>

<p align="center"><sub>SPONSORED BY</sub></p>

<table align="center">
  <tr>
    <td align="center" width="50%">
      <a href="https://mailbux.com"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/sponsors/mailbux-white.png"><img src="./docs/sponsors/mailbux.png" height="44" alt="Mailbux"></picture></a><br>
      <sub><strong><a href="https://mailbux.com">Mailbux.com</a></strong><br>Business email hosting on your own domain, free to start</sub>
    </td>
    <td align="center" width="50%">
      <a href="https://cloudwish.com"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/sponsors/cloudwish-white.png"><img src="./docs/sponsors/cloudwish.png" height="30" alt="CloudWish"></picture></a><br>
      <sub><strong><a href="https://cloudwish.com">CloudWish.com</a></strong><br>Email, web hosting and FullSpeed servers for your business</sub>
    </td>
  </tr>
</table>

**Krypton Bot 为每个 AI 智能体提供一台真正的电脑，以及团队中的一个位置。**

- **每个机器人一台真正的电脑。** 一台带 Chromium 浏览器、终端和文件的私有 Linux 桌面。
- **像真人一样工作。** 它登录你的工具，点击和输入，然后带着结果回来。
- **从每个任务中学习。** 它记住你教的内容，并把行之有效的流程变成技能，越用越好。
- **整个团队一目了然。** 让多个机器人并行工作，实时观看任何屏幕，并随时接管。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/readme-hero-dark.png">
  <img src="./docs/readme-hero.png" width="1440" alt="Krypton Bot 控制台：机器人列表、正在把竞品价格整理成表格并设置每周例行任务的 Scout 机器人对话，以及机器人的实时电脑屏幕和例行任务">
</picture>

<table>
  <tr>
    <td align="center" width="33%"><img src="./docs/images/mobile-home.png" width="240" alt="Krypton Bot 手机应用：带角色和最新消息的机器人列表，例如负责市场调研的 Scout 和整理邮件的 Inbox"></td>
    <td align="center" width="33%"><img src="./docs/images/mobile-chat.png" width="240" alt="Krypton Bot 手机应用：Scout 机器人比较四款项目工具并推荐其中一款的对话"></td>
    <td align="center" width="33%"><img src="./docs/images/mobile-computer.png" width="240" alt="Krypton Bot 手机应用：团队电脑的实时屏幕，显示一份预算表格，并带有 Take control 按钮"></td>
  </tr>
  <tr>
    <td align="center"><sub>在 iPhone 和 Android 上使用你的机器人</sub></td>
    <td align="center"><sub>与任何机器人聊天</sub></td>
    <td align="center"><sub>观看它的电脑或随时接管</sub></td>
  </tr>
</table>

> 本文是[英文版 README](./README.md) 的中文翻译。链接的文档目前仅有英文版。

## 会学习、会进化的机器人

教一次，机器人就会记住。一种做法在真实任务中被验证有效后，就会变成整个团队都能复用的技能。每完成一个任务，机器人都会进步一点。

- **边工作边学习。** 像对新同事一样，在聊天中告诉或纠正机器人。它会自己把这条事实存入记忆，并在之后的对话和例行任务中想起来。
- **自己编写并完善技能。** 在默认的团队规则下，当一个流程在真实任务中奏效（最好两次）后，管理者机器人会把它保存为可复用的技能，
  并随着学到更多而更新。其他机器人会向管理者提出技能建议。
- **看你做一遍就会。** 选择 **Teach a task**，在录制时亲自在机器人的电脑上完成任务，机器人会把录制内容变成技能草稿，
  你审阅后保存即可。
- **分享学到的东西。** 技能对工作区中的每个机器人都可用。在输入框中输入 `/` 即可主动运行某个技能。
- **记住你的业务。** 每个机器人都有自己的 `MEMORY.md`，并通过运行在你自己机器上的内置 Supermemory 服务器按语义回忆。
  把记忆切换为 **Shared**，你的机器人就会共用一个团队记忆进行保存和回忆。参见[内置记忆](#内置记忆)。
- **按计划不断进步。** 例行任务会带着机器人目前学到的一切，重新执行早间收件箱整理之类的定期工作。
- **一切由你掌控。** 在 **Settings → Memory** 中查看、编辑或删除任何记忆，在 **Skills** 中编辑或删除任何技能；团队规则是可以修改的纯文本。

> **你：**"Acme 的周报要 PDF，不要表格。"<br>
> **记忆：** `Acme: weekly report as PDF` → **技能：** 在两次真实任务中奏效后生成 `/weekly-client-report` →
> **团队：** 每个机器人都能使用。

## Krypton Cloud：无需任何设置

**[在 krypton.bot 注册](https://krypton.bot/sign-up)**，几秒钟内你的工作区就准备好了。无需服务器，无需 Docker，无需安装。

- **无需设置。** 注册、打开工作区，立即开始给机器人派任务。
- **应用已内置。** 一键应用目录开箱即用，机器人马上就能连接各种工具。你也可以添加自己的 MCP 服务器，所有套餐均不限数量。
- **桌面端和移动端应用。** 一个账号通用于网页、Windows / macOS / Linux 桌面应用，以及 iPhone 和 Android 应用。
- **随时离开，随时回来。** 导出你的工作区，之后导入到开源版；也可以从开源版迁移到 Cloud。导出和导入支持双向。
  见[导出与导入](#导出与导入)。
- **你的数据已加密，且只属于你。** 工作区内容在静态存储时加密。在 **Pro** 和 **Max** 套餐中，你的机器人运行在
  **只有你使用、24 小时开机的私有隔离云电脑**上。

<table>
  <tr>
    <td align="center" width="50%"><img src="./docs/images/cloud-providers.png" width="420" alt="Krypton Cloud 的提供商设置：排在第一的 Krypton AI 额度，其后是 ChatGPT 和 Claude 订阅以及 DeepSeek API 密钥，各自带用量条"></td>
    <td align="center" width="50%"><img src="./docs/images/cloud-app-catalog.png" width="420" alt="Krypton Cloud 应用目录：按类别分组的集成，例如 Linear、Asana、Gmail 和 SendGrid，每个都有 Connect 按钮"></td>
  </tr>
  <tr>
    <td align="center"><sub>Krypton Cloud：按回退顺序排列的模型提供商，含 Krypton 额度</sub></td>
    <td align="center"><sub>Krypton Cloud：一键应用目录</sub></td>
  </tr>
</table>

**[在 Krypton Cloud 免费开始 →](https://krypton.bot/sign-up)**

## Krypton Cloud 与自托管对比

同一个应用，两种运行方式。自托管是完整的产品，没有任何功能被锁定。

|  | 自托管（本仓库） | [Krypton Cloud](https://krypton.bot/sign-up) |
| --- | --- | --- |
| 价格 | 免费，Apache-2.0 | 套餐：Free、MCP、Pro、Max |
| 机器人、聊天、例行任务 | ✓ | ✓ |
| 机器人电脑 | 你自己的硬件 | Pro 和 Max（Free 套餐没有云端电脑） |
| 技能目录（免费，无限制） | ✓ | ✓ |
| 机器人市场，由 Chief 帮你组建团队 | ✓ | ✓ |
| 内容静态加密 | ✓（默认开启） | ✓ |
| 工作区导出与导入 | ✓ | ✓（双向） |
| 自己的 MCP 服务器和 OpenAPI 工具 | ✓ 不限数量 | ✓ 所有套餐不限数量 |
| 网页、桌面端（Windows、macOS、Linux）和移动端应用 | 网页应用；桌面端和移动端需自行构建 | ✓ 官方应用 |
| 邮件和 Discord 支持 | ✓ | ✓ |
| 需要运行的服务器、Docker、虚拟机 | 由你运行 | 无，全部托管 |
| 24 小时开机的私有隔离云电脑 | 你自己的硬件 | ✓ Pro 和 Max，仅你使用 |
| 每个工作区内置 Supermemory | 运行在你的服务器上 | ✓ 托管 |
| 一键应用目录 | 自行添加服务器 | ✓ 已包含（Free：开源应用，每月 500 次目录调用） |
| 模型用量的 Krypton 额度 | 自带模型密钥 | ✓ Free、Pro 和 Max 含每月额度，可随时追加 |
| 套餐、用量计量、计费 | – | ✓ |
| 更新 | 自行合并和部署 | 自动 |

### 每个机器人都有一台计算机

**智能体与电脑**
- **电脑操作型智能体。** 每个机器人在完整的 Linux 桌面上工作，带有 Chromium、终端和文件系统，可以浏览网页、填写表单、运行命令和编辑文档。
- **观看或接管。** 打开任意机器人的实时屏幕跟随进度，想介入时随时接管鼠标和键盘。
- **私有或共享电脑。** 给机器人一台独立隔离的电脑，也可以让一组机器人共用团队电脑。
- **并行工作。** 多个机器人同时运行，可以委派给其他机器人，也可以为零散任务启动短期子智能体。

**长期可靠的队友**
- **持久的队友。** 机器人保留自己的对话、记忆、例行任务和历史，工作可以日复一日地延续。
- **例行任务。** 安排周期性任务，例如每天早上整理收件箱，或每小时生成报告。
- **内置记忆。** 通过运行在 Krypton 旁边的私有 Supermemory 服务器进行语义回忆，记忆不会离开你的服务器。见[内置记忆](#内置记忆)。
- **机器人市场。** 从现成的机器人开始，例如研究员、收件箱助手或开发者。Chief 排在最前：它是一个管理机器人，负责创建并运营你的其余团队。
- **技能目录。** 免费的技能目录，供机器人使用，没有限制。

**连接与定制**
- **自带模型。** 使用 OpenAI 或 Claude 登录，或连接其他提供商。在 Krypton Cloud 上也可以改用 Krypton 额度。
- **集成。** 通过 Composio 或 Pipedream Connect 连接应用，或添加任意远程 MCP 服务器或 OpenAPI 工具。
- **语音。** 与机器人对话、语音输入，或用 ElevenLabs、OpenAI、Cartesia、Fish Audio 或 Mac 服务器已安装的语音朗读回复。

**应用与安全**
- **网页、桌面端和移动端。** 一个账号通用于网页应用、Electron 桌面应用（Windows、macOS、Linux）和 Expo 移动应用（iPhone 和 Android）。网页界面支持九种语言。
- **静态加密。** 消息、记忆和文件在到达数据库或磁盘之前就已加密。见[内容加密](./docs/content-encryption.md)。
- **导出与导入。** 随时带走你的工作区。见[导出与导入](#导出与导入)。

## 工作方式

1. **创建机器人**，或从机器人市场选一个，并描述它的工作，例如“让我的收件箱保持清空”或“研究这些潜在客户”。
2. **给它任务**，可以在聊天中，也可以按计划。机器人规划工作，并用自己的电脑完成。
3. **查看结果。** 机器人汇报结果，需要决定时会询问你，并记住所学内容供下次使用。

## 导出与导入

**设置 → 导出与导入**（Settings → Export & import）可以把你的 Krypton 数据下载为一个可移植的归档，并在同一台或另一台服务器上导入。
它支持开源版与 Krypton Cloud 之间的双向迁移（自托管到 Cloud、Cloud 到自托管），也支持两个 Cloud 账号之间迁移。

- 可导出整个账号、所选工作区或所选机器人，支持完整导出或增量导出。
- 导入会先显示预览，然后在后台运行，并显示实时进度和需要处理的问题清单，可重试。
- 密钥永远不会包含在内；MCP 服务器导入后处于禁用状态，重新填写密钥后即可启用。账单、套餐、会话和设备永远不会导出。迁移到自托管时，Cloud 专属项目不会包含在内。

详情见[导出与导入规范](./docs/export-import-spec.md)。

## 内置记忆

每个机器人都有一个可读可编辑的 `MEMORY.md`。在此之上，Krypton 通过 [Supermemory](https://supermemory.ai) 按语义回忆过去的事实：

- **默认私有。** 每个自托管的 Krypton 服务器都在同一台机器内运行 Supermemory 的自托管服务器。记忆留在该服务器上，不需要模型或 API 密钥，每个机器人的记忆彼此分开。
- **开箱即连。** 安装后通过常规记忆设置自动连接，所以 **设置 → 记忆** 从第一天起就显示 Local 模式的 Supermemory，与每个机器人的 `MEMORY.md` 并列。你仍可在那里切换到 Supermemory Cloud 或 Serenity。
- **记忆随处可用。** 同一份记忆可通过 `/memory/mcp` 供 Claude、Cursor 或任意 MCP 客户端使用，也可通过 `/memory` 供任意 Supermemory SDK 使用，由服务器密钥保护。
- **固定并经过校验。** 服务器镜像与其他镜像一样经过校验和验证并固定版本；见[自托管指南](./docs/self-host.md#built-in-memory-supermemory)。

内置服务器是 Supermemory 的免费自托管版（闭源，每台服务器最多 10,000 个文档）。在 Krypton Cloud 上，记忆由我们托管，每个工作区一个 Supermemory 空间。

## 自托管快速开始

Krypton 运行在装有 Docker 的 Linux 服务器上，最好放在专用的 KVM 虚拟机中。你需要 Docker Engine 26 或更新版本（含 Compose 插件）、curl 和
OpenSSL，以及一个模型（提供商密钥、在应用中添加的连接，或你自己运行的模型服务器）。

```bash
mkdir -p krypton && cd krypton &&
# Use a download base pinned to a reviewed commit of this repository.
export KRYPTON_DOWNLOAD_BASE=https://raw.githubusercontent.com/kryptonbothq/kryptonbot/<reviewed-fork-commit>/infra/compose
curl -fsSLO "$KRYPTON_DOWNLOAD_BASE/install-images.sh" &&
bash install-images.sh
```

安装程序会生成带随机密钥的 `.env`，然后拉取并启动镜像。[自托管指南](./docs/self-host.md)涵盖所有者账号、模型和电脑提供商、记忆、备份和更新。
服务器由你运行、更新并连接你自己的应用。

不想运行服务器？[Krypton Cloud](https://krypton.bot/sign-up) 是同一个应用，几秒钟即可使用。

## 应用

| 官方应用（Krypton Cloud） | 自托管 |
| --- | --- |
| **iPhone：** [App Store](https://apps.apple.com/us/app/krypton-bot-ai-agents/id6828054375) | **网页：** 运行在你自己服务器上的完整网页应用，在手机浏览器中也能使用 |
| **Android：** Google Play，即将上线 | **桌面端：** 构建 `apps/desktop` 中的开源版本并指向你的服务器。见[桌面端指南](./docs/desktop-app.md)。 |
| **桌面端**（Windows、macOS、Linux）：[krypton.bot/download](https://krypton.bot/download) | **移动端：** 构建 `apps/mobile` 中的自托管应用，指向你的服务器，并使用你自己的推送密钥（Expo、Firebase、Apple）。见[移动端指南](./docs/mobile.md)。 |
| 登录即可使用。推送通知，以及桌面应用在你自己的电脑上运行命令等功能，开箱即用。 | |

官方应用只连接 krypton.bot。**随时迁移到 Cloud：** 在你服务器的 **Settings → Export & import** 中导出数据，再导入 Krypton Cloud。
见[导出与导入](#导出与导入)。

## Krypton 的新变化

- **加固的隔离。** 设计为在专用 KVM 虚拟机内运行，网络受到严格限制：机器人电脑可以访问互联网，但不能访问私有网络、宿主机或云元数据服务。
- **仅所有者访问。** 安装时创建一个所有者账号，公开注册保持关闭，会话使用 Secure、HttpOnly Cookie。
- **可靠性修复。** 隔离电脑上的桌面操作立即生效，不再卡到有人打开屏幕才超时。
- **固定且经审查的构建。** 部署使用按摘要固定的应用和电脑镜像，绝不使用会变化的标签。
- **可度量的性能。** 内置验收工具会在每次发布前测量桌面启动时间、输入延迟和多电脑负载。
- **内置记忆。** 每次安装都附带私有 Supermemory 服务器，通过标准记忆设置连接，可从 Claude 或任意 MCP 客户端访问。
- **服务器运维。** 可选的、带审计的 SSH 网关让机器人通过标准 MCP 设置在你管理的服务器上工作。密钥永远不会进入机器人的电脑。
- **始终保持最新。** 已合并最新的上游版本，采用有文档记录的重命名与合并流程。

## 技术栈

TypeScript、React 19、Vite、Tailwind CSS、Hono、oRPC、PostgreSQL、Prisma、Better Auth、Graphile Worker、Pi 智能体运行时、Docker、KVM、Electron 和 Expo。

## 常见问题

**什么是电脑操作型智能体？**
像人一样操作电脑的 AI 智能体：它读取屏幕、移动鼠标、输入文字，并使用普通的应用和网站，而不局限于 API。

**Krypton 是开源的吗？**
是的。Krypton 采用 Apache-2.0 许可，上游的版权和署名保留在 [NOTICE](./NOTICE) 中。

**自托管版本有限制吗？**
没有。本仓库就是运行 Krypton Cloud 的同一个应用。云端增加的是托管和管理服务（24/7 开机的私有隔离云电脑、托管记忆、应用目录、套餐和支持），并没有把功能留给云端独享。

**可以在 Cloud 与自托管之间迁移吗？**
可以。使用 **设置 → 导出与导入**，支持双向。见[导出与导入](#导出与导入)。

**在哪里获得帮助？**
加入我们的 [Discord 社区](https://discord.gg/x455QKke2M)，访问 [krypton.bot/support](https://krypton.bot/support)，或使用应用个人资料菜单中的 **Support**。欢迎通过 GitHub issue 提交缺陷和功能建议。

## 文档

- [自托管](./docs/self-host.md)
- [导出与导入](./docs/export-import-spec.md)
- [桌面应用](./docs/desktop-app.md)
- [移动应用（自托管）](./docs/mobile.md)
- [自托管配置](./docs/self-host-configuration.md)
- [自托管密钥](./docs/self-host-secrets.md)
- [登录与账号](./docs/self-host-accounts.md)
- [模型](./docs/self-host-models.md)
- [工具与集成](./docs/self-host-integrations.md)
- [电脑提供商](./docs/self-host-sandbox-providers.md)
- [Docker 电脑](./docs/self-host-docker-computers.md)
- [存储与加密](./docs/self-host-storage.md)
- [生产部署](./docs/self-host-production.md)
- [备份与恢复](./docs/self-host-backups.md)
- [升级](./docs/self-host-upgrading.md)
- [日志与监控](./docs/self-host-observability.md)
- [应用与客户端](./docs/self-host-clients.md)
- [计费](./docs/self-host-billing.md)
- [电脑运行时与隔离](./docs/computer-runtime.md)
- [内容静态加密](./docs/content-encryption.md)
- [上游维护](./docs/upstream-maintenance.md)
- [公开与云端仓库](./docs/cloud-repo.md)
- [参与贡献](./CONTRIBUTING.md)

## 社区与支持

加入 [Krypton Bot 的 Discord 社区](https://discord.gg/x455QKke2M)，访问 [krypton.bot/support](https://krypton.bot/support) 或发邮件至 support@krypton.bot，或通过 GitHub issue 提交缺陷和功能建议。请按照 [SECURITY.md](./SECURITY.md) 的说明报告漏洞，不要发布在公开 issue 中。

## 许可证

Krypton 采用 [Apache License 2.0](./LICENSE)。上游的版权和署名保留在 [NOTICE](./NOTICE) 中，每一处分支改动都列在 [docs/fork-modifications.json](./docs/fork-modifications.json) 中。

## 赞助商：Mailbux.com

[**Mailbux.com**](https://mailbux.com)：企业邮箱托管。
