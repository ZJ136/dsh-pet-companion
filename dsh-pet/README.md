# dsh-pet 🐾

一只住在 DeepSeek Harness 里的桌面宠物，一百余个透明动画，可多开、能上桌面。

上游安装与完整文档：**<https://github.com/PC2005-cloud/dsh-pet>**

本配套适配分支（`@local/dsh-pet-companion`）：**<https://github.com/ZJ136/dsh-pet-companion>**

许可：代码 MIT；素材禁止商用；二创在公开渠道须署名（同上链接）。

## DSH 陪伴插件套件：可配套使用

本仓库是 ZJ136 的三个可配套 DSH 插件之一，可独立使用，也可与以下两个仓库组成完整链路：

| 插件仓库 | 负责什么 | 在配套组合中的关系 |
| --- | --- | --- |
| **[dsh-pet-companion](https://github.com/ZJ136/dsh-pet-companion)（本仓库）** | 上游 dsh-pet 的适配分支：宠物形象、动画、气泡、语音与桌面 helper | 可选的桌面入口。存在同 id 的伴侣档案时把文本、图片、碎碎念交给 `dsh-companion`；否则保留原生路径。 |
| [dsh-companion](https://github.com/ZJ136/dsh-companion) | 伴侣人格、真实 DSH 会话、可回应碎碎念、图片识图与伴侣面板 | 中间层。负责人格、会话和工具，使用回忆册工具，并把碎碎念回应保存为关系回忆和待确认候选。 |
| [dsh-memory-book](https://github.com/ZJ136/dsh-memory-book) | 本地优先的长期记忆、统一只读搜索、候选确认与独立 affect 分区 | 记忆底座。给伴侣会话提供记忆/情感工具，继续支持原生桌宠；伴侣接管的回合只保存片段，不重复抽取语义记忆。 |

三者通过 DSH Host 的可选服务协作，不是硬绑定：没有匹配伴侣时桌宠使用原生路径；回忆册不可用时伴侣仍可聊天；桌宠、伴侣、回忆册也都能单独安装。配套时让桌宠与伴侣档案使用同一 id（例如 `main`），推荐一起启用三者。

已验证配套版本：`dsh-pet-companion 0.4.14-companion.8` + `dsh-companion 0.5.0` + `dsh-memory-book 3.7.2`，运行于 DSH `0.4.0-alpha.1`。实现边界与验证记录见 [COMPANION-ADAPTER.md](./COMPANION-ADAPTER.md)。

## dsh-companion 适配分支

本分支包名为 `@local/dsh-pet-companion`（不是上游 `dsh-pet`），增加可选的 dsh-companion 对话/碎碎念桥接：当存在与宠物 id 相同的 companion 档案时，优先由 `ctx.companion` 生成；没有匹配档案时保留上游路径。详见 [`COMPANION-ADAPTER.md`](./COMPANION-ADAPTER.md)。
