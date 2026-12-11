# 《云顶歌留多 - the animation -》系统架构设计

> 本文档定义项目一期 MVP 与中长期自走棋演进的总体技术架构、模块边界、并发模型与编码约束。

## 1. 演进路线与架构分层

### 1.1 一期 MVP 与中长期规划边界
- **一期目标（1v1 闭环）**：游客直进 → 选择本地/导入牌组 → 建房或进房 → 2 名真人或 1 真人 + 1 Bot 完整完成一局 1v1 传统歌牌（含 3D 滑屏物理反馈与真实 `.zip` 牌组音频）。
- **二期及中长期方向（8 人自走棋大乱斗）**：
  - **全局血量制**：以每轮 1v1 净牌差计算扣血，不再只看先清零。
  - **固定个人阵容**：每轮战斗结束后阵容复位，选秀（Carousel）用于永久替换冷门盲区牌。
  - **海克斯大乱斗**：通过周期性三选一海克斯词条干预音画下发、碰撞箱、判定豁免与血量倍率。

### 1.2 三层核心隔离（Room → MatchInstance → DuelTable）
```text
Room（持久房间：房主、席位、配置、选牌库、Bot 管理）
 └── MatchInstance（单次对局：玩家状态 hp/fixedRoster/augments、PhasePipeline、RuleHooks）
      └── DuelTable[]（1v1 战斗桌：一期调度 1 张；二期扩展 8 人冷却轮转时并发调度 4 张）
```
- **核心收益**：一期将 1v1 玩法完全封装在 `DuelTable` 内；二期接入 8 人冷却池匹配器（`Matchmaker`）时，仅需在 `MatchInstance` 层并排拉起 4 张 `DuelTable`，1v1 战斗核心无需重写。

---

## 2. 四大业务模块 + 两大技术底座

前后端外围与运行时能力均围绕 **4 大业务模块 + 2 大技术底座** 组织，目录与职责严格一一对应：

| 类别 | 模块名称 | 服务端 (`server/src/`) | 客户端 (`client/src/`) | 一期职责与二期预留 |
|---|---|---|---|---|
| 业务模块 1 | **用户模块** | `modules/user/` | `modules/user/`, `ui/user/` | 一期免注册游客 Token；预留正式账号升级与战绩持久化 |
| 业务模块 2 | **牌库模块** | `modules/deck/` | `modules/deck/`, `ui/deck/` | `DeckRepository` 接口抽象；一期读本地标准牌组，预留在线“牌库社区” CRUD |
| 业务模块 3 | **大厅与房间** | `modules/lobby/` | `modules/lobby/`, `ui/lobby/` | 房间列表、建房/进房、选牌库、房主管理、一键增减 Bot |
| 业务模块 4 | **游戏核心** | `modules/game/` | `modules/game/`, `ui/game/` | `MatchInstance` / `DuelTable` / `PhasePipeline` / `RuleHooks` / `BotAgent` |
| 技术底座 1 | **实时通信与会话** | `infra/realtime/` | `infra/realtime/` | Fastify + 原生 `ws`、心跳保活、断线重连全量快照恢复、NTP 时钟同步 |
| 技术底座 2 | **媒体资源** | `infra/media/` | `infra/media/` | `/media/*` 静态服务、严格 CORS + `Accept-Ranges`、128kbps MP3 标准化管线 |

---

## 3. 前后端与 3D 引擎解耦红线

1. **权威服务端 + 瘦客户端**：所有发牌、局部牌河抽取、并发抢牌仲裁、时钟基准与胜负结算全部由 `server/` 驱动；未揭示的提示文本（`revealHint`）仅在服务端保留，防客户端抓包作弊。
2. **UI 与 3D 引擎严格隔离**：
   - `client/src/engine3d/` 仅允许依赖 `three` 与 `@karuda/shared`，**严禁导入 React、DOM 业务弹窗或 `ui/` 组件**。
   - `client/src/ui/` 仅负责 2D HUD（大厅、备战栏、送牌弹窗、调试面板），**严禁直接导入 `three` 或操作 Mesh/Scene**。
   - 两者通过 `modules/game/` 持有的 `BoardController` 外观（Facade）与受控事件回调通信。
3. **集中配置驱动**：一切场地尺寸、手掌倍率、超时秒数、血量初值统一定义在 [gameConfig.ts](file:///c:/Users/Toki/Documents/My%20Projects/ag/karuda/shared/src/config/gameConfig.ts)，严禁硬编码散落各处。
4. **单文件行数红线**：单个源码文件严格控制在 **400 行以内**；任何协议修改必须同步更新 [PROTOCOL.md](file:///c:/Users/Toki/Documents/My%20Projects/ag/karuda/docs/PROTOCOL.md) 与 `shared/`。

---

## 4. 音频管线、同步与并发仲裁模型

1. **128kbps MP3 全端统一标准**：通过 `tools/deck-adapter` 导入 `.zip` 牌组包时统一转码为 `128kbps MP3 (44.1kHz)`，确保 iOS Safari 与桌面浏览器均可被 Web Audio API `decodeAudioData` 零故障解码。
2. **CORS 与纹理安全**：`/media/*` 统一输出 `Access-Control-Allow-Origin` 与 `Cross-Origin-Resource-Policy: cross-origin`，保证 Three.js `TextureLoader` 与 Web Audio `fetch` 不触发画布污染。
3. **时钟校准与预加载屏障**：客户端通过 `clock:ping` / `clock:pong` 计算 `clockOffsetMs`；每曲播放前客户端解码缓存就绪并上报 `audio:ready`，服务端以统一未来时间戳 `playAtServerMs` 触发同步起播。
4. **连续线段判定与 180ms 并发仲裁窗**：客户端使用 `shared/src/physics/swipeGeometry.ts` 做连续线段扫掠判定，回传**首次触碰目标牌的校准时间戳**；服务端开启 `arbitrationWindowMs`（默认 180ms）微收集窗，精确支持“双方同等误触抵消”与“敌阵抢牌 + 对手跨阵误触送牌叠加”。
