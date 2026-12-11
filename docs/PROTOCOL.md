# 通信协议规范（HTTP + WebSocket）

> 本文件为前后端联机协议的唯一文本契约，所有类型与 `@karuda/shared` 严格同源。任何字段增删须先更新本文件与 `shared/src/types/protocol.ts`。

## 1. HTTP REST 接口

### 1.1 系统与健康检查
- `GET /healthz` → `200 OK` `{ "status": "ok" }`
- `GET /api/health` → `200 OK` `{ "status": "ok", "service": "karuda-server", "decksLoaded": number, "timestamp": number }`

### 1.2 用户模块（游客直进 + 注册登录 + 游客转正）
- `POST /api/auth/guest`
  - 请求体：`{ "nickname"?: string, "avatarEmoji"?: string }`
  - 响应：`{ "token": string, "user": UserIdentity }`
- `POST /api/auth/register`
  - 请求体：`{ "username": string, "password": string, "nickname"?: string }`
  - 响应：`{ "token": string, "user": UserIdentity }`
- `POST /api/auth/login`
  - 请求体：`{ "username": string, "password": string }`
  - 响应：`{ "token": string, "user": UserIdentity }`
- `POST /api/auth/upgrade`（Header: `Authorization: Bearer <guestToken>`）
  - 请求体：`{ "username": string, "password": string, "nickname"?: string }`
  - 响应：`{ "token": string, "user": UserIdentity }`
- `GET /api/auth/me`（Header: `Authorization: Bearer <token>`）
  - 响应：`{ "user": UserIdentity }`

### 1.3 牌库模块
- `GET /api/decks` → `{ "decks": DeckSummary[] }`
- `GET /api/decks/:deckId` → `{ "deck": KarutaDeck }`（**注**：对局外预览或牌库详情，不包含服务端私有校验数据）
- `POST /api/decks/import-zip`（`multipart/form-data`，字段 `file` + 可选 `strategy`、`deckId`）→ `{ "deck": DeckSummary, "importedCards": number, "skippedCards": number, "warnings": string[] }`
- `DELETE /api/decks/:deckId` → `204 No Content`（内置 `demo-synth-64` 不可删除）

### 1.4 大厅与房间模块
- `GET /api/rooms` → `{ "rooms": RoomSummary[] }`
- `GET /api/rooms/:roomId` → `{ "room": RoomDetail, "match": MatchStateSnapshot | null }`
- `POST /api/rooms` → `{ "room": RoomDetail }`（支持建房时选择 `initialBotDifficulty` 预配 Bot）
- `POST /api/rooms/join-by-code` → `{ "room": RoomDetail }`
- `POST /api/rooms/:roomId/join` → `{ "room": RoomDetail }`
- `POST /api/rooms/:roomId/leave` → `{ "status": "left" | "disbanded" }`
- `POST /api/rooms/:roomId/bot` → `{ "room": RoomDetail }`（房主增减 AI Bot）
- `POST /api/rooms/:roomId/start` → `{ "matchId": string, "room": RoomDetail, "match": MatchStateSnapshot }`
- `POST /api/rooms/:roomId/reset` → `{ "room": RoomDetail }`

### 1.5 媒体资源底座
- `GET /media/:deckId/:kind/:filename`
  - 响应头强制包含 `Access-Control-Allow-Origin`、`Cross-Origin-Resource-Policy: cross-origin`、`Accept-Ranges: bytes`、`Cache-Control: public, max-age=31536000, immutable`。

---

## 2. WebSocket 实时通道（`/ws`）

连接 URL：`ws(s)://<host>/ws?token=<guestToken>&roomId=<roomId>`

### 2.1 时钟校准与会话保活
| 方向 | 事件名 | Payload 结构 | 说明 |
|---|---|---|---|
| C → S | `clock:ping` | `{ clientSentMs: number }` | 周期性 NTP 校准 |
| S → C | `clock:pong` | `{ clientSentMs: number, serverNowMs: number }` | 客户端估算 `clockOffset` 与 `RTT` |
| C → S | `room:sync_request` | `{}` | 断线重连主动请求全量快照 |
| S → C | `room:snapshot` | `{ room: RoomDetail, match: MatchStateSnapshot \| null, serverNowMs: number }` | 全量状态恢复 |

### 2.2 备战阶段（`PREP`）与阶段管线通知
| 方向 | 事件名 | Payload 结构 | 说明 |
|---|---|---|---|
| S → C | `match:phase_changed` | `{ matchId: string, round: number, phase: GamePhase, phaseEndsAtServerMs: number }` | 包含一期 `PREP`/`DUEL`/`SETTLE` 及二期预留阶段 |
| C → S | `prep:move_card` | `{ cardId: string, targetSlotIndex: number }` | 在 0..17 槽位间移动或交换牌位 |
| C → S | `prep:ready` | `{ ready: boolean }` | 提前结束等待 |
| C → S | `prep:scout` | `{ targetUserId: string \| null }` | 切屏侦察指定玩家阵地（预留多桌扩展） |

### 2.3 对决阶段（`DUEL`）与并发抢牌仲裁
| 方向 | 事件名 | Payload 结构 | 说明 |
|---|---|---|---|
| S → C | `duel:prepare_tracks` | `{ tableId: string, tracks: Array<{ trackIndex: number, audioUrl: string, synthNotes?: number[] }> }` | 开战前下发本轮 3~4 首音频 URL 预加载 |
| C → S | `duel:audio_ready` | `{ tableId: string, trackIndex: number }` | 音频已解码入内存，解锁同步起播屏障 |
| S → C | `duel:track_start` | `{ tableId: string, trackIndex: number, playAtServerMs: number, timeoutAtServerMs: number, hintText?: string }` | 统一未来时间戳起播（正式局不含曲名，仅练习模式带 `hintText`） |
| C → S | `duel:swipe_commit` | `{ tableId: string, trackIndex: number, segments: SwipeSegment2D[], firstTouchServerMs: number, touchedCards: Array<{ cardId: string, firstTouchServerMs: number }> }` | 客户端上报连续线段与首次触碰时间 |
| S → C | `duel:resolution` | `{ tableId: string, trackIndex: number, outcome: KarutaResolutionOutcome, winnerId: string \| null, foulPlayerIds: string[], removedCardId: string \| null, revealedTitle: string, revealedWork: string, pendingSends: Array<{ fromUserId: string, toUserId: string, count: number }> }` | 6 种歌牌状态与送牌要求广播 |
| C → S | `duel:send_card_pick` | `{ tableId: string, cardId: string }` | 从自阵选择 1 张牌送往对手空位（叠加多次时逐张提交） |
| S → C | `duel:card_transferred` | `{ tableId: string, cardId: string, fromUserId: string, toUserId: string, newSlotIndex: number }` | 触发 3D 弧线飞牌动画 |

### 2.4 结算与调试指令
| 方向 | 事件名 | Payload 结构 | 说明 |
|---|---|---|---|
| S → C | `match:game_over` | `{ matchId: string, winMode: WinMode, rankings: Array<{ userId: string, rank: number, remainingCards: number, hp: number }> }` | 对局结束结算榜 |
| C → S | `debug:command` | `{ action: 'skip_phase' \| 'set_bot_difficulty', botDifficulty?: BotDifficulty }` | 仅开发环境启用，挂载于 `DevDebugPanel` |
