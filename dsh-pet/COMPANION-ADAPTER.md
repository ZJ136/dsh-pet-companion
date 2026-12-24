# dsh-companion 适配分支

这个分支基于上游 dsh-pet `v0.4.14`（`41adc39`），只增加可选的 **dsh-companion 生成桥接**。桌宠窗口、动画、气泡、语音、设置页和大部分记忆逻辑仍沿用上游。核心的人格、会话、记忆工具和碎碎念限制留在 `@local/dsh-companion`。

## 包身份与安装

- package：`@local/dsh-pet-companion`，版本 `0.4.14-companion.8`，`engines.dsh: ^0.4.0-alpha.1`（`.1` 针对 0.3.0-rc.4，`.2`/`.3` 适配与修复 0.4，`.4` 完全由伴侣接管聊天与碎碎念，`.5` 固定软糯童声音色补丁的可重复构建，`.6` 协调记忆所有权、跳过无用召回并给桥接碎碎念加超时，`.7` 让桌宠忽略伴侣面板专用线程，`.8` 静音桌宠系统弹窗的 OS 提示音）
- patch row / client module id：`dsh-pet-companion` / `@local/dsh-pet-companion`
- 与上游 `dsh-pet` **不要同时启用**：两者会竞争 `petApi7340` 和桌宠 helper。切换时先禁用旧项，再启用另一个。
- 数据目录仍是 `$DSH_HOME/dsh-pet`，沿用现有的宠物配置、气泡和聊天记录。

## 桥接规则

- 参数 id 按 **pet id = companion id** 匹配，例如宠物 `main` 对应 companion 档案 `main`。没有 companion 服务、没有该 id 的档案，或没有匹配到宠物时，完全走 dsh-pet 原有路径。
- 纯文本对话：`chatWithPet` → `ctx.companion.chatAndWait(petId, 原始用户文本)` → dsh-pet 仍负责写回气泡和自身聊天记录。传给 companion 的是**原始用户文本**，不是 dsh-pet 的 `recall` provider 改写后的 `userText`；companion 使用自己的会话、人格和记忆。接管分流发生在第三方 `recall` 之前，companion 不再为一个不会使用的召回结果等待，也不会因慢/失败的 provider 受阻。
- 带图片的对话：把已经由宿主附件服务校验并落盘的 `PetImageRef` 作为 `images` 送入 `companion.chatAndWait`；图片不再回退到原生模型。companion 0.4.0 可为每个伴侣配置独立 `visionModel`，仅对带图消息按原版 dsh-pet 的方式直接调用 `ctx.llm.stream` 发送真实图片块，并把有标签的观察交给伴侣自己的会话；普通文字聊天仍用当前会话模型。没有可用识图结果且会话模型纯文本时，才在记录中保留图片并诚实说明这次没看到。
- 完全接管：匹配到 companion 档案后，所有文本/图片聊天、周期与手动碎碎念、梦话都走 companion；生成失败保持结构化错误且不静默回退原生模型。原生路径只在没有 companion 服务或没有匹配档案时保留。
- 档案存在但 companion 生成失败/超时/没有文本：返回结构化的 `generate-error`，**不静默回退**到另一套人格。
- 普通碎碎念和梦话：调用 `ctx.companion.whisper(petId, { context?, instruction?, kind? })`。配图词和说明作为背景 context 传入，返回时保留 dsh-pet 选中的 `image` 名字；梦话把 `SLEEP_TALK_INSTRUCTION` 透传为 `instruction`，并显式传 `kind: "sleep-talk"`。周期碎碎念传 `kind: "whisper"`，手动触发传 `kind: "manual"`；只有非梦话且 companion 启用 memoryEnabled 时才进入可回应/可升级窗口。
- companion 的 whisper 开关、冷却和人格优先于 dsh-pet 的 `whisperPrompt`/`whisperModel`；如果 companion 返回 disabled/throttled，就按失败处理，**不再另调一次旧模型**。
- dsh-pet 自己的本地聊天镜像/气泡/表情包/动作解析仍在 Host 和 Client 中。匹配 companion 时第三方 `recall` 不运行；落盘后仍调用已配置 provider 的 `capture`，并带上内部可选提示 `companionManagedMemory: true`。回忆册 provider 收到该提示时只记录 episode，不再重复抽取候选/显式记忆（伴侣自己的记忆工具与碎碎念回应捕获负责语义记忆）；不带提示的原生回合保持原行为。
- 桥接使用已有的 companion allowlist，不新增工具、不扩大权限；`companion_manage` 仍不在 companion chat 中。

