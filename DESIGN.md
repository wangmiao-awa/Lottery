# 抽奖软件 · 设计文档

| 项目 | 内容 |
|---|---|
| 文档版本 | 1.0 |
| 状态 | 设计已定稿，算法已验证 |
| 最后更新 | 2026-12-09 |
| 目标平台 | Windows 10/11 x64 |
| 交付形态 | 绿色版为主（免安装），安装包为辅 |

### 已确认的环境配置

| 项 | 值 |
|---|---|
| .NET SDK | 10.0.401 ✅ |
| Node.js | v24.15.0 ✅ |
| Visual Studio | Community 2026（需装「使用 C++ 的桌面开发」） |
| Git | 尚未初始化 |
| 仓库可见性 | **公开** |
| CI | **无**（本机手动发布） |

---

## 目录

0. [决策速览](#0-决策速览)
1. [产品目标与不变量](#1-产品目标与不变量)
2. [核心原则：结果先行](#2-核心原则结果先行)
3. [技术选型](#3-技术选型)
4. [系统架构](#4-系统架构)
5. [目录结构](#5-目录结构)
6. [数据模型](#6-数据模型)
7. [随机与公平性](#7-随机与公平性)
8. [转盘渲染](#8-转盘渲染)
9. [音频引擎](#9-音频引擎)
10. [状态机](#10-状态机)
11. [ProMax 动效导演](#11-promax-动效导演)
12. [喜报](#12-喜报)
13. [控制台](#13-控制台)
14. [更新系统](#14-更新系统)
15. [分发与免签名](#15-分发与免签名)
16. [持久化与崩溃恢复](#16-持久化与崩溃恢复)
17. [工程组织](#17-工程组织)
18. [里程碑与验收标准](#18-里程碑与验收标准)
19. [风险登记册](#19-风险登记册)
20. [未决问题](#20-未决问题)
- [附录 A：口令速查表](#附录-a口令速查表)
- [附录 B：算法伪码](#附录-b算法伪码)

---

## 0. 决策速览

下表是本文档所有已锁定的决策，实现时以此为准。

| # | 决策点 | 结论 |
|---|---|---|
| D1 | 技术栈 | Electron + TypeScript + React + PixiJS(WebGL) + Web Audio API |
| D2 | 核心原则 | **结果先行**：先算中奖者，动画只负责演出 |
| D3 | 人数规模 | 45–60 人 |
| D4 | 转盘形态 | **视窗环**：22 个槽位，底部换名，字号 26–28px |
| D5 | 单次模式 | 纯有放回随机，**不改任何标记**，可连续抽中同一人 |
| D6 | 窗口模式 | 本窗口内不重复，`windowDrawn` 标记，关窗清空 |
| D7 | 永久模式 | 本轮内不重复，全员抽完后**弹窗确认**再开新一轮 |
| D8 | 权重 | 整数权重，扇区**等大**，不可视化，控制台显示概率百分比 |
| D9 | 版本显示 | `版本 v1.4.2 · build 20261209` + `运行码 1.0.XXXXXXXX` |
| D10 | 口令算法 | 取运行码 8 位随机块的**第 3、4 位**，`(d₃d₄ + 7) mod 100` |
| D11 | ProMax | 数据驱动时间轴：假停 → 倒转 → 多转 → 贴分界线 |
| D12 | 启动器 | C# .NET 10 NativeAOT 单文件 exe |
| D13 | 更新 | 版本化目录 + GitHub Releases + 恒定资产名 + ECDSA P-256 签名 |
| D14 | 签名证书 | **不购买**，靠 MotW 解除锁定指引规避 SmartScreen |
| D15 | 仓库 | **公开**，无 CI 自动构建（本机手动发布） |
| D16 | IDE | Visual Studio Community 2026（C# 侧） |

---

## 1. 产品目标与不变量

### 1.1 目标

在教室 / 会场 / 舞台环境下，用一台 Windows 机器 + 投影，完成**可信、好看、不会现场翻车**的抽奖。

### 1.2 不变量（任何实现都不得违反）

以下四条是产品的"宪法"，评审和测试都以它们为基准：

| 编号 | 不变量 | 验证方式 |
|---|---|---|
| **I1** | **公平性**：结果由密码学安全随机源决定，且可由 `(seed, nonce, 参与池, 权重)` 完全复现 | 单元测试 + 卡方检验 + 离线回放脚本 |
| **I2** | **演出不改结果**：动画、音效、ProMax 动效、跳过操作，一律不改变 `chosenId` | 属性测试：随机 1000 次动画参数，`chosenId` 恒定 |
| **I3** | **数据安全**：程序更新永不覆盖 `data/`；抽取前自动快照；断电不产生"算不算已中"的糊涂账 | 故障注入测试（强杀进程 / 断网 / 磁盘满） |
| **I4** | **现场可控**：任何动效可跳过（ESC），任何误操作可撤销（Ctrl+Z），任何卡死可重启恢复 | 人工演练清单 |

> **M1 实现状态**：I1、I2 已由 78 项自动化测试锁定，全部通过。见 §18.4。

### 1.3 非目标

明确不做，避免范围蔓延：

- 不做联网多人同时抽奖
- 不做云端同步 / 账号体系
- 不做移动端
- 不做直播推流集成
- 不做抽奖结果的区块链存证（可验证性用本地哈希链足够）

---

## 2. 核心原则：结果先行

### 2.1 原则陈述

> **中奖结果在领域层用 CSPRNG 先算出，转盘动画只是把这个既定结果"演"出来。**

### 2.2 为什么这条是地基

如果反过来让"转盘停在哪算哪"，以下功能**全部无法实现**：

| 功能 | 为什么需要结果先行 |
|---|---|
| ProMax 假停 | 假停落点是随机的诱饵，真落点是算好的 |
| ProMax 贴分界线 | 必须精确落在 `winner` 与邻居的边界上 |
| 权重 | 扇区等大，视觉上无法体现权重，只能靠算 |
| 可验证性 | 事前公示 `seedCommit`，事后揭示 `seed`，必须能复算 |
| 崩溃恢复 | 断电后重开要能确认"这奖算不算数" |
| 窗口 / 永久模式 | 参与池是动态的，转盘上的名字会换 |

### 2.3 数据流

```
[领域层]  CSPRNG → 加权抽样 → chosenId ──┐
                                          │
[编排层]  规划动画 → (turns, profile,     │
                      queuePhase, ...) ◄──┘
                          │
[渲染层]  消费 DrawRecord → 转盘 / 乱码 / 粒子
[音频层]  消费速度曲线   → tick 调度 / 结束音
```

**关键约束**：`render` 和 `audio` 只读 `DrawRecord`，不得写回。它们不知道、也不关心"应该"是谁。

### 2.4 代码层面的强制手段

```ts
// domain/draw.ts
export interface DrawRecord {
  readonly chosenId: string;      // 唯一权威
  readonly animation: AnimationPlan;
  // ...
}
```

`DrawRecord` 全字段 `readonly`；`render` 层拿到的类型里**不包含**修改结果的能力。用 TypeScript 的 `readonly` + ESLint 规则 `no-param-reassign` 双重保险。

---

## 3. 技术选型

### 3.1 方案对比

| 方案 | 体积 | 动效 / 音频 | 覆盖式更新 | 结论 |
|---|---|---|---|---|
| **Electron + Web 栈** | ~150 MB | WebGL + WebAudio 最强 | 天然契合版本化目录 | ✅ **选用** |
| Tauri (Rust + WebView2) | ~8 MB | 渲染同样好，Rust 侧成本高 | 需自写 | 备选（体积敏感时） |
| WPF / WinUI | ~50 MB | 炫酷动效成本高，音频合成麻烦 | 麻烦 | ❌ |
| 纯网页 / PWA | 0 | 最好 | 更新最爽，但本地数据、离线覆盖、全屏独占不好控 | ❌ |

**选 Electron 的理由**：转盘、粒子、§k 乱码、CS 式 tick 音效，本质都是"高频重绘 + 实时音频合成"，Web 平台在这两件事上没有对手。而版本化目录结构让 Electron 体积大这个缺点几乎消失（只更新 `app/` 载荷）。

### 3.2 依赖清单

| 层 | 依赖 | 说明 |
|---|---|---|
| 运行时 | Electron 3x | 主进程 + 渲染进程 |
| UI | React 19 | 控制台、覆盖层 |
| 渲染 | **PixiJS 8** | 转盘、乱码层、粒子 |
| 音频 | **Web Audio API**（原生） | 不用第三方库，需要样本级调度 |
| 状态 | Zustand | 轻量，避免 Redux 样板 |
| 构建 | Vite + electron-builder | |
| 测试 | Vitest + Playwright | 领域层单测 + 端到端 |
| 启动器 | **.NET 10 NativeAOT** | 零运行时依赖 |

**刻意不用**：

- `electron-updater` —— 依赖 NSIS + blockmap，与"版本化目录 + 离线覆盖 + 回滚"模型不兼容
- 任何 UI 组件库 —— 炫酷主题需要完全自定义
- 任何随机库 —— 必须自己实现并测试

### 3.3 环境现状

| 工具 | 版本 | 状态 |
|---|---|---|
| .NET SDK | 10.0.401 | ✅ 已装 |
| Node.js | v24.15.0 | ✅ 已装 |
| Visual Studio | Community 2026 | 需确认「使用 C++ 的桌面开发」工作负载（NativeAOT 依赖） |
| Git | — | 尚未初始化仓库 |

---

## 4. 系统架构

### 4.1 四层架构

```
┌─────────────────────────────────────────────────────────┐
│  platform/   Electron 主进程                             │
│  ├─ 窗口管理（主屏 / 副屏 / 全屏）                        │
│  ├─ 路径解析（ROOT 抽象）                                │
│  ├─ 更新客户端（下载 / 校验 / 暂存）                      │
│  └─ IPC 桥（contextBridge，无 nodeIntegration）           │
├─────────────────────────────────────────────────────────┤
│  app/        编排层                                       │
│  ├─ 状态机（idle → spinning → decel → revealed）          │
│  ├─ 命令（start / stop / skip / undo / reset）            │
│  └─ 持久化（原子写 / 快照 / 崩溃恢复）                    │
├─────────────────────────────────────────────────────────┤
│  domain/     纯 TS，零 UI 依赖，100% 可单测                │
│  ├─ rng.ts        CSPRNG + 拒绝采样 + 可验证种子          │
│  ├─ roster.ts     人员、权重、轮次(epoch)                 │
│  ├─ policy.ts     single / window / permanent 选取策略    │
│  └─ draw.ts       DrawRecord + 回放                       │
├─────────────────────────────────────────────────────────┤
│  render/ + audio/   表现层（只读 DrawRecord）             │
│  ├─ wheel/        分层画布 + LOD + 队列初相               │
│  ├─ scramble/     §k 字形图集                             │
│  ├─ fx/           ProMax 时间轴 / 粒子 / 喜报             │
│  └─ tickEngine.ts 转速驱动的滴答调度器                    │
└─────────────────────────────────────────────────────────┘
```

### 4.2 分层规则（强制）

| 规则 | 理由 |
|---|---|
| `domain/` 不得 import React / Pixi / Electron | 保证公平性可脱离界面测试与审计 |
| `render/` 不得写回领域状态 | 保证 I2（演出不改结果） |
| `platform/` 不得包含业务逻辑 | 主进程越薄，越不容易出安全事故 |
| 渲染进程禁用 `nodeIntegration`，启用 `contextIsolation` | 防 XSS 提权；人员名单是本地文件 |
| 所有 IPC 走白名单通道 + zod 校验 | 防止渲染进程被注入后任意读写磁盘 |

### 4.3 进程与窗口模型

```
main (主进程)
 ├─ win-main     观众屏：转盘 + 结果（全屏，无边框）
 ├─ win-console  控制台（可选，副屏或隐藏窗口）
 └─ launcher     （外部进程）Lottery.exe → 拉起 Electron
```

**双屏模式**：`win-main` 放在扩展屏全屏，`win-console` 放在主屏窗口化。通过 `screen.getAllDisplays()` 判定，单屏时控制台以覆盖层形式出现在同一窗口内。

---

## 5. 目录结构

### 5.1 运行时（用户看到的）

```
Lottery/                        ← 解压即用，整棵树可搬移
  Lottery.exe                   ← C# NativeAOT 启动器（~2–3 MB）
  portable.flag                 ← 存在即判定为绿色版
  app/
    1.4.2/                      ← Electron 载荷（版本化）
      Lottery.exe
      resources/app.asar
      integrity.json            ← 文件清单 + SHA256
    1.4.1/                      ← 保留上一版用于回滚
  data/                         ← ★ 永不覆盖：人员/历史/设置/备份
  updates/
    inbox/                      ← 离线更新包投放处（用户丢 zip 进来）
    staged/                     ← 下载校验完成，等待启动器换版
    ready.json                  ← 启动器读取的换版指令
  state.json                    ← { active, previous, bootAttempts }
```

### 5.2 源码仓库

```
Lottery/                        ← GitHub 公开仓库
  Lottery.sln
  src/
    Launcher/                   ← C# .NET 10 NativeAOT
      Program.cs
      Root.cs                   ← ROOT 解析
      State.cs                  ← state.json 读写 + 原子性
      Integrity.cs              ← app/ 完整性校验
      Rollback.cs               ← 启动失败回滚
      Keys.cs                   ← 硬编码 ECDSA 公钥
    Desktop/
      package.json
      electron-builder.yml
      src/
        main/                   ← 主进程
        preload/                ← contextBridge
        renderer/
          domain/               ← 纯 TS
          app/
          render/
          audio/
          ui/
  assets/
    audio/                      ← 音效源文件（LFS 或外部）
    fonts/                      ← §k 点阵字形图集
    skins/
  scripts/
    release.ps1                 ← 本机手动发布脚本
    make-manifest.mjs
    verify-draw.mjs             ← 离线回放验证
  docs/
    DESIGN.md                   ← 本文档
    RELEASE.md                  ← 发布检查清单
    FIRST-RUN.md                ← 首次运行指引（解除锁定）
  data.sample/                  ← 空模板，绝不入库真实名单
  .github/                      ← 仅 issue 模板，无 workflow
```

### 5.3 禁止入库清单

```gitignore
# 真实数据 —— 含真名，涉及隐私
data/
updates/
app/
state.json
*.log

# 私钥 —— 泄露 = 任何人都能伪造更新包
*.key
*.pem
.env

node_modules/
dist/
release/
bin/
obj/
```

> **红线**：`data/` 一旦 push 到公开仓库就撤不回来（GitHub 的 push protection 只认密钥格式，不认姓名）。首次提交前必须确认 `.gitignore` 生效。

---

## 6. 数据模型

### 6.1 人员

```ts
interface Person {
  id: string;                    // UUID，永不变（改名不影响历史）
  name: string;                  // 显示名
  weight: number;                // 1–100 整数
  tags?: string[];               // 分组标记
  enabled: boolean;              // false = 缺席，不入池
  drawnInEpoch: number | null;   // 永久模式：在哪个 epoch 被抽中
  windowDrawn: boolean;          // 窗口模式标记
  totalDrawn: number;            // 累计次数（统计用）
  lastDrawnAt: number | null;    // 时间戳
}
```

**为什么用 `id` 而不是姓名做主键**：现场一定会有同名的人，也一定会有人改名。用 UUID 保证历史记录永远指向同一个人。

### 6.2 抽取记录

```ts
interface DrawRecord {
  id: string;
  at: number;
  mode: 'single' | 'window' | 'permanent';
  epoch: number;
  // —— 可复现所需的最小信息集 ——
  eligible: string[];            // 参与池快照（按 id 排序，保证确定性）
  eligibleHash: string;          // SHA256(JSON.stringify(eligible))
  weights: Record<string, number>;
  seedCommit: string;            // 事前公示：SHA256(seed)
  seed: string;                  // 事后揭示
  nonce: string;
  // —— 结果 ——
  chosenId: string;
  // —— 演出参数（不影响结果）——
  animation: AnimationPlan;
  status: 'pending' | 'confirmed' | 'voided';
}
```

`chosenId` 必须能由 `(seed, nonce, eligible, weights)` 完全复现 —— 这是整个"公平"主张的技术凭据。

### 6.3 设置

```ts
interface Settings {
  mode: 'single' | 'window' | 'permanent';
  promax: boolean;
  celebrate: boolean;            // 喜报开关
  skin: string;
  soundPack: string;
  volume: number;                // 0–1
  dataRoot?: string;             // 数据目录重定向
  updateSource: 'official' | 'custom' | 'offline';
  customUpdateUrl?: string;
}
```

### 6.4 存储格式

**JSON + 原子写 + 滚动备份**，不上数据库。

理由：人数在千级以下，JSON 完全够用；且离线覆盖更新时最不容易出事（没有二进制锁文件、没有 WAL 恢复问题）。

原子写流程：

```
写 → data/.tmp/<file>.tmp
   → fsync
   → rename 覆盖目标
   → 保留最近 20 份到 data/.backup/<timestamp>/
```

---

## 7. 随机与公平性

### 7.1 随机源

| 场景 | 随机源 |
|---|---|
| 运行时抽取 | `crypto.getRandomValues(new Uint32Array(n))`（OS CSPRNG） |
| 种子生成 | 32 字节 CSPRNG |
| 口令运行码 | 8 位十进制，CSPRNG 生成（**仅显示用**） |

**关于"真随机"**：软件层面无法获得物理熵，OS CSPRNG 是工程上的正确答案。如果对外宣传需要更强的说辞，可增加**可选的在线量子随机源**（如 ANU QRNG）作为种子来源，本地 CSPRNG 兜底，并在记录里注明来源。此功能列为 P2。

### 7.2 权重抽样（消除模偏）

❌ **错误做法**（有模偏，权重会被系统性扭曲）：

```ts
const r = Math.random() * sum;  // 浮点 + 分布不均
```

✅ **正确做法**（整数 + 拒绝采样）：

```ts
function pickWeighted(pool: Person[], rand32: () => number): Person {
  let sum = 0;
  for (const p of pool) sum += p.weight;

  // 拒绝采样：丢弃会导致模偏的尾部区间
  const limit = Math.floor(0x100000000 / sum) * sum;
  let r: number;
  do { r = rand32(); } while (r >= limit);

  let acc = r % sum;
  for (const p of pool) {
    if (acc < p.weight) return p;
    acc -= p.weight;
  }
  throw new Error('unreachable');
}
```

约束：`sum ≤ 2³²`（60 人 × 权重 100 = 6000，远低于上限）。

### 7.3 三种模式的选取策略

**关键设计**：三种模式不是三份名单，而是**一份人员表 + 一个状态机 + 一个轮次**。

| 模式 | 参与池 | 抽中后 | 重置时机 |
|---|---|---|---|
| **单次** | 全员（`enabled`） | **不改任何标记** | 永不 |
| **窗口** | 全员 − 本窗口已中 | `windowDrawn = true` | 关闭 / 新开窗口 |
| **永久** | 全员 − 本轮已中 | `drawnInEpoch = epoch` | 全员抽完后弹窗确认 |

```ts
function buildPool(people: Person[], mode: Mode, epoch: number): Person[] {
  const base = people.filter(p => p.enabled);
  switch (mode) {
    case 'single':    return base;
    case 'window':    return base.filter(p => !p.windowDrawn);
    case 'permanent': return base.filter(p => p.drawnInEpoch !== epoch);
  }
}
```

**单次模式的语义（D5）**：完全无状态，纯有放回随机。连续两次抽中同一人是合法结果，不是 bug。

### 7.4 永久模式的轮次边界

抽完最后一个人之后：

- ❌ 不自动开新一轮
- ✅ 弹出提示：「本轮 N 人已全部抽完，是否开启新一轮？」

理由：现场节奏可控；避免"刚抽完想临时加个人，结果被自动重置"的事故。

新一轮 = `epoch++`，`drawnInEpoch` 全部清空，**历史记录保留**。

### 7.5 无放回加权的固有性质（必须诚实记录）

窗口 / 永久模式使用**逐次加权抽样**。它的固有性质是：随着池子缩小，**后抽的人相对概率会上升**（分母变小了）。

这不是 bug，但必须：

1. 每次抽取在审计记录里写入**当时的完整权重快照 + 参与池快照**
2. 控制台显示每个人**当前实际概率百分比**（数据展示，非可视化）
3. 文档里写明这一点，避免被质疑"为什么 A 权重 2 倍却没抽到两倍次数"

### 7.6 可验证性（推荐做成一等功能）

```
抽奖前：公示 seedCommit = SHA256(seed)
抽奖后：揭示 seed
任何人可复算：chosenId = draw(seed, eligible, weights)
```

离线验证脚本 `scripts/verify-draw.mjs`：

```bash
node scripts/verify-draw.mjs --record draws/2026-12-09T14-30-00.json
# 输出：✓ seed 与 commit 匹配
#       ✓ 由 seed 复算得 chosenId = 张三 (id=7f3a...)
#       ✓ 与记录一致
```

**这条比嘴上说"真随机"有说服力得多。**

### 7.7 确定性 RNG（用于复现）

```ts
// 由 seed 派生的确定性随机流：SHA256(seed || counter)
function makeDeterministicRng(seed: Uint8Array): () => number {
  let counter = 0;
  let buf = new Uint8Array(0);
  let off = 0;
  return () => {
    if (off + 4 > buf.length) {
      const input = new Uint8Array(seed.length + 4);
      input.set(seed);
      new DataView(input.buffer).setUint32(seed.length, counter++, false);
      buf = sha256(input);
      off = 0;
    }
    const v = new DataView(buf.buffer, off, 4).getUint32(0, false);
    off += 4;
    return v;
  };
}
```

⚠️ **复现的前提**：`pool` 的顺序必须规范化（按 `id` 升序）。任何依赖 `Array.sort` 不稳定性的写法都会让复现失败。

---

## 8. 转盘渲染

### 8.1 为什么是"视窗环"而不是全环

60 个扇区全画在环上时：

- 扇区角 = 360/60 = 6°
- 半径 430px 处弧长 = 6° × 430 = **45px**
- 径向文字可用高度约 22px → 字号只能 **15–16px**
- 投到 5–10 米外基本读不出

**视窗环**：环上固定 **22 个槽位**，槽角 16.36°，字号可达 **26–28px**。60 人里同时只有 22 个在盘上，其余在队列里。

### 8.2 几何与换名机制

```
                   指针（屏幕 0°）
                        │
              ╭─────────┼─────────╮
            ╱     210°  │  150°     ╲
          ╱    ┌────────┴────────┐    ╲
         │     │                 │     │   ← 可见区 210°→0°→150°
         │     │    转盘主体      │     │      （逆时针读：左进右出）
          ╲    └─────────────────┘    ╱
            ╲                         ╱
              ╲        180°         ╱
                ╲   隐藏区 60°    ╱
                  ╲   （换名）  ╱
```

**为什么底部必须隐藏**：径向文字在轮盘下半部会变成**倒着读**。底部既是"不可读区"，也是天然的"换名回收区"。

**换名流程**（顺时针转动）：

| 屏幕角度 | 状态 | 说明 |
|---|---|---|
| 210° → 180° | 渐隐 | 透明度 1 → 0 |
| **180°** | **完全不可见** | **此刻槽位内容被替换** |
| 180° → 150° | 渐出 | 透明度 0 → 1 |
| 150° → 0° | 正常显示 | 右侧上行区 |
| 0° | 经过指针 | 顶部 |
| 0° → 210° | 正常显示 | 左侧下行区 |

**遮罩**：60° 的屏幕空间径向渐变（150°–210°），**固定不动、不随轮盘旋转** —— 因为它描述的是"文字朝向好不好读"，属于观察者坐标系。

**换名阈值必须取隐藏区中点 180°，而不是出口 210°**：

若在 210°（遮罩边界）换名，新名字会在刚露出遮罩的瞬间突变，产生明显的 **pop-in**。取中点 180° 则换名后仍有 30° 的不可见余量，视觉上无破绽。此结论已由 `scripts/verify-queue-phase.mjs` 验证。

**可见槽位实际是 ~18 个，不是 22 个**：S=22、槽角 16.364° 时，60° 隐藏区覆盖 3.67 个槽，同时可见约 **18.3 个**。字号由槽角决定（不受此影响），但"环上有多少个名字"应按 18 计。

### 8.3 自适应：A/B 方案统一为一条代码路径

```ts
const S = Math.min(N, 22);   // 可见槽位数
const alpha = 360 / S;       // 槽角
```

| N | S | 行为 |
|---|---|---|
| ≤ 22 | N | 队列为空，不换名，退化为普通转盘 |
| 45–60 | 22 | 视窗环，底部换名 |

一套代码，两种表现。当前配置（45–60 人）走视窗环。

### 8.4 队列初相求解（视窗环的关键算法）

**问题**：名字会在底部被换掉，所以不能靠"转盘停在哪就是谁"。

**解法**：结果先行 + 反向推演队列初相。

**传送带模型**：

1. 队列是长 N 的环形缓冲，`head` 指向队首
2. 槽位 k 显示 `roster[(head + k) mod N]`，k = 0..S-1
3. 每当轮盘转过一个槽角 α，**跨过 180° 的那个槽位**被换名，`head` 前进 1

> ⚠️ **实现约束**：换名必须由「**槽位跨越事件**」驱动，不能用「每帧一次」。
> 帧率波动会导致换名时机抖动；且尾段转速低于一次换名所需角度时，本来就不该换名。

**求解步骤**：

```
① 领域层算出 winner
② 动画规划得到总转角 θ_total
③ 总槽位步数 C = round(θ_total / α)
④ 该模型确定且可逆 → 从终态反推 C 步
   终态：指针槽 j* 显示 winner
   反推 C 步 → 得到初始 head r
⑤ 启动前把队列初相设为 r，动画照常跑
   → 自然停在指针槽的就是 winner
```

**复杂度**：O(C) ≤ 200 次整数运算，开销可忽略。

**为什么不用闭式解**：S=22 与 N=45..60 不互质（如 gcd(22,60)=2），槽环与名环不同步，闭式解易错且难以验证。反向推演**显然正确**，且便于测试。

**必须有的单元测试**：

```
对 N ∈ {45,50,60}，S ∈ {15,18,22}，C ∈ {0,1,7,55,100,137,200}，h0 ∈ {0,1,13,29,N-1}：
  ① 等变性：simulate(N,S,C,h0) == (h0 + k) mod N，其中 k = simulate(N,S,C,0)
  ② 反解：对每个 winner，取 h0 = (winner - k) mod N，
          则 simulate(N,S,C,h0) 必须等于 winner
```

> ✅ 该测试已实现并通过：`scripts/verify-queue-phase.mjs`。实测偏移 k 随 C 变化（N=60,S=22 时 C=1→k=21, C=2→k=20, C=100→k=28, C=200→k=8），确认槽环与名环不同步，闭式解确实不可靠。

### 8.5 渲染分级（LOD）

**不要每帧重绘整个轮盘的文字。**

| 角速度 | 渲染方式 | 理由 |
|---|---|---|
| 高速（> 4 rev/s） | 预烘焙纹理整体旋转 + 径向运动模糊，**不画文字** | 人眼看不清，画了是浪费 |
| 中速（0.5–4 rev/s） | 环形蒙版 + **§k 乱码层**（20–30 Hz 刷新） | 乱码本身在高速变化，不需要 60 Hz |
| 低速（< 0.5 rev/s） | 真实文字（预烘焙纹理） | 减速后要能读 |

**实现要点**：

- 底图**预烘焙一次**：把 N 个扇区 + 文字画进一张离屏 canvas
- 每帧只做一次 `drawImage` 带旋转
- 乱码层是**独立的第二张画布**，只重绘可见环带
- PixiJS 下直接用容器旋转 + 滤镜

这样 4K 投影也能稳 60/120 fps。

### 8.6 §k 乱码效果

MC 的混淆文本本质是：**固定字宽 + 每 1/20 秒把每个字符换成随机字形**。

**实现**：

- 用**等宽字形图集**（预生成点阵字体），每个字符格随机取一个字形 `drawImage` 上去
- ❌ 绝不能用 `fillText` 每帧画几百个字符 —— 太慢
- 中文名替换成**同宽度的随机汉字**（不能换拉丁字母，否则宽度跳动、整行抖动）
- 刷新率 20–30 Hz 即可，不必跟渲染帧率同步

**版权提醒**：不要直接打包 Minecraft 的字体文件。自研点阵字体效果一样。

### 8.7 中奖揭示

环上的字无论 22 槽还是 60 槽，都不可能远距离读清。所以揭示必须是**独立排版元素**：

1. 中奖扇区径向弹开（scale + 位移）
2. 聚光灯束（从指针向下锥形渐变）
3. 姓名飞入中央大字卡片（**48–72px**）
4. 其余扇区压暗至 30%

环上的小字只负责"氛围"，大字负责"传达"。

---

## 9. 音频引擎

### 9.1 核心公式（关键修正）

❌ 错误：`tickRate = ω · N / 2π`（N = 人数）

N=60、3 rev/s → **180 次/秒**，直接进超声边缘，什么开箱感都没有。

✅ 正确：**用可见槽位数，不是人数**

```
tickRate = f_rev × S          // f_rev = 每秒转数，S = 22
```

| 转速 | tickRate | 听感 |
|---|---|---|
| 3 rev/s | 66 Hz | 连成一片的"嗡" |
| 1 rev/s | 22 Hz | 快速滴答 |
| 0.5 rev/s | 11 Hz | CS 开箱式"哒…哒…哒" |
| 0.15 rev/s | 3.3 Hz | 最后几下，沉重 |

### 9.2 减速曲线

```
ω(t) = ω₀ · e^(−t/τ)        τ = 1.4–1.8 s
ω₀ = 3 rev/s
```

以 τ = 1.6 s 计算：

| 阶段 | 转速区间 | 时长 | 累计转角 |
|---|---|---|---|
| 高速段 | 3 → 1.36 rev/s | 1.27 s | — |
| **滴答黄金区** | **1.36 → 0.36 rev/s** | **2.12 s** | — |
| 尾段 | 0.36 → 0 rev/s | ∞ | — |
| 全程 | 3 → 0 | ~5.5 s | 4.8 圈 |

**关键设计约束**：减速曲线必须在 **8–30 Hz 的滴答区间停留够久**（≥ 2 s），否则整段最爽的部分一闪而过。

### 9.3 精确 tick 时刻（闭式解）

因为减速是指数曲线，槽位跨越时刻可解析求出：

```
θ(t) = θ_total · (1 − e^(−t/τ))
第 k 次跨越发生在 θ = k·α：
  t_k = −τ · ln(1 − k·α / θ_total)
```

于是可以**预计算全部 tick 时间戳**（约 105 个），再用前瞻调度器逐个排程。这比"每帧算一次间隔"精确得多，且不会累积漂移。

```ts
const LOOKAHEAD_MS = 25;
const SCHEDULE_AHEAD_S = 0.1;

function schedulerLoop() {
  while (nextTickIndex < ticks.length &&
         ticks[nextTickIndex].time < ctx.currentTime + SCHEDULE_AHEAD_S) {
    playTick(ticks[nextTickIndex]);
    nextTickIndex++;
  }
}
```

⚠️ **不能用 `setInterval` 直接发声** —— 抖动明显（±15ms），听感立刻变廉价。

### 9.4 三段交叉淡化

| tickRate 区间 | 合成方式 |
|---|---|
| **> 30 Hz** | 带通噪声 + 以 tickRate 为频率的**幅度调制(AM)** |
| **8–30 Hz** | AM 淡出、离散点击淡入，**交叉淡化区间 0.5 s** |
| **< 8 Hz** | 纯离散点击，越接近停止越"重" |

**单个离散 tick 的合成**：

```
极短噪声脉冲（2–4 ms）
  → 带通滤波（中心频率 1.2–2.5 kHz，Q ≈ 3）
  → 快速衰减包络（exp，衰减 30–60 ms）
  → ±3% 随机音高偏移（避免机械感）
```

### 9.5 张力音

- 锯齿波，音高 110 Hz → 220 Hz 线性映射到"剩余时间"
- 滤波器扫频（lowpass，cutoff 400 Hz → 3 kHz）
- 停下瞬间**硬切** + 0.3 s 混响尾巴

### 9.6 结束音

| 场景 | 音效 |
|---|---|
| 普通抽中 | 冲击 + 混响尾巴 |
| 喜报开启 | 冲击 + 欢呼 + 上升琶音 |

### 9.7 必须处理的边界

| 问题 | 处理 |
|---|---|
| 首次手势解锁 AudioContext | 在用户首次点击"开始"时 `resume()` |
| 高速段爆音 | 每个 tick 的增益峰值归一化，避免叠加削波 |
| 静音 / 音量 | 控制台可调，持久化 |
| 音效包（皮肤）切换 | 运行时热切换，不影响正在播放的 tick |
| 窗口失焦 | 不暂停（现场可能切窗口） |
| 版权 | 不扒 CS 音效文件，全部程序化合成 |

---

## 10. 状态机

### 10.1 状态图

```
                  ┌──────────────────────────────────┐
                  │                                  │
                  ▼                                  │
              ┌───────┐   START    ┌──────────┐      │
              │ idle  │───────────>│ spinning │      │
              └───────┘            └────┬─────┘      │
                  ▲                     │ STOP       │
                  │                     ▼            │
                  │              ┌─────────────┐     │
                  │              │ decelerating│     │
                  │              └──────┬──────┘     │
                  │                     │ 到达落点    │
                  │                     ▼            │
                  │              ┌─────────────┐     │
                  │              │  settling   │     │
                  │              └──────┬──────┘     │
                  │                     │ 揭示        │
                  │                     ▼            │
                  │              ┌─────────────┐     │
                  │              │  revealed   │     │
                  │              └──────┬──────┘     │
                  │                     │            │
                  │   CONFIRM / 自动     │ 喜报开启    │
                  └─────────────────────┤            │
                                        ▼            │
                                 ┌─────────────┐     │
                                 │ celebrating │─────┘
                                 └─────────────┘
```

### 10.2 ProMax 分支

`STOP` 事件在 ProMax 开启时不直接进入 `decelerating`：

```
spinning ──STOP──> fakeStop ──> reverse ──> reSpin ──> settling
```

### 10.3 状态与乱码层的关系

| 状态 | §k 乱码 | 真实文字 |
|---|---|---|
| idle | ❌ | ✅ |
| spinning | ✅ | ❌ |
| decelerating | ✅ → ❌（前 0.6 s 交叉淡化） | ❌ → ✅ |
| settling | ❌ | ✅ |
| revealed | ❌ | ✅ + 大字卡片 |

**设计说明**：用户要求"点击停止后恢复名字显示、转盘减速"。这里把"恢复"绑定到**速度**而不是"点击时刻" —— 点停止后名字在 0.6 秒内淡回，与减速同步，戏剧性最强。

（备选方案：点击瞬间立即恢复。若现场反馈"看不清名字就停了"，可切回此方案。）

### 10.4 命令与撤销

| 命令 | 快捷键 | 说明 |
|---|---|---|
| `START` | Space | 开始旋转 |
| `STOP` | Space | 停止（减速） |
| `SKIP` | ESC | 跳过动效，150 ms 补间到末态 |
| `UNDO` | Ctrl+Z | 撤销上次抽取（写审计，不静默删） |
| `RESET_WINDOW` | — | 清空窗口标记 |
| `NEW_EPOCH` | — | 永久模式开新一轮 |

**UNDO 的语义**：撤销会把 `DrawRecord.status` 置为 `voided`，并恢复对应的人员标记。**不删除记录** —— 现场追责时需要知道"抽过但作废了"。

---

## 11. ProMax 动效导演

### 11.1 设计原则

**数据驱动的时间轴，不是硬编码的 `setTimeout` 链。**

```json
{
  "profile": "promax",
  "phases": [
    { "type": "spinUp",   "dur": 600,  "v0": 0,    "v1": 3.0,  "ease": "outQuad" },
    { "type": "cruise",   "dur": 1800, "v": 3.0 },
    { "type": "fakeStop", "dur": 900,  "v0": 3.0,  "v1": 0,    "ease": "outQuint",
      "target": "randomSlot" },
    { "type": "hold",     "dur": 180 },
    { "type": "reverse",  "dur": 700,  "v0": 0,    "v1": -1.2, "ease": "inOutCubic" },
    { "type": "reSpin",   "dur": 1400, "v0": -1.2, "v1": 0,    "ease": "outQuart",
      "target": "boundary" },
    { "type": "settle",   "dur": 500,  "ease": "outBack", "target": "winner" }
  ]
}
```

### 11.2 各阶段说明

| 阶段 | 作用 | 关键参数 |
|---|---|---|
| `spinUp` | 加速到巡航速度 | 600 ms |
| `cruise` | 匀速（等待 STOP 或自动） | 1800 ms |
| `fakeStop` | **假停**：停在随机诱饵扇区 | 900 ms，outQuint |
| `hold` | 停顿（制造"就这？"） | **180 ms**（短于此察觉不到，长于此显拖沓） |
| `reverse` | **倒转** | 700 ms，inOutCubic |
| `reSpin` | **多转**，朝分界线冲 | 1400 ms，outQuart |
| `settle` | 贴线 + 微推揭示 | 500 ms，outBack |

### 11.3 贴分界线的实现

**目标角** = 中奖者与邻居的**分界线角度** + δ

- δ ∈ [−0.4α, +0.4α]，**随机取**
- 指针视觉上"压线"，制造"A 还是 B"的悬念
- `settle` 阶段做 0.25 s 微推，把指针推入 winner 一侧，同时 winner 扇区高亮

**为什么 δ 要随机**：如果每次都精确压线，观众看两次就腻了。随机偏移让每次都有"差一点点"的感觉。

### 11.4 硬性约束

| 约束 | 理由 |
|---|---|
| 速度曲线必须 **C1 连续**（位置 + 速度都连续） | 否则倒转瞬间有"跳帧"廉价感 |
| 所有 phase **只消费 `chosenId`**，绝不修改 | 不变量 I2 |
| **必须可跳过**：ESC → 150 ms 补间到末态 | 现场若演 8 秒，主持人会砸电脑 |
| 总时长可配置（默认 ~6.1 s） | 不同场合节奏不同 |

---

## 12. 喜报

### 12.1 触发

`Settings.celebrate === true` 且抽奖进入 `revealed` 后触发。

### 12.2 内容

```
┌─────────────────────────────────────┐
│                                     │
│         🎉  恭  喜  🎉              │
│                                     │
│           张  三  丰                 │
│                                     │
│        第 3 次 / 共 47 人            │
│                                     │
│  ─────────────────────────────      │
│  抽奖编号 7f3a9c2e                   │
│  校验 3b8f…（可验证）                │
└─────────────────────────────────────┘
```

### 12.3 视觉

- 全屏覆盖层，粒子 / 彩带（PixiJS 粒子系统，200–400 个）
- 大字姓名（96–140px）+ 描边 + 发光
- 可选**生成海报 PNG**：把 `DrawRecord.id` 和校验哈希嵌入海报角落，可验真

### 12.4 性能约束

粒子必须在 **16.6 ms 内**完成一帧（60fps）。若检测到掉帧，自动降到 150 个粒子。

---

## 13. 控制台

### 13.1 入口

**不做明显按钮**。入口方式：

- 连点版本号 **5 次**，或
- `Ctrl + Shift + \``

### 13.2 动态口令

**规则（D10）**：

```
运行码 = 1.0.XXXXXXXX        （8 位随机十进制，每次启动不同）
取第 3、4 位 → d₃, d₄
拼成两位数 N = d₃×10 + d₄
口令 P = (N + 7) mod 100
```

**示例**：运行码 `1.0.74920183`

- 随机块 = `74920183`
- 第 3、4 位 = `9`, `2` → N = 92
- P = (92 + 7) mod 100 = **99**

⚠️ **歧义警告**：如果按**整个字符串** `1.0.74920183` 数第 3、4 位，得到的是 `0` 和 `.` —— 恒定不变，密码直接失效。**必须是 8 位随机块内的第 3、4 位**。

### 13.3 安全性说明（必须写进文档）

`d₃d₄` 只有 100 种组合，口令空间 **100**。配合"5 次错误锁 60 秒"，防手滑、防路人够用，但**不是安全边界**。

本地程序的密码任何人都能逆出来。它的真实作用是：

- 防手滑（误触进入控制台）
- 防路人乱点（活动现场的观众）
- 不是防有备而来的攻击者

**真正的公平保障是审计日志 + 可选的种子公示**。

### 13.4 会话内解锁

解锁一次后 **30 分钟内**不再要求，直到软件重启。现场中途改权重 / 暂停时，不用每次重算。

### 13.5 面板清单

| 面板 | 内容 |
|---|---|
| **模式** | 单次 / 窗口 / 永久；当前轮次；重置窗口；开新一轮 |
| **权重** | 每人权重 1–100；批量设置；**显示当前实际概率百分比** |
| **人员** | 增删改；启用/缺席；导入 CSV；导出 CSV；重名检测 |
| **音效 & 皮肤** | 音量；音效包；皮肤；试听 |
| **ProMax** | 开关；总时长；假停次数；贴线偏移范围 |
| **喜报** | 开关；海报生成 |
| **更新** | 检查更新；更新源（官方/自定义/离线）；当前版本；回滚 |
| **审计日志** | 所有抽取记录；导出；**离线验证** |
| **数据** | 数据目录位置；立即备份；从备份恢复 |
| **危险操作** | 清空历史；重置全部；需要二次确认 + 输入确认词 |

### 13.6 版本号显示

```
┌──────────────────────────────────┐
│  版本 v1.4.2 · build 20261209     │  ← 真实版本，用于更新
│  运行码 1.0.74920183              │  ← 每次启动变化，用于算口令
└──────────────────────────────────┘
```

**为什么拆两行**：版本号必须稳定（更新需要），运行码必须每次变（口令需要）。合在一起会互相打架。

---

## 14. 更新系统

### 14.1 架构：版本化目录 + 启动器

```
Lottery/
  Lottery.exe        ← 启动器（C# AOT，~2–3 MB，几乎永不更新）
  app/1.4.2/         ← 版本化载荷
  app/1.4.1/         ← 上一版（回滚用）
  data/              ← ★ 永不覆盖
  updates/
    inbox/           ← 离线包投放
    staged/          ← 已下载校验，待换版
    ready.json       ← 换版指令
  state.json         ← { active, previous, bootAttempts }
```

**核心思想**：启动器是一个**几百行、几乎不改**的小程序。所有会"砖机"的操作（换版本、回滚）都集中在它里面。Electron 应用怎么迭代都不影响更新可靠性。

### 14.2 职责划分

```
Electron 应用                       启动器（Lottery.exe）
├─ 检查更新、显示进度                ├─ 读 state.json 选版本
├─ 下载 + SHA256 校验                ├─ 校验 app/ 完整性
├─ 解压到 updates/staged/            ├─ 原子换名 staged → app/<ver>/
└─ 写 updates/ready.json             ├─ 启动 app，健康检查 10 s
                                     └─ 失败 2 次 → 自动回滚
```

**为什么这么切**：下载失败、网络断了，都只是"这次更新没成"，程序照常用。真正危险的操作全部隔离在启动器里。

### 14.3 ROOT 解析（绿色版的关键）

```csharp
static string ResolveRoot() {
    var env = Environment.GetEnvironmentVariable("LOTTERY_ROOT");
    if (!string.IsNullOrEmpty(env)) return env;

    var exeDir = AppContext.BaseDirectory;   // 不用 cwd！
    if (File.Exists(Path.Combine(exeDir, "portable.flag"))) return exeDir;

    return Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "Lottery");
}
```

⚠️ **必须用 `AppContext.BaseDirectory`，不能用 `Environment.CurrentDirectory`** —— 从快捷方式、从"以管理员身份运行"、从别的目录启动时，cwd 都不一样。

`portable.flag` 是最可靠的判定方式：打包时塞一个空文件进去即可。

### 14.4 state.json

```json
{
  "active": "1.4.2",
  "previous": "1.4.1",
  "bootAttempts": 0,
  "launcherVersion": "1.0.0"
}
```

**写入必须原子**：写 `.tmp` → `fsync` → `File.Replace`（带 `.bak`）。

### 14.5 启动流程

```
① 解析 ROOT
② 单实例互斥锁
③ 读 state.json（失败则读 .bak）
④ 校验 app/<active>/integrity.json（SHA256 清单）
   ├─ 通过 → 继续
   └─ 失败 → 尝试 previous
⑤ bootAttempts++ 并落盘
⑥ 启动 app/<active>/Lottery.exe
⑦ 等待 10 s
   ├─ 进程存活 → bootAttempts = 0 并落盘
   └─ 进程退出(非 0) → bootAttempts 保持
        └─ bootAttempts >= 2 → 回滚到 previous
```

### 14.6 OTA 流水线（在线与离线共用）

```
① 取 manifest
   在线：https://github.com/<owner>/<repo>/releases/latest/download/manifest.json?t=<epoch>
   离线：updates/inbox/manifest.json
② 验签（ECDSA P-256）
③ 版本比较 + minLauncher 检查
④ 下载到 updates/staged/<sha256>/（支持 HTTP Range 断点续传）
⑤ 校验 SHA256
⑥ 解压到 app/<ver>.tmp/ → 校验 integrity.json → 原子改名 app/<ver>/
⑦ 原子写 state.json（active = 新版本，previous = 旧版本）
⑧ 重启生效
```

### 14.7 签名：为什么用 ECDSA P-256 而不是 Ed25519

| 方案 | .NET 内置 | AOT 兼容 | 第三方依赖 |
|---|---|---|---|
| Ed25519 | ❌ 无内置 | — | 需 NSec / BouncyCastle |
| **ECDSA P-256** | ✅ `System.Security.Cryptography.ECDsa` | ✅ | **零** |

启动器要 AOT 编译 + 零依赖，**ECDSA P-256 是稳妥选择**。

**生成密钥**（本机一次）：

```powershell
openssl ecparam -name prime256v1 -genkey -noout -out update-signing.key
openssl ec -in update-signing.key -pubout -out update-signing.pub
```

**签名 manifest**：

```powershell
openssl dgst -sha256 -sign update-signing.key -out manifest.json.sig manifest.json
```

**启动器验签**：

```csharp
using var ecdsa = ECDsa.Create();
ecdsa.ImportSubjectPublicKeyInfo(Convert.FromBase64String(PublicKeyB64), out _);
bool ok = ecdsa.VerifyData(manifestBytes, signature, HashAlgorithmName.SHA256);
if (!ok) throw new SecurityException("更新包签名无效，已拒绝");
```

**密钥管理**：

- 私钥存本机 `%USERPROFILE%\.lottery\update-signing.key`（**永不入库**）
- 公钥硬编码进 `Launcher/Keys.cs`
- 验签失败一律拒绝 —— 这是免签名时代**唯一**能防住"镜像站塞改过的包"的手段

### 14.8 manifest 格式

```json
{
  "schema": 1,
  "channel": "stable",
  "version": "1.4.2",
  "minLauncher": "1.0.0",
  "releasedAt": "2026-12-09T12:00:00Z",
  "notes": "…",
  "package": {
    "url": "https://github.com/<owner>/<repo>/releases/latest/download/Lottery-full.zip",
    "size": 82341003,
    "sha256": "…"
  }
}
```

**签名覆盖的是 manifest 的规范化字节**（键排序、无空白）。生成时用 `JSON.stringify(obj, Object.keys(obj).sort(), 0)` 之类的确定性序列化。

### 14.9 Release 资产命名（必须有一个恒定名）

这是最容易设计错的地方。要用 `releases/latest/download/<asset>` 这种**免 API 的稳定 URL**，资产名就必须跨版本保持一致。

| 资产名 | 恒定？ | 用途 |
|---|---|---|
| `manifest.json` | ✅ **恒定** | OTA 清单 |
| `manifest.json.sig` | ✅ **恒定** | ECDSA 签名 |
| `Lottery-full.zip` | ✅ **恒定** | OTA 载荷（**只含 `app/<ver>/`**） |
| `Lottery-1.4.2-portable-win64.zip` | ❌ 版本化 | 用户手动下载的绿色包 |
| `Lottery-1.4.2-portable-win64.7z` | ❌ 版本化 | 可选，体积小、不传播 MotW |
| `checksums.txt` | ❌ 版本化 | SHA256 清单 |

**关键点**：版本号只出现在"给人看"的资产名里，**机器读的资产名恒定**。这样 OTA 客户端永远只认一个 URL，不需要拼版本号。

### 14.10 网络容错（国内环境必做）

| 问题 | 对策 |
|---|---|
| `api.github.com` 未认证 60 次/小时/IP | **不用 API**，走 `releases/latest/download/` 单次重定向 |
| GitHub 不可达 | 多源回退：`github.com` → `objects.githubusercontent.com` → `ghproxy` 镜像 → 自定义源 |
| 下载中断 | HTTP Range 断点续传 |
| 完全离线 | `updates/inbox/` 手动投放，**永远是最终兜底** |

控制台提供「更新源」三选项：**官方 / 自定义 URL / 仅离线**。

### 14.11 私有仓库不可行（已确认公开，此处记录理由）

私有仓库的 release 资产需要 token 才能下载，而 token 一旦写进客户端就等于公开（Electron 的 asar 不是加密的，解包零成本）。

**本项目仓库公开**，`latest/download` 免鉴权，OTA 零成本。✅

### 14.12 手动发布流程（无 CI）

```powershell
# scripts/release.ps1
# 1. 版本号已在 package.json 与 AssemblyInfo.cs 中手工改好
# 2. 构建启动器
dotnet publish src/Launcher -c Release -r win-x64 -p:PublishAot=true -o out/launcher

# 3. 构建 Electron
pnpm --dir src/Desktop build
pnpm --dir src/Desktop exec electron-builder --dir -c.directories.output=out/app

# 4. 组装 app/<ver>/
#    复制 launcher exe 到包根、app/<ver>/、portable.flag

# 5. 生成 integrity.json（文件清单 + SHA256）

# 6. 打 OTA 载荷
Compress-Archive -Path out/stage/app/1.4.2/* -DestinationPath out/Lottery-full.zip

# 7. 生成 manifest + 签名
node scripts/make-manifest.mjs
openssl dgst -sha256 -sign "$env:USERPROFILE\.lottery\update-signing.key" `
  -out out/manifest.json.sig out/manifest.json

# 8. 发布
gh release create v1.4.2 `
  out/manifest.json out/manifest.json.sig out/Lottery-full.zip `
  out/Lottery-1.4.2-portable-win64.zip out/checksums.txt `
  --notes-file docs/RELEASE.md
```

⚠️ **不要在发布脚本里自动改版本号**。版本号必须手工确定后提交，脚本只负责打包。自动改版本的脚本一旦重跑就会漂。

⚠️ 所有 `.ps1` 必须 **UTF-8 with BOM + CRLF**，否则 PowerShell 5.1 按 GBK 解析会吞行。

---

## 15. 分发与免签名

### 15.1 真相：问题不在"没签名"，在 MotW

触发「Windows 已保护你的电脑」的是 **Mark-of-the-Web（MotW）** —— 浏览器下载文件时挂的 NTFS 备用数据流 `Zone.Identifier`。SmartScreen 只对带这个标记的文件发难。

**关键操作是"别让标记传到 exe 上"，而不是去搞证书。**

### 15.2 各下载路径的实际表现

| 用户操作 | MotW 传到 exe？ | 首次启动 |
|---|---|---|
| 浏览器下 zip → **右键属性 → 解除锁定** → 解压 | ❌ 无 | ✅ 直接跑 |
| 浏览器下 zip → 直接解压 | ✅ 有（传到每个文件） | ⚠️ 蓝屏警告 |
| 浏览器下 **.7z** → 用 7-Zip 解压 | ❌ 无（7-Zip 默认不传播 ADS） | ✅ 直接跑 |
| `curl` / `aria2` / IDM 下载 | 通常 ❌ 无 | ✅ 直接跑 |
| U 盘拷贝 | ❌ 无 | ✅ 直接跑 |

**这张表就是发布说明的核心内容。**

### 15.3 落地四件事

**① Release 里放"解除锁定"指引**

```powershell
# 解压前：在 zip 上右键 → 属性 → 勾选"解除锁定"
# 或者解压后一键清理整个目录：
Get-ChildItem -Path 'D:\Lottery' -Recurse -File | Unblock-File
```

**② 发布说明固定模板**

> **首次使用请务必先解除锁定**：下载 zip → 右键 → 属性 → 勾选「解除锁定」→ 确定 → **再**解压。
> 跳过这步会看到「Windows 已保护你的电脑」，点「更多信息 → 仍要运行」即可，非病毒。

配一张截图。这一条能挡掉 90% 的售后问题。

**③ 提供 `checksums.txt`**

免签名时代，哈希是唯一的完整性凭据。

**④ 不用 electron-builder 的 `portable` target**

它每次启动解压到 `%TEMP%\<随机>` 再运行。除了慢，**还特别容易触发 Defender 启发式误报**（未签名 exe 往 temp 里丢一堆文件再执行，特征太像恶意软件）。

用 `--dir` 打包 + 自己压缩，误报率低得多。

### 15.4 残余风险

| 风险 | 概率 | 对策 |
|---|---|---|
| **Win11 Smart App Control** 按信誉拦截 | 中 | 演示前检查：设置 → 隐私和安全性 → Windows 安全中心 → 应用和浏览器控制 → 智能应用控制 |
| **Defender 启发式误报** | 中 | 不用 UPX、不用自解压、版本号稳定；误报可向 Microsoft 提交（24–48h） |
| **企业/校园机 AppLocker** | 低 | 无解，现场换机器 |

### 15.5 现场预案（务必做）

演示前在**目标那台机器**上完整走一遍：

```
下载 → 解除锁定 → 解压 → 运行 → 抽一次 → 检查更新 → 更新成功 → 回滚测试
```

**别在台上第一次遇到。**

---

## 16. 持久化与崩溃恢复

### 16.1 原子写

```
write → data/.tmp/<file>.<rand>.tmp
      → fsync
      → rename 覆盖目标
      → 保留最近 20 份到 data/.backup/<ts>/
```

### 16.2 抽取的两阶段提交

窗口 / 永久模式必须两阶段：

```
抽中 → 写 DrawRecord { status: 'pending' } 并落盘
     → 动画播放
     → 主持人确认（或自动确认）
     → 写 { status: 'confirmed' } + 更新人员标记
```

**为什么**：断电后不会出现"这算不算已中"的糊涂账。启动时扫描到 `pending` 记录，弹窗询问主持人「上次抽取未确认，是否计入？」

单次模式无状态，不需要这一步。

### 16.3 快照

- **每次抽取前**自动快照 `data/` → 保留最近 20 份
- 检测到运行在**可移动介质**上时，额外备份一份到 `%LOCALAPPDATA%\Lottery\backup`
  - 判定：`DriveInfo.IsRemovable`
- 这样 U 盘拔了 / 坏了还有救

### 16.4 单实例锁

- `app.requestSingleInstanceLock()`（Electron）
- `data/.lock`（跨进程文件锁）

防止误双击开两个实例把数据写坏。

### 16.5 数据目录重定向

控制台提供「数据位置」，默认 `<ROOT>/data`，允许指到 `D:\LotteryData` 等本地盘。启动时读 `state.json` 的 `dataRoot`。

这条能把"U 盘写坏数据"的事故挡掉。

---

## 17. 工程组织

### 17.1 解决方案结构

```
Lottery.sln
├─ src/Launcher/Launcher.csproj     ← C# .NET 10 NativeAOT
└─ src/Desktop/Desktop.esproj       ← JS/TS 项目（绑定 pnpm 脚本）
```

### 17.2 IDE 分工

| 部分 | 推荐工具 | 理由 |
|---|---|---|
| **C# 启动器** | Visual Studio Community 2026 | 断点、调试、发布配置都是原生体验 |
| **TS/Electron** | VS Code | VS2022 的 JS 智能提示和 Electron 调试能力明显弱于 VS Code |

两者并存不冲突：`.sln` 负责 C# 那半边，VS Code 打开 `src/Desktop/` 负责 TS 那半边。

> 也可以在 VS2026 里用「打开文件夹」模式 + 外部终端跑 `pnpm dev`，但体验不如 VS Code。

### 17.3 NativeAOT 前置条件

VS2026 需要安装工作负载：**「使用 C++ 的桌面开发」**（NativeAOT 依赖 MSVC 链接器）。

`Launcher.csproj` 关键配置：

```xml
<PropertyGroup>
  <TargetFramework>net10.0</TargetFramework>
  <PublishAot>true</PublishAot>
  <RuntimeIdentifier>win-x64</RuntimeIdentifier>
  <InvariantGlobalization>true</InvariantGlobalization>
  <SelfContained>true</SelfContained>
  <StripSymbols>true</StripSymbols>
</PropertyGroup>
```

产出约 **2–3 MB** 单文件，零运行时依赖。

### 17.4 行尾与编码（结合已踩过的坑）

```gitattributes
* text=auto eol=lf
*.bat  text eol=crlf
*.ps1  text eol=crlf
*.cmd  text eol=crlf

*.png binary
*.wav binary
*.ogg binary
*.ttf binary
*.7z  binary
```

⚠️ **git 管不了 BOM**。带 BOM 的 `.ps1` 提交后 checkout 出来 BOM 还在（它是文件内容的一部分）。只要编辑器别自动去 BOM 就安全 —— 在 `.editorconfig` 里给 `*.ps1` 显式标注 `charset = utf-8-bom`。

### 17.5 二进制资源

音效包、字体图集、皮肤贴图可能几十 MB。两个选择：

| 方案 | 优点 | 缺点 |
|---|---|---|
| Git LFS | 版本可追溯 | 免费额度 1 GB 存储 / 1 GB 月流量 |
| **Release 资产** | 不占仓库 | 需手动管理 |

**建议**：源码仓库只放**极小占位符**，真实音效/皮肤作为**独立 release 资产**发布。反正它们本来就属于"皮肤包"，可以独立发版。

---

## 18. 里程碑与验收标准

| 阶段 | 内容 | 验收标准（可测量） |
|---|---|---|
| **M0** | Electron 壳 + 四层目录 + 状态机空转 + 持久化 | ✅ **已完成**：窗口正常启动；56 项 M0 测试通过；ROOT 解析端口验证 |
| **M1** | RNG / 权重 / 三模式 / 审计 / 回放 | 卡方检验 p > 0.05；无放回不变量测试通过；`verify-draw.mjs` 能复算 1000 条历史 |
| **M2** | 转盘渲染 LOD + 队列初相 + §k 乱码 | ✅ **已完成**（含 UI 调整）：22 槽视窗环、水平排版、无扇区分隔、§k 20Hz |
| **M3** | tick 音频引擎 + 音效包 | ✅ **已完成**：前瞻调度 + 三段交叉淡化 + 张力音 + 结束音 |
| **M4** | 控制台：口令 / 人员 / 权重 / 设置 | 口令 100 种取值全部可验证；5 次错误锁 60 s；CSV 导入导出往返一致 |
| **M5** | ProMax + 喜报 + 皮肤 | 动效可 ESC 跳过；跳过前后 `chosenId` 恒定（属性测试 1000 次）；贴线偏差在 ±0.4α 内 |
| **M6** | 启动器 + OTA + 离线覆盖 + 回滚 | 断电模拟可恢复；篡改的 manifest 被拒绝；连续 2 次启动失败自动回滚 |
| **M7** | 投影实测 / 崩溃恢复 / 500 人压测 | ✅ **已完成**：5 米外可读（盘面 34.9 弧分 / 枢纽 89.4 弧分）；20 次强杀全部恢复；500 人最低 170 fps |

### 关键验收测试清单

**公平性（I1）**：

- [x] 卡方检验（60 人 × 20 个独立种子，N=60k）通过率 ≥ 17/20 ✅ **已实现**
- [x] 权重 1:2:3 的三人，12 万次后频次比 ≈ 1:2:3（±1%） ✅ **已实现**
- [x] `verify-draw.ts` 对 100 条记录全部复算成功 ✅ **已实现**
- [x] 篡改 `chosenId` / `seed` / `nonce` / `eligible` / `weights` 全部被检出 ✅ **已实现**

**演出不改结果（I2）**：

- [x] 1000 组随机动画参数（含 promax 开关），`chosenId` 恒定 ✅ **已实现**
- [x] ESC 跳过与完整播放，结果一致 ✅ **已实现**（SKIP 只改演出状态，不碰 record）

**数据安全（I3）**：

- [x] 两阶段提交：`pending` 记录在确认前崩溃仍可检出 ✅ **已实现**
- [ ] 更新过程中强杀，重启后能正常启动（旧版或新版）
- [ ] 磁盘满时写入失败，程序不崩溃且提示明确

**现场可控（I4）**：

- [ ] 空格开始 / 停止；ESC 跳过；Ctrl+Z 撤销
- [ ] 副屏拔掉后自动回退单屏模式

### 18.4 M1 实现记录

M1 已落地，**78 项测试全部通过**，零第三方依赖（Node 24 原生 TypeScript + 内置测试运行器）。

#### 交付文件

| 文件 | 职责 |
|---|---|
| `src/domain/sha256.ts` | 同步 SHA-256（零依赖，与 `node:crypto` 逐字节对齐） |
| `src/domain/rng.ts` | CSPRNG + 确定性 RNG + 运行码/口令 |
| `src/domain/weighted.ts` | 拒绝采样加权抽样 |
| `src/domain/policy.ts` | 三模式参与池 + 标记增删 |
| `src/domain/draw.ts` | 抽取编排 + 动画规划 |
| `src/domain/verify.ts` | 离线验证器（6 项检查） |
| `scripts/verify-draw.ts` | CLI 验证工具 |
| `tests/*.test.ts` | 78 项测试 |

#### 实现中修正的三个问题

**① 卡方检验不能单种子断言**

初版测试用单个种子做卡方检验，结果失败（chi²=86.94 > 临界值 77.93）。诊断后发现这是**统计假阳性**：单种子卡方检验本身就有 α=5% 的失败概率。

实测 20 个独立种子的通过率是 **19/20**，正好等于理论期望。

**修正**：改为「20 个种子中至少 17 个通过」。二项分布 B(20, 0.95) 下 P(X≤16) ≈ 0.0074，极难偶然触发。

> 这条经验适用于所有统计类测试：**不要对单次随机结果做分布断言**。

**② `revertDrawMarks` 漏还原 `lastDrawnAt`**

撤销抽取时只减了 `totalDrawn`，没有恢复 `lastDrawnAt`。测试用快照对比抓到了。

**修正**：增加 `prevLastDrawnAt` 参数，由调用方传入抽取前的快照值。

**③ 拒绝采样的「模偏」测不出来**

权重和 = 7 时，理论模偏约 `4/2³² ≈ 9.3e-10`，采样几十万次也观测不到。

**修正**：改为验证**行为**——统计拒绝次数是否符合理论值（70 万次采样应几乎零拒绝）。

#### 已验证的关键性质

| 性质 | 测试 |
|---|---|
| SHA-256 与 `node:crypto` 对 112 组随机数据完全一致 | `sha256.test.ts` |
| 同种子 → 同序列；不同种子 → 不同序列 | `rng.test.ts` |
| 确定性 RNG 输出覆盖完整 uint32 范围（16 桶均匀） | `rng.test.ts` |
| 口令 100 种取值构成双射，且只取决于第 3、4 位 | `rng.test.ts` |
| 权重 1:2:3 实测 0.1664 / 0.3347 / 0.4988 | `weighted.test.ts` |
| 单次模式可连续抽中同一人，池子不缩小 | `policy.test.ts` |
| 永久模式一轮内不重复，新轮全部复活 | `draw.test.ts` |
| 窗口模式抽完所有人后池为空 | `draw.test.ts` |
| **1000 组动画参数不改变 `chosenId`** | `draw.test.ts` |
| 篡改 5 类字段（chosenId/seed/nonce/eligible/weights）全部检出 | `verify.test.ts` |

#### 运行方式

```bash
npm test                                    # 全部 78 项
node --experimental-strip-types scripts/verify-draw.ts <记录.json>
```

#### 尚未覆盖（留给后续里程碑）

| 项 | 里程碑 |
|---|---|
| ESC 跳过与完整播放结果一致 | M5 |
| 两阶段提交落盘 / 断电恢复 | M0 |
| 队列初相求解（已用 `verify-queue-phase.mjs` 验证算法，待接入渲染） | M2 |
| 撤销的完整链路（命令层） | M0 |

---

## 19. 风险登记册

| # | 风险 | 影响 | 概率 | 缓解措施 |
|---|---|---|---|---|
| R1 | 未签名被 Defender 误报 | 高 | 中 | 不用 UPX/自解压；提供 checksums；提交误报 |
| R2 | 现场机器无管理员权限 | 中 | 中 | 绿色版为主，全程免提权 |
| R3 | GitHub 在国内不可达 | 中 | 高 | 多源回退 + 离线包兜底 |
| R4 | 私钥泄露 → 伪造更新包 | 高 | 低 | 私钥永不入库；`*.key` 进 gitignore |
| R5 | 60 人名字读不清 | 中 | 高 | 视窗环 28px + 中奖大字揭示 |
| R6 | 高速段音频爆音 | 中 | 中 | 峰值归一化 + 交叉淡化 |
| R7 | 转盘 4K 掉帧 | 中 | 中 | LOD + 预烘焙纹理 |
| R8 | 主持人误操作 | 中 | 高 | 撤销 + 二次确认 + 审计日志 |
| R9 | 口令被路人破解 | 低 | 中 | 5 次错误锁 60 s；文档声明非安全边界 |
| R10 | 音效版权 | 高 | 低 | 全部程序化合成，不扒现成素材 |
| R11 | 字体版权 | 高 | 低 | 自研点阵字体，不打包 MC 字体 |
| R12 | NativeAOT 编译失败 | 中 | 低 | 确认 VS 装了 C++ 工作负载 |

---

## 20. 未决问题

| # | 问题 | 建议 | 需要谁决定 |
|---|---|---|---|
| Q1 | 喜报的具体视觉风格（配色、粒子类型、是否有背景音乐） | 建议先做一版中性风格，现场再调 | 产品 |
| Q2 | 皮肤系统首版做几套 | 建议 2 套（深色霓虹 / 浅色简约） | 产品 |
| Q3 | 音效素材：全程序化合成 vs 部分采样 | 建议 tick 全合成，结束音可采样（需授权） | 产品 |
| Q4 | 是否需要「抽奖结果导出为图片/CSV」 | 建议都要，成本很低 | 产品 |
| Q5 | 是否做在线量子随机源（P2） | 建议延后，先做本地 CSPRNG + 可验证 | 产品 |
| Q6 | 单次模式是否需要"连抽 N 人"（一次点击出多个） | 建议 P2 | 产品 |

---

## 附录 A：口令速查表

运行码第 3、4 位 → 口令 `(N + 7) mod 100`

| d₃d₄ | 口令 | d₃d₄ | 口令 | d₃d₄ | 口令 | d₃d₄ | 口令 |
|---|---|---|---|---|---|---|---|
| 00 | 07 | 25 | 32 | 50 | 57 | 75 | 82 |
| 01 | 08 | 26 | 33 | 51 | 58 | 76 | 83 |
| 02 | 09 | 27 | 34 | 52 | 59 | 77 | 84 |
| 03 | 10 | 28 | 35 | 53 | 60 | 78 | 85 |
| 04 | 11 | 29 | 36 | 54 | 61 | 79 | 86 |
| 05 | 12 | 30 | 37 | 55 | 62 | 80 | 87 |
| 06 | 13 | 31 | 38 | 56 | 63 | 81 | 88 |
| 07 | 14 | 32 | 39 | 57 | 64 | 82 | 89 |
| 08 | 15 | 33 | 40 | 58 | 65 | 83 | 90 |
| 09 | 16 | 34 | 41 | 59 | 66 | 84 | 91 |
| 10 | 17 | 35 | 42 | 60 | 67 | 85 | 92 |
| 11 | 18 | 36 | 43 | 61 | 68 | 86 | 93 |
| 12 | 19 | 37 | 44 | 62 | 69 | 87 | 94 |
| 13 | 20 | 38 | 45 | 63 | 70 | 88 | 95 |
| 14 | 21 | 39 | 46 | 64 | 71 | 89 | 96 |
| 15 | 22 | 40 | 47 | 65 | 72 | 90 | 97 |
| 16 | 23 | 41 | 48 | 66 | 73 | 91 | 98 |
| 17 | 24 | 42 | 49 | 67 | 74 | 92 | 99 |
| 18 | 25 | 43 | 50 | 68 | 75 | 93 | 00 |
| 19 | 26 | 44 | 51 | 69 | 76 | 94 | 01 |
| 20 | 27 | 45 | 52 | 70 | 77 | 95 | 02 |
| 21 | 28 | 46 | 53 | 71 | 78 | 96 | 03 |
| 22 | 29 | 47 | 54 | 72 | 79 | 97 | 04 |
| 23 | 30 | 48 | 55 | 73 | 80 | 98 | 05 |
| 24 | 31 | 49 | 56 | 74 | 81 | 99 | 06 |

---

## 附录 B：算法伪码

### B.1 一次完整抽取

```
function draw(people, mode, epoch, settings):
    pool = buildPool(people, mode, epoch)
    if pool.length == 0:
        raise NoEligiblePerson

    # ① 生成种子并公示承诺
    seed  = CSPRNG(32 bytes)
    nonce = CSPRNG(16 bytes)
    seedCommit = SHA256(seed)          # 事前公示

    # ② 确定性抽取（可复现）
    rng = DeterministicRng(seed)       # SHA256(seed || counter)
    sorted = pool.sortBy(id)           # 顺序规范化！
    winner = pickWeighted(sorted, rng)

    # ③ 规划动画（不影响结果）
    plan = planAnimation(winner, sorted, settings)
    # plan 包含：turns, profile, queuePhase, landAtBoundary, δ

    # ④ 落盘（两阶段）
    record = DrawRecord {
        eligible: sorted.map(id),
        eligibleHash: SHA256(JSON(sorted.map(id))),
        weights: sorted.toWeightMap(),
        seedCommit, seed, nonce,
        chosenId: winner.id,
        animation: plan,
        status: mode == 'single' ? 'confirmed' : 'pending'
    }
    persist(record)

    # ⑤ 演出
    play(plan)

    # ⑥ 确认
    if mode != 'single':
        await hostConfirm()            # 或自动确认
        applyMarks(people, winner, mode, epoch)
        record.status = 'confirmed'
        persist(record)

    return record
```

### B.2 动画规划（含队列初相求解）

```
function planAnimation(winner, pool, settings):
    S     = min(pool.length, 22)
    alpha = 360 / S

    # 总转角：整数圈 + 落到目标
    if settings.promax:
        turns  = 4 + rand(0, 2)
        target = boundaryOf(winner) + rand(-0.4, 0.4) * alpha
    else:
        turns  = 3 + rand(0, 2)
        target = centerOf(winner)

    theta_total = turns * 360 + target
    C = round(theta_total / alpha)      # 槽位步数

    # 指针槽索引（顶部 0° 对应的槽）
    jStar = 0

    # 反向推演 C 步 → 初始 head
    head = solveInitialHead(C, jStar, winnerIndex, pool.length, S)

    return { thetaTotal: theta_total, queuePhase: head, S, alpha, ... }

# 传送带模型：确定且可逆
function solveInitialHead(C, jStar, winnerIdx, N, S):
    # 终态：槽 jStar 显示 winnerIdx
    # 反向推演：每退一步，head 减 1，隐藏区槽位内容回滚
    state = finalState(jStar -> winnerIdx)
    for i in 0..C-1:
        state = stepBackward(state)
    return state.head
```

### B.3 确定性 RNG

```
function DeterministicRng(seed):
    counter = 0
    buffer  = empty
    offset  = 0
    return function():
        if offset + 4 > length(buffer):
            buffer = SHA256(seed || uint32_be(counter))
            counter += 1
            offset = 0
        v = uint32_be(buffer[offset..offset+4])
        offset += 4
        return v
```

### B.4 加权抽样（拒绝采样）

```
function pickWeighted(pool, rand32):
    sum = Σ pool[i].weight
    limit = floor(2^32 / sum) * sum
    do:
        r = rand32()
    while r >= limit              # 丢弃模偏尾部
    acc = r mod sum
    for p in pool:
        if acc < p.weight: return p
        acc -= p.weight
    unreachable
```

### B.5 tick 时刻（指数减速闭式解）

```
θ(t) = θ_total · (1 - e^(-t/τ))
第 k 次跨越（θ = k·α）：
    t_k = -τ · ln(1 - k·α / θ_total)
有效范围：k·α < θ_total
```

---

### 18.5 M0 实现记录

M0 已落地：Electron 壳可启动、状态机可驱动、持久化具备原子性。**56 项 M0 测试 + 78 项 M1 测试，共 134 项全部通过**。

#### 交付文件

| 文件 | 职责 |
|---|---|
| `src/app/paths.ts` | ROOT 解析（绿色版/安装版）+ 路径表派生 |
| `src/app/machine.ts` | 状态机（10 状态、7 事件、纯函数） |
| `src/app/persistence.ts` | 原子写 + 两阶段提交 + 崩溃恢复 + 滚动备份 |
| `src/main/main.ts` | Electron 主进程（窗口/IPC/单实例锁） |
| `src/preload/preload.ts` | contextBridge 白名单 |
| `src/renderer/` | 渲染进程骨架（M0 占位，M2 换转盘） |
| `scripts/build-main.mjs` | esbuild 打包主进程与 preload |
| `scripts/start.mjs` / `dev.mjs` | 启动脚本（处理 ELECTRON_RUN_AS_NODE） |
| `vite.config.ts` | 渲染进程构建 |

#### 实现中修正的五个问题

**① Electron 主进程不能打成 ESM** ⚠️

首次构建用 `format: 'esm'`，启动报：

```
SyntaxError: The requested module 'electron' does not provide an export named 'BrowserWindow'
```

`electron` 是 CJS 模块，Electron 加载器不提供 ESM 具名导出。而 `package.json` 有 `"type": "module"`，`.js` 默认按 ESM 解析。

**修正**：主进程与 preload 都打成 **CJS**，产物扩展名用 `.cjs` 强制 Node 按 CommonJS 解析。

**② CJS 里 `import.meta.url` 是 undefined**

从 ESM 切到 CJS 后，`fileURLToPath(import.meta.url)` 抛 `ERR_INVALID_ARG_TYPE`。CJS 下应直接用 `__dirname`。

**③ 环境变量 `ELECTRON_RUN_AS_NODE=1` 会导致 electron 模块为空对象**

表现为：

```
TypeError: Cannot read properties of undefined (reading 'requestSingleInstanceLock')
```

该变量让 Electron 以纯 Node 模式运行，`require('electron')` 返回 `{}`。

**修正**：`scripts/start.mjs` 启动前显式 `delete env.ELECTRON_RUN_AS_NODE`。

**④ 渲染入口路径少跳一级**

`__dirname` 是 `dist/main/`，渲染产物在 `dist/renderer/`，所以是 `../renderer/` 而非 `../../renderer/`。

**⑤ 开发模式版本号显示成 Electron 版本**

未打包时 `app.getVersion()` 返回 Electron 自身版本（显示为 `v45.6.2`）。

**修正**：未打包时从 `package.json` 读取（显示 `v0.1.0`）。

#### 已验证的关键性质

| 性质 | 测试 |
|---|---|
| ROOT 解析：环境变量 > portable.flag > 可写性 > 安装版 | `paths.test.ts` |
| `portable.flag` 优先于可写性判断 | `paths.test.ts` |
| 状态机 10 状态 × 7 事件全组合不抛异常 | `machine.test.ts` |
| ProMax 完整链路 fakeStop→hold→reverse→reSpin→settling | `machine.test.ts` |
| SKIP 不改变 `chosenId`（I2） | `machine.test.ts` |
| 单次模式 CONFIRM 不触发落盘，窗口/永久触发 | `machine.test.ts` |
| 原子写 100 次无 `.tmp` 残留 | `persistence.test.ts` |
| 断电时 `pending` 记录仍可检出 | `persistence.test.ts` |
| 路径穿越防护（9 种恶意 id） | `persistence.test.ts` |
| 备份保留份数与清理 | `persistence.test.ts` |

#### 运行方式

```bash
npm test          # 134 项
npm run build     # 打包主进程 + 渲染进程
npm start         # 启动（自动清理 ELECTRON_RUN_AS_NODE）
npm run dev       # 开发模式（Vite HMR）
```

#### 实际运行截图

窗口 1600×900，状态 `idle → spinning`，抽取「同学48」，版本号 `v0.1.0`，ROOT 解析为 `portable @ K:\deepseek\Lottery`。

#### 尚未覆盖（留给后续里程碑）

| 项 | 里程碑 |
|---|---|
| 真实 roster 读写接入 | M4 |
| 强杀进程 20 次的完整恢复演练 | ✅ M7 已完成 |
| 副屏窗口与控制台窗口 | M4 |
| 转盘渲染替换占位符 | M2 |

---

### 18.6 M2 实现记录

M2 已落地：视窗环转盘可渲染、可旋转、可换名，§k 乱码生效，端到端全链路验证通过。**186 项测试全部通过**。

#### 交付文件

| 文件 | 职责 |
|---|---|
| `src/render/wheel/geometry.ts` | 视窗环几何：槽位、角度、透明度、字号 |
| `src/render/wheel/queue.ts` | 队列初相求解 + 换名状态机 |
| `src/render/wheel/motion.ts` | 减速曲线（含尾部加速）+ 缓动函数 |
| `src/render/wheel/scramble.ts` | §k 乱码字形层（25Hz 节流） |
| `src/render/wheel/wheel.ts` | PixiJS 渲染器（LOD + 预烘焙 + 遮罩） |
| `src/renderer/main.ts` | 状态机 + 动画循环 + 队列驱动 |
| `scripts/check-e2e-draw.mjs` | 端到端抽取模拟（64 组） |
| `scripts/verify-render.mjs` | CDP 驱动的渲染验证 |

#### 实现中修正的六个问题

**① CSP 阻止 unsafe-eval，PixiJS 无法初始化** ⚠️

```
转盘初始化失败: Current environment does not allow unsafe-eval,
please use pixi.js/unsafe-eval module to enable support
```

我们的 `index.html` 有严格 CSP（无 `unsafe-eval`），而 PixiJS 默认用 `new Function()` 生成着色器同步代码。

**关键认知**：`pixi.js/unsafe-eval` 名字有误导性——它其实是**不使用 eval 的 polyfill 实现**（覆盖 `_unsafeEvalCheck` 等方法）。导入它是「加固」而非「放宽」，CSP 无需修改。

**修正**：在导入 pixi.js 之前 `import 'pixi.js/unsafe-eval'`。

**② 字号算法漏了径向约束，文字严重溢出**

初版只按切向弧长算字号：

```
槽角 16.364°，中径弧长 84.8px，字号 = 84.8 × 0.55 = 46.7px
但径向可用长度只有 234px，"同学48" 5 字 × 47px = 235px → 溢出
```

径向排版时有两个约束**同时**生效：切向（字号 < 弧长）与径向（字数 × 字号 < 径向长度）。初版只考虑前者。

**修正**：`planRadius` 同时按两者取最小值，并引入 `maxNameChars`（由 `computeGeometryWithNames` 计算）。修正后字号 34.1px，全部名字完整显示。

**③ 队列从未被驱动，换名机制完全失效** ⚠️⚠️

这是最严重的问题。算法正确、单元测试全绿，但渲染层**从未调用 `stepQueue`**：

```ts
wheel.setNames(...)   // 只设置一次初始值
wheel.setAngle(...)   // 每帧只改旋转角
// ← stepQueue 从未被调用
```

结果：槽内容永远是初始值，转盘转得再欢也不会换名，停转时指针指向的人是**随机的**，与抽奖结果无关。

**修正**：新增 `syncQueueToAngle(angle)`，每帧按 `floor(|angle| / slotAngle)` 推进队列，且只在步数变化时重建文字节点。

**④ 指数曲线渐近，末尾必然少一步** ⚠️⚠️

端到端模拟测出所有 64 组都失败，症状是队列步数恒少 1（65/66、87/88）。

根因：`θ(t) = θ_total·(1 − e^(−t/τ))` 永远到不了 `θ_total`，所以 `floor(φ/α)` 总比目标少一步，指针停在前一个槽。

**修正**：动画结束时显式补齐 —— 把角度与队列都推到精确终点。

```ts
const targetAngle = state.startAngle + state.curve.thetaTotal
state.currentAngle = targetAngle
wheel.setAngle(targetAngle)
syncQueueToAngle(targetAngle)   // ★ 必须补
```

同时加了反证测试：不补正时 `queueSteps < steps` 必然成立。

**⑤ 纯指数减速尾部节奏断裂**

τ=1.6 时最后两次 tick 间隔达 **1.109s**，听感从「哒哒哒」变成「哒……哒……」，且总时长 7.15s 现场太拖沓。

**修正**：引入尾部加速。但第一版直接换衰减率导致**速度瞬间翻倍**（43.6 → 87.3 度/秒），视觉上「一顿再冲出去」。

正确解法：尾部用**线性减速**，起速严格等于主段末速度。

```
v₁ = (θ/τ)·e^(−t₁/τ) = tailThreshold/τ
减速时间 T = 2·tailThreshold/v₁ = 2τ
```

实测：切换点速度连续（OK），tick 间隔严格单调（0.152 → 0.663s），总时长 6.54s。

**⑥ 状态机要求 decelerating → settling 必须发 PHASE_END**

直接发 `SETTLED` 会被拒绝（状态机只接受 `settling` 状态下的 SETTLED），表现为卡在 `decelerating`。

**修正**：`highlightWinner` 中先发 `PHASE_END` 推进到 `settling`，再发 `SETTLED`。

#### 已验证的关键性质

| 性质 | 测试 |
|---|---|
| 队列算法与独立参考实现 644 组全组合一致 | `queue.test.ts` |
| **端到端：停转时指针必须显示 winner**（N=45..60，多 winner 多圈数） | `queue.test.ts` |
| 反证：不补末尾步骤必然步数不足 | `queue.test.ts` |
| 隐藏区透明度：150°=1、180°=0、210°=1 | `geometry.test.ts` |
| 视窗环字号 > 全环字号 60% | `geometry.test.ts` |
| **滴答区停留 ≥ 2s**（τ ≥ 1.513 的数学下限） | `motion.test.ts` |
| dwell 只与 τ 有关，与总转角无关 | `motion.test.ts` |
| 用槽角而非人数算 tick 率（音频关键） | `motion.test.ts` |
| 缓动函数端点正确且单调 | `motion.test.ts` |
| 乱码保持长度、中文换汉字、拉丁换字母 | `scramble.test.ts` |
| 25Hz 节流下 1 秒刷新约 25 次 | `scramble.test.ts` |

#### 实际运行验证（CDP 驱动）

```
0.5s: decelerating  φ 387°   1.83 rev/s  LOD mid
2.5s: decelerating  φ 1140°  0.52 rev/s  LOD mid
5.0s: decelerating  φ 1378°  0.11 rev/s  LOD low
7.0s: decelerating  φ 1440°  0.00 rev/s  LOD low
7.5s: settling      φ 1440°
8.0s: revealed      φ 1440°  → 显示「同学17」
```

转盘停在 1440°，指针指向「同学17」，结果覆盖层显示「同学17」——**两者完全一致**，验证初相求解正确。

#### 运行方式

```bash
npm test                              # 186 项
node --experimental-strip-types scripts/check-e2e-draw.mjs   # 端到端 64 组
npm start                             # 启动（CDP 验证需加 --remote-debugging-port=9222）
```

#### 尚未覆盖（留给后续里程碑）

| 项 | 里程碑 |
|---|---|
| 音效调度接入曲线（tickTimes 已就绪） | M3 |
| ProMax 时间轴接入渲染 | M5 |
| 4K 下实际帧率测量 | ✅ M7 已完成 |
| 乱码层用点阵图集替代 fillText | ✅ M7 实测无需优化（500 人 170 fps） |

---

### 18.7 M2 UI 调整记录（2026-12-10）

#### ⚠️ 关键修正：文字必须保持水平（旋转时不能跟着歪）

> **【已废弃 — 2026-12-10 二次修正】**
> 本节结论「文字必须保持水平」是**错误理解**。
> 用户真正的需求是：**文字随位置旋转朝向**（经典轮盘）。
> 见下方「最终版：切向排版 + 随位置旋转」。
> 保留本节是为了记录这个容易走错的分岔。

**问题**：用户反馈「旋转的时候文字是固定角度没有围绕中心」。

**根因**：文字节点挂在会整体旋转的 `root` 容器下。视觉朝向为：

```
实际朝向 = root.rotation + text.rotation
```

初版只设了 `text.rotation = 0`，所以文字跟着 `root` 一起转 ——
表现为「文字被甩着走」，在 90°、180° 位置甚至是倾倒的。

**修正**：每帧把每个字符节点的 `rotation` 设为 `-root.rotation`：

```ts
private updateTextUpright(): void {
  const counter = -this.root.rotation
  for (const nodes of this.charNodes)
    for (const n of nodes) n.rotation = counter
}
```

必须在 `setAngle()` 与 `update()` 两处都调用：
- `setAngle()` 里调用 → 避免文字在下一帧前露出倾斜
- `update()` 里调用 → 兜底每帧同步

**效果**：位置绕圆心公转，自身朝向恒定 → 读起来始终是水平的。

根据实际观感反馈做的四项调整。**191 项测试通过**。

#### 需求与实现

| 需求 | 实现 | 代价 |
|---|---|---|
| 去掉扇区分隔，只要名字 | 背景改为「整圆基底 + 外沿细环 + 中心圆盘」三件，无 22 条分隔线 | 无 |
| 背景留给皮肤自定义 | 背景收归 `rebuildBackground()` 单一入口，皮肤只需替换该方法 | 无 |
| 名字横着放 | `rotation` 不再设置，文字保持正立 | **字号被迫变小**（见下） |
| 字号适当调小 | 水平排版下 5 字 15.0px | 几何必然 |
| 乱码更像 MC | 换字符池 + 20Hz + 等宽字体 | 无 |

#### 关键取舍：水平排版必然导致小字号

水平排版时文字沿**切向**展开，宽度受槽弧长限制：

```
槽角 16.364°、中径 297px → 弧长 84.8px
  2 字 → 37.3px     3 字 → 24.9px
  4 字 → 18.7px     5 字 → 15.0px
```

对比径向排版（沿半径书写，宽度受径向长度限制）：

```
径向长度 234px
  2 字 → 117px      3 字 → 78px
  4 字 → 58.5px     5 字 → 46.8px
```

**这不是审美选择，是几何必然。** 用户接受的「适当调小」正好是 15px 这个量级。

`planRadius(canvasSize, geo, horizontal)` 保留 `horizontal=false` 作为备选，将来若字号被诟病可一键切回。

#### §k 乱码的最终实现（2026-12-10 二次校准）

用户反馈：「乱码要纯随机甚至要包括特殊字符，要有那种字乱跳的感觉」。

##### ① 纯随机多字符集

字符池扩展为 8 类共 2654 个字符：

| 类别 | 字数 | repeat | 项数 |
|---|---|---|---|
| CJK 常用字 | 120 | 10 | 1200 |
| 拉丁（大小写） | 52 | 10 | 520 |
| 数字 | 10 | 12 | 120 |
| 半角符号 | 19 | 12 | 228 |
| 全角特殊符号 | 17 | 10 | 170 |
| 希腊字母 | 20 | 10 | 200 |
| 日文假名 | 20 | 6 | 120 |
| 俄文字母 | 16 | 6 | 96 |

实测 CJK 占 45.2%、非 CJK 占 54.8%。

⚠️ **权重陷阱**：`repeat(n)` 的倍数**不等于**最终占比。
初版 `repeat(55/12/8/8/6/4/4/3)` 看似合理，实测 CJK 占 **84.6%** ——
因为 CJK 池有 120 字，其他池字数少，绝对项数差距被放大。
必须按「目标占比」反推倍数，而不是拍脑袋给倍数。

##### ② 「字乱跳」的实现

关键认知：**整串替换只能做到「内容在变」，做不到「字在跳」**。

真正像 MC §k 打散的，是每个字符**位置也在动**。实现分两步：

**a. 逐字符渲染**

从「每槽一个 Text」改为「每槽每字符一个 Text」：

```
节点数：22 槽 → 22 × 平均 4 字 ≈ 88 个
```

代价可接受（Pixi 下每个 Text 是独立纹理，但字号小、数量百级）。

**b. 位置抖动**

每次刷新（50ms）重新随机每个字符的偏移：

```ts
JITTER_X = 0.06  // 水平 ±0.06 字号（几乎不横移）
JITTER_Y = 0.14  // 垂直 ±0.14 字号（高低错落）
```

为什么水平抖动要小于垂直：水平过大会让相邻字符互相压叠，整串糊成一团。
垂直抖动产生「高低错落」而不重叠，观感是「字在抖」而非「字在乱撞」。

##### ③ 关键陷阱：按原名字宽度分配格子

乱码字符宽度不等（汉字 1em、字母 0.55em）。若按**乱码后**的字符算宽度：

- 每次刷新整串总宽都变
- 文字左右跳动
- 严重时超出槽角撞到邻居

**正解**：用**原名字**的宽度固定「每字符占的格子」，乱码只填进固定格子。
这样整串起止位置始终稳定，只有内容在变 —— 这才是 MC 的观感。

##### ④ 第一次校准的遗留结论

以下三条仍然成立（上一轮已修）：

初版「不像 MC」的三个根因：

| 问题 | 原因 | 修正 |
|---|---|---|
| 看起来像墨块 | 字符池用了「龘齉爨灪麤彠」笔画极密的字，15px 下糊成一团 | 改用笔画密度中等、结构简单的字（口日田目山木火人手足…） |
| 闪烁节奏不对 | 25Hz 偏快 | 改为 **20Hz（50ms）**，这是 MC 的实际值 |
| 宽度会跳动 | 默认字体中文宽度不等 | 改用等宽字体栈（Consolas + 等宽回退） |

**MC 混淆的四个本质特征**（写进 `scramble.ts` 注释）：

1. 等宽 —— 每字符同宽，刷新时整行不抖动
2. 同字符集 —— 视觉粗细/大小一致
3. 高频 —— 每 50ms 整体换一遍
4. 密度均匀 —— 不出现某字特别空、某字特别黑

#### 顺带修正的两个视觉问题

**① 文字挤在环带中部**

初版取 `(outer + inner)/2 = 297px`，名字挤在中间，外沿留大片空白，视觉重心塌陷。

改为 `inner + textRadius × 0.78`（贴近外沿），名字分布均匀，中心空区更大，指针指向更明确。

**② 底部遮罩不干净**

初版遮罩 `alpha = 0.97`，边缘露出半透明的字，像「有字要冒出来又缩回去」。

改为 `alpha = 1` 且外扩 6px。文字层自身的 `hiddenAlpha` 负责渐变，遮罩只负责彻底遮盖 —— 两层分工明确。

#### 新增测试

| 测试 | 验证 |
|---|---|
| 水平排版字号受弧长约束 | 22 槽 3 字 → 15–30px |
| 字数越多字号越小 | 2→3→4→5→6 严格递减 |
| 水平 vs 径向字号对比 | 径向更大但会倒置 |
| 乱码池不含笔画过密的字 | 排除龘齉爨灪等 8 个字 |
| 默认 20Hz | 50ms 周期准确 |
| 乱码池覆盖度 | 300 次采样出现 > 40 种字符 |

---

#### 最终版：切向排版 + 随位置旋转（2026-12-10）

用户提供参考图后确定的正确视觉：

```
       同学1          ← 顶部：水平正立
  同学22      同学2
同学4              同学3   ← 右侧：竖排（从上往下）
  同学5        同学7
       同学6          ← 底部：倒置
```

**核心规则**：文字沿圆周**切向**排布，并**随位置旋转朝向**。
不抵消父容器旋转 —— 转盘转，文字跟着转，这才是轮盘的样子。

##### 数学约定

角度 θ（0° = 12 点方向，顺时针为正）：

| 量 | 公式 |
|---|---|
| 位置 | `(sin θ · R, −cos θ · R)` |
| 文字行进方向 | `(cos θ, sin θ)` |
| 文字朝向 | `rotation = θ` |

| θ | 位置 | 视觉 |
|---|---|---|
| 0° | 顶部 | 水平正立 |
| 90° | 右侧 | 竖排（上→下） |
| 180° | 底部 | 倒置 |
| 270° | 左侧 | 竖排（下→上） |

##### 三次走错的方向（记录教训）

| 尝试 | 结果 | 为什么错 |
|---|---|---|
| ① 文字放 root 内，`rotation = 0` | 文字被甩着走 | 排版偏移量在局部坐标系，被一起旋转 |
| ② 文字放 root 内，`rotation = −phi` 抵消 | 只有顶部看着水平 | 字形正立了，但整串仍沿被旋转的斜线排列 |
| ③ 文字移出 root，世界坐标水平排版 | 文字永远水平 | **方向反了** —— 需求是「随位置转」，不是「永远水平」 |

**教训**：在坐标系问题上，「反向抵消」和「顺势跟随」都可能是对的，
取决于用户要的是哪一种。必须先看到参考图再动手。

##### 字号：切向排版下由弧长决定

切向排版时，文字沿圆周展开，宽度受**槽弧长**限制：

```
中径 297px、22 槽 → 弧长 84.8px
字号 = 弧长 × 0.68 / 最长字数
  3 字 → 19.2px
  4 字 → 14.4px
  5 字 → 11.5px
```

**0.68 系数是实测调出来的**：

| 系数 | 3 字字号 | 间隙 | 效果 |
|---|---|---|---|
| 0.86 | 24.3px | 12px | 字与字几乎贴死 |
| **0.68** | **19.2px** | **27px** | **清晰独立** |

原因：文字块的**实际视觉边界**比理论宽度大（字形左右各有留白，
汉字与数字宽度又不同），必须留足余量。

##### 与「径向排版」的对比

径向排版（文字沿半径向外书写）能用到 46.8px（5 字），字号大得多，
但方向不符合参考图。`planRadius(size, geo, horizontal)` 的
`horizontal=false` 分支保留了径向实现，可随时切换。

##### 逐字符位置计算

```ts
const along = (acc + w / 2) * squeeze + jx * fontSize  // 切向偏移
const perp  = jy * fontSize                            // 径向偏移（抖动）
node.x = cx + dirX * along - dirY * perp
node.y = cy + dirY * along + dirX * perp
node.rotation = angleRad   // 随位置旋转
```

抖动在**切向/径向**两个方向上分解，而不是屏幕 x/y ——
这样文字转到底部时抖动方向仍然相对于文字块本身，观感一致。

---

### 18.8 M3 实现记录（2026-12-10）

M3 已落地：音频引擎可真实发声，tick 与视觉共用同一份时间数据。**213 项测试通过**。

#### 交付文件

| 文件 | 职责 |
|---|---|
| `src/audio/synth.ts` | 纯数学层（区域判定/交叉淡化/包络/抖动/张力）+ `TickEngine` |
| `src/renderer/main.ts` | 接入动画循环 |
| `tests/audio.test.ts` | 18 项测试 |
| `scripts/verify-audio.mjs` | CDP 验证脚本 |

#### 关键设计：音频与视觉共用时间数据

```
减速曲线 buildDecelCurve()
    ├─→ angleAt(t)   → 转盘角度（视觉）
    └─→ tickTimes[]  → tick 时刻（音频）
```

两者来自**同一个闭式解**，所以不可能出现音画不同步。
这是把 `tickTimes` 放在 `motion.ts` 而不是 `audio/` 的原因。

#### 三段区域与交叉淡化

| tick 率 | 区域 | 合成方式 |
|---|---|---|
| > 30Hz | `am` | 带通噪声 + 以 tickRate 为频率的幅度调制 |
| 8–30Hz | `crossfade` | 对数插值平滑过渡 |
| < 8Hz | `discrete` | 纯离散点击 |

**为什么用对数插值而非线性**：

```
几何中点 √(8×30) ≈ 15.5Hz  →  50/50（对数插值的结果）
线性中点 19Hz             →  离散已占不到 50%
```

人耳频率感知接近对数。线性插值会让低频段的离散点击「消失得太快」，
听感上从「哒哒哒」突然变成「嗡嗡」，缺了过渡。

#### 前瞻调度（音质的决定性因素）

```
setInterval 抖动  ±15ms
高速段 tick 间隔  15ms
```

用 `setInterval` 直接发声必然听到抖动。正解是 Web Audio 的
`start(when)` —— 采样级精确，由音频线程按时刻播放。

```
每 25ms 跑一次调度循环
  把 [now, now+100ms) 窗口内的 tick 全部 start(when=精确时刻)
```

100ms 前瞻足以覆盖主线程卡顿。

#### tick 合成链

```
噪声脉冲（3ms）→ 带通（1.8kHz, Q=3.2）→ 包络（快衰减）→ master
```

三个细节：

| 细节 | 取值 | 理由 |
|---|---|---|
| 脉冲时长 | 3ms | 短于 2ms 太薄，长于 5ms 变「噗」 |
| 起振 | 0 → 峰值用 linearRamp | **绝不能用 step**，否则爆音 |
| 抖动 | 音高 ±3%、增益 ±12% | 避免机械感；由 tick 序号派生，可复现 |

#### 张力音

锯齿波 110Hz → 220Hz，滤波 400Hz → 3kHz，随剩余时间上升。

用**指数插值**（`a·(b/a)^t`）而非线性：音高感知是对数的。

停下瞬间硬切（20ms 淡出），不加尾巴 —— 要的是「戛然而止」的冲击感。

#### 实测验证

通过 CDP 注入探针统计音频节点创建：

| 阶段 | buf | gain | filter | osc |
|---|---|---|---|---|
| 开始（AM 层） | 1 | 3 | 1 | 1 |
| 减速 1.5s | 56 | 59 | 57 | 2 |
| 结束 | 88 | 92 | 89 | 3 |

88 = 65 ticks + AM 噪声源 + 结束音冲击，数字完全对得上。

#### 尚未覆盖

| 项 | 里程碑 |
|---|---|
| 音效包（皮肤）切换 | M5 |
| 音量/静音 UI | M4 |
| 爆音实测（需真实扬声器） | ⏳ 硬件相关，留待现场 |

---

### 18.9 M7 实现记录（2026-12-12）

M7 三项验收全部**实测通过**，不是估算。三个脚本都跑在隔离的临时 ROOT 里，
不触碰用户真实名单。

#### 交付脚本

| 脚本 | 验收项 | 命令 |
|---|---|---|
| `scripts/verify-m7-projection.mjs` | 5 米投影可读性 | `node scripts/verify-m7-projection.mjs 5` |
| `scripts/verify-m7-crash.mjs` | 断电恢复 20 次 | `node scripts/verify-m7-crash.mjs 20` |
| `scripts/bench-m7.mjs` | 500 人帧率 | `node scripts/bench-m7.mjs 500` |

一键跑全部：`npm run verify:m7`

#### M7.1 投影可读性

把"可读"转成可测量的**视角（弧分）**：`2·atan(字高/2 / 视距) `。
中文识别经验下限 20 弧分；假设 1920 宽投影约 2.4 m、观看距离 5 m。

实测（1920×1080，48 人）：

| 指标 | 实测 | 判据 |
|---|---|---|
| 盘面名字视角 | **34.9 弧分** | ≥ 20 |
| 枢纽大字视角 | **89.4 弧分** | ≥ 20 |
| 相邻名字中心距 / 字宽 | 106.4 / 99.5 px | 不重叠 |
| 字宽 / 槽位弧长 | 99.5 / 125.7 px | 不裁切 |

结论：盘面名字在 5 米处约为识别下限的 1.75 倍，枢纽揭晓大字约 4.5 倍。

#### M7.2 断电恢复

用 `SIGKILL` 强杀（Windows 上即 TerminateProcess），不给任何清理机会。

⚠️ **踩坑记录**：第一版演练在 `single` 模式下跑，20/20 "通过"——
但每轮都是 `pending=0`、历史目录为空。原因是 `single` 模式无状态、
**根本不落盘**（见 `orbit.html` 中 `domainMode !== "single"` 判断）。
那是"没有写入就没有损坏"的假通过。改用 `window` 模式重测才有效。

⚠️ **第二个坑**：`pending` 是在 `stopDraw()` 里写的，不是 `launchDraw()`。
只点"开始"后强杀，此时尚未写入。必须点"停止"触发减速，再在减速途中强杀——
那才是「pending 已写、confirm 未写」的真正危险窗口。

修正后 20/20 全部通过，每轮都覆盖写入路径：

```
第 1 轮 强杀@482ms → 重启 OK pending=1 弹窗=true 名单=48
       强杀瞬间 c0/p1 → 重启后 c0/p1 计入=confirmed → PASS
...
第 20 轮 强杀@164ms → 重启 OK pending=1 弹窗=true 名单=48
       强杀瞬间 c19/p1 → 重启后 c19/p1 计入=confirmed → PASS
```

每轮验证四件事：重启能就绪；roster 可解析且人数不变；pending 必须由 UI 询问
而非静默吞掉；历史记录无半截 JSON。确认后 pending 正确转为 confirmed。

#### M7.3 500 人压测

在渲染进程内用 `requestAnimationFrame` 自采样，统计真实帧间隔
（不受 CDP 截图干扰），分待机 / 旋转 / 减速三段。

实测（500 人，1600×900）：

| 阶段 | 帧数 | fps | p50 | p95 | max |
|---|---|---|---|---|---|
| 待机 | 510 | **170** | 5.0 | 5.1 | 360 |
| 旋转 | 570 | **190** | 5.0 | 5.2 | 40 |
| 减速 | 494 | **197.7** | 5.0 | 5.1 | 25.1 |

最低 170 fps，门槛 55 fps，余量 3 倍以上。盘面始终只有 22 个槽（视窗环），
人数增长不影响渲染开销——这正是视窗环设计带来的收益。

待机段 `max 360ms` 是首帧建轮盘的初始化抖动，属一次性开销。

#### 尚未覆盖

| 项 | 原因 |
|---|---|
| 真实投影仪 + 真实教室光线下的人工确认 | 需要物理设备与现场 |
| 爆音实测 | 需要真实扬声器 |

脚本能证明几何尺寸与帧率达到门槛，但"现场看着舒服"仍需一次真实彩排。

---

*文档结束。*