- `.8`（提示音隔离）：`.7` 已确保伴侣面板线程不产生任何桌宠通知帧，但其他普通 DSH 会话（包括当前主对话）的系统通知仍会由操作系统播放「滴咚」提示音。`new Notification` 现固定传入 `silent: true`，保留弹窗、标题/正文/图标和点击跳转，只关闭 OS 提示音；需要声音时由用户独立开启的语音播报负责。新增 `notificationOptions` 纯函数及测试。
- `.7`（通知隔离）：DSH 的 `origin: "side"` 会话用于侧栏侧聊和 companion 的面板专用日常对话。此前桌宠只过滤 `subagent`，仍会把这类隐藏线程当作普通会话写入工作档位并发送“对话完成”通知。现在 `shouldNotifySession` 排除 `side`，工作状态监听在入口整段忽略 `side` 事件，`agent/error` 也按 `agent.session.header.origin === "side"` 静默；普通顶层工作会话及真实子代理行为保持不变。目标测试 49 项通过；完整测试 3257 项通过、1 项跳过；typecheck、eslint 和重新构建通过。
- `.6`（协调性修复）：companion 成功生成的回合带 `companionManagedMemory`，回忆册只保留 episode；同一句“我喜欢窗边的薄荷”从修复前 `pet:main` + `user` 两条同文候选变成仅一条 `user` 候选，同时保留关系事件与 episode。第三方召回在 companion 分流前不调用；companion whisper 增加 30 秒总超时/取消传播，桥接传 30 秒 signal，reasoning 模型不再被小额 maxTokens 截断。TypeScript、eslint、循环依赖检查和完整测试均通过（3253 项通过、1 项跳过）；伴侣 30 项、回忆册 67 项通过。
- `.5`：`pnpm run bundle` 会在 tsdown 之后自动执行 `scripts/dsh-pet-soft-voice.mjs`，把「软糯童声」提供者重新注册到编译产物；此前一次 bundle 覆盖了该补丁，配置仍是 `soft/ruannuo` 但下拉里不再出现提供者。已恢复并在实机确认「软糯童声」及「软糯女孩 ✓」可见；`postbuild` 也挂了同一守卫，配置里的 `soft/*` 选择会被保留。
- companion 0.4.0 验证（2026-12-24，DSH 0.4.0-alpha.1）：原版 dsh-pet 直接调用 `ctx.llm.stream` 发送图片；当前自定义 `token-… / deepseek-v4.1-flash-1214` 只声明 `[text]`，内置 `deepseek-account / deepseek-flash` 声明 `[text,image]`。用合成图经 companion 的真实 `visionModel` 路径验证：准确识别红圆、绿三角、蓝方块及 `VISION TEST 7Q`，约 2.6 秒；转录只显示主人原话、图片与识图模型标注，隐藏内部观察提示。现有伴侣 `main` 已选择该内置识图模型，人格、碎碎念配置和当前会话映射保持不变。临时测试数据已清理。\n- `.4`：桌宠发图片时不再绕回原生模型；全部会话生成由伴侣接管。伴侣会把过期前的主人回复绑定到对应碎碎念，保存为关系回忆，并只从主人回复中保守提取长期事实候选。宿主的 `/chat` 仍保留本地镜像用于兼容旧记录与删除管理，权威会话记录和统一查看入口在伴侣面板。

## 关键代码

- `src/host/companion-bridge.ts` — 可选服务查找、档案匹配、chat/whisper 转发和失败语义；所有调用都在 try/catch 内。
- `src/host/plugin/chat-memory.ts` — `generateReply` 优先调用 companion，`publishWhisper`/`publishSleepTalk` 传入 `petId`。
- `src/host/chat.ts` / `src/host/whisper.ts` — 增加可选的 `petId` 字段。
- `src/host/companion-bridge.test.ts` — 6 个 Node 单元测试。

## 构建与检查

```sh
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm run bundle
pnpm run build:desktop-core   # 必须：生成被 git 忽略的 runtime/electron-helper/shared-core.js，否则桌面 helper 窗口空白
node --experimental-strip-types --import ./scripts/test-register.mjs --test src/host/companion-bridge.test.ts
```

`pnpm run bundle` 生成 `lib/`（git 忽略），随后自动应用 `scripts/dsh-pet-soft-voice.mjs` 的软糯童声补丁并校验语法；`pnpm run build` 的 `postbuild` 也会补打。正式打包仍用上游的 `pnpm run build`/`prepack` 链。若构建输出结构变化导致锚点找不到，脚本会明确失败而不是留下无音色的产物。

## 实机验证记录（2026-12-23，DSH 0.3.0-rc.4）

- 临时禁用上游 dsh-pet，安装并启用本 fork；`include:dsh-pet-companion` 为 active，桌宠 helper 正常启动。
- 创建临时 companion `main`（结束后删除）。通过 DSH 页面上下文的已鉴权 `POST /dsh-pet-7340/chat?pet=main&surface=desktop` 发送只要求 `PET_BRIDGE_OK` 的消息：返回 `{ok:true,text:"PET_BRIDGE_OK"}`；Host 日志记录 `对话由 dsh-companion 生成 pet=main`；`getConversation` 返回 `session-291858d4-1da2-41ad-ba39-775e460fdd8a` / `presetId: companion-main`。
- `POST /dsh-pet-7340/whisper?pet=main&surface=desktop` 返回 200（`text` 15 字，`image` 保留）；紧接着调用 companion whisper 返回 `skipped: true, reason: throttled, retryInMs: 60000`，证明这次碎碎念消耗了 companion 的冷却。
- 测试前把 `memory.provider` 临时设为 `native` 以避免污染 Memory Book，并关掉自动碎碎念；测试后原样恢复配置（SHA-256 校验一致）。只删除了本次新增的 dsh-pet 对话轮次（按 ts 删除 2 条），Memory Book 的 episodes 仍为 2、entries 仍为 0。
- 临时 companion、会话、store 已清理；上游 dsh-pet 已重新启用，fork 保留安装但禁用。

## DSH 0.4.0-alpha.1 兼容性

- `.2` 只增加 `engines.dsh: ^0.4.0-alpha.1` 并更新版本/文档；未改变桥接逻辑。
- 2026-12-23 在 DSH 0.4.0-alpha.1 上临时禁用原版 dsh-pet 并启用本 fork：插件行为 `active`，fork 的桌面 helper 在本目录启动，页面上下文的已鉴权 `GET /dsh-pet-7340/state?pet=main` 返回 200；随后已关闭原版 dsh-pet 恢复。
- `.3` 修复 DSH 0.4 设置弹窗的遮罩挡住插件浮层的问题：显示位置/音色/模型下拉、右键菜单选择器、提示气泡与确认弹窗改为用 `createPortal` 挂到 `document.body`，并把浮层层级提到宿主遮罩之上。设置 → 桌宠配置 → 显示位置 的四个选项已实测可命中；桌面右键 → 显示位置 的四项也通过真实鼠标事件复核。
- `.4` 节点验证：伴侣面板显示真实 DSH 会话、旧桌宠存档、历史图片与碎碎念；临时伴侣的真实模型碎碎念在有效时间内回应后写出 pet-scope active 关系事件和 user-scope 候选；当前不支持图片输入的模型仍由 companion 接管图片消息，返回诚实说明并在记录中保留图片与原文字。测试临时会话与测试记忆已清理。

## 当前边界

`.4` 已完全接管匹配档案的全部会话生成，包括文本、图片和碎碎念：图片失败或 companion 失败不会自动回退原生模型；dsh-pet 的 UI/表情包/动作渲染仍保留原逻辑。桌宠本地聊天镜像继续为原聊天窗和删除管理保留兼容性，权威会话与统一记录入口是伴侣面板。companion 0.4.1 为带图消息提供可选的独立 `visionModel`；配置并成功识别时，伴侣自己的会话只收到带标签的观察，普通文字仍走原会话模型。只有未配置可用识图结果且当前会话模型也不接受图片时，才在同一会话内降级为说明“看不到图”的文本输入，同时图片仍保存和显示在记录中。上游 dsh-pet 更新时需要手工合并这套小范围改动。
