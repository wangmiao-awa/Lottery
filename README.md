# 抽奖软件

> 真随机 · 可验证 · 现场不翻车

Windows 桌面抽奖 / 点名程序。转盘式交互，面向 45–60 人（实测可跑到 300 人），支持单次 / 窗口 / 永久三种模式。绿色免安装，数据随文件夹走。

**当前版本：1.0.9** · [下载绿色版](https://github.com/wangmiao-awa/Lottery/releases/latest) · [全部发行版](https://github.com/wangmiao-awa/Lottery/releases)

---

## 快速上手

1. 从 [Releases](https://github.com/wangmiao-awa/Lottery/releases/latest) 下载 `Lottery-<版本>-portable-win64.zip`，**先右键 → 属性 → 勾选「解除锁定」**，再解压（见下方「首次运行须知」）
2. 双击根目录的 `Lottery.exe`
3. 点「控制台」→ 输入动态口令 → 在「人员」面板导入名单
4. 回到主界面点「开始抽取」

数据保存在同级 `data/` 目录：名单、抽取记录、设置都在这里。**升级时保留该目录即可迁移全部数据。**

---

## 核心特性

| 特性 | 说明 |
|---|---|
| **真随机** | OS 熵源（CSPRNG）生成种子 + 拒绝采样消除模偏 |
| **可验证** | 事前公示种子承诺，事后揭示，任何人可离线复算 |
| **结果先行** | 先算出中奖者，动画只负责演出，绝不改变结果 |
| **三种模式** | 单次（无状态）/ 窗口（本窗口不重复）/ 永久（本轮不重复），三者进度互不影响 |
| **视窗环转盘** | 22 槽位，底部隐藏区换名，几百人也能看清 |
| **ProMax 动效** | 普通停转、补转、贴边、假停冲刺、绕整圈回位、原地换名、特殊指针，七种效果按随机顺序轮播 |
| **全屏喜报** | 红金报幕 + 彩纸，显示姓名、抽次与校验摘要 |
| **界面皮肤** | 星轨点名、观测终端（P.R.T.S.）、终末地（Endfield） |
| **统计面板** | 每人的累计抽中次数、占比与最近抽中时间，可排序、导出、单独清零 |
| **人员管理** | 结构化列表、搜索、权重、在场开关，支持 Excel / txt / CSV 批量导入 |
| **绿色免安装** | 解压即用，共享一份 Electron 运行时 |
| **OTA + 离线更新** | GitHub Releases，ECDSA 签名校验，失败自动回滚 |

### 观测终端皮肤

在「控制台 → 外观」选择「观测终端 · P.R.T.S.」。左侧导航可打开人员统计、控制台、全屏和重置，窄屏下导航移到底部。用状态栏按钮切换昼夜。外观面板还可调整界面材质、背景粒子强度和最新记录的声振粒子、流线或电弧动效。

导航轨、设施卡、双层城市剪影和记录动效改编自 [ash-qw/dsh-theme-prts](https://github.com/ash-qw/dsh-theme-prts/tree/94cb266e84deed9934bc09130ddd485bd383d0a3) 的 MIT 授权代码。未包含上游的游戏角色图、阵营徽记和光标素材。

### 终末地皮肤

在「控制台 → 外观 → 界面皮肤」选择「终末地 · Endfield」。支持谷地黄、武陵青、重燃赤、浸蓝、基石蓝，以及深色模式和圆角。等高线可自动运动、静止或关闭，帧率与速度可以独立调节。启动动画和揭晓时的雷霆大字均可点按或按 Esc 跳过。开启全屏喜报时优先显示喜报。

首次选用时默认深色谷地黄，取消「深色模式」即可切回奶油纸底。「雷霆大字」下方的落款使用罗醭坦制作的萨卡兹字体 EndfieldByButan。字体随程序离线分发，中奖姓名正文仍使用系统字体。[字体来源与许可](https://github.com/lhclbt/Endfield_Font)

视觉样式、动态等高线和动画移植自 [ymh0000123/dsh-theme-endfield](https://github.com/ymh0000123/dsh-theme-endfield/tree/c7868c2870f0677f743f0a1825ef5f5b5e2e55a5)，上游原创代码采用 [MIT 许可](src/renderer-orbit/endfield/LICENSE)。名称、字标和相关视觉的权利归原权利方。[上游素材归属](https://github.com/ymh0000123/dsh-theme-endfield#素材归属)

### 三种模式的区别

| 模式 | 参与池 | 抽中后 |
|---|---|---|
| 单次 | 全员（在场） | 不改任何标记，可连续抽中同一人 |
| 窗口 | 全员 − 本窗口已中 | 打 `windowDrawn` 标记 |
| 永久 | 全员 − 本轮已中 | 打 `drawnInEpoch` 标记，全员抽完后开新一轮 |

「重置」只清**当前模式**的进度，不影响其他两个模式；累计统计次数也不会被重置清掉（清零入口在统计面板里）。

---

## 公平性怎么自证

每次抽取都会落盘一条记录，含 `seedCommit`（抽前公示）、`seed` + `nonce`（抽后揭示）、参与池快照与权重。任何人拿到记录都能独立复算：

```bash
node --experimental-strip-types scripts/verify-draw.ts <记录.json>
```

输出 6 项检查（种子承诺、池哈希、顺序规范化、中奖者在池内、权重完整性、结果复算），任一失败退出码非 0。

应用内也可以直接点侧栏的「验证」按钮复算最近一次。

---

## 从旧版升级

**1.0.4 及更早版本请使用绿色整包升级**，这样才能换到新版启动器：

1. 关闭旧版
2. 解压新整包到新目录
3. 把旧目录的 `data/` 复制到新目录
4. 确认无误后可自行删除旧目录回收空间

已装 1.0.9 之后，后续更新可走应用内「检查更新」（OTA 约 120 KB）。

---

## 开发

### 环境要求

| 工具 | 版本 |
|---|---|
| Node.js | ≥ 22.6（推荐 24） |
| .NET SDK | 10.x（仅启动器需要） |
| Visual Studio | Community 2026（启动器开发） |

### 常用命令

```bash
npm test        # 单元测试
npm run verify  # 离线复算一条抽奖记录
npm run build   # 构建主进程 + 渲染层
npm run verify:endfield  # 构建后运行终末地触控和换肤验收，使用虚构名单
npm run verify:terminal  # 构建后运行观测终端动作与日夜模式验收
npm run dev     # Vite dev server + Electron 热加载
npm run typecheck
```

测试零依赖 —— 使用 Node 原生 TypeScript 类型剥离和内置测试运行器，无需 `npm install`。

### 发布

```bash
node scripts/pack-release.mjs            # 出 OTA 包 + 绿色整包
node scripts/sign-manifest.mjs release/ota/manifest.json
gh release create v<ver> release/ota/* release/full/*
```

---

## 项目结构

```
Lottery/
  src/
    domain/              # 纯 TS 领域层，零 UI 依赖，100% 可单测
      sha256.ts          # 同步 SHA-256
      rng.ts             # CSPRNG + 确定性 RNG + 口令
      weighted.ts        # 拒绝采样加权抽样
      policy.ts          # 三模式参与池与进度隔离
      draw.ts            # 抽取编排
      verify.ts          # 离线验证器
    app/                 # 编排层：路径 / 状态机 / 持久化 / 更新 / 人员
    audio/               # 音频引擎（合成 / 调度 / 交叉淡化）
    render/wheel/        # 转盘几何、队列、曲线、ProMax 时间轴
    main/                # Electron 主进程（薄，仅窗口 + IPC 白名单）
    preload/             # contextBridge 白名单
    renderer-orbit/      # 演出层：星轨 / 观测终端 / 终末地
    Launcher/            # C# .NET NativeAOT 启动器
  scripts/               # 构建、打包、签名、验证脚本
  tests/                 # 自动化测试
  data.sample/           # 空模板（真实数据不入库）
  DESIGN.md              # 完整设计文档
```

---

## 设计文档

完整设计见 [DESIGN.md](./DESIGN.md)，包含四层架构与分层规则、数据模型、随机与公平性方案、转盘渲染与队列初相算法、音频引擎、ProMax 动效时间轴、更新系统与分发策略。

> 注：DESIGN.md 记录的是设计定稿阶段的内容，部分实现细节已随迭代演进，最新行为以代码与发行说明为准。

---

## 里程碑

| 阶段 | 内容 | 状态 |
|---|---|---|
| **M0** | Electron 壳 + 状态机 + 持久化 | ✅ 已完成 |
| **M1** | RNG / 权重 / 三模式 / 审计 / 回放 | ✅ 已完成 |
| **M2** | 转盘渲染 + 队列初相 + §k 乱码 | ✅ 已完成 |
| **M3** | 音频引擎 | ✅ 已完成 |
| **M4** | 控制台（口令门 + 6 面板） | ✅ 已完成 |
| **M5** | ProMax + 喜报 + 皮肤切换 | ✅ 已完成 |
| **M6** | 启动器 + OTA + 回滚 + 验签 | ✅ 已完成 |
| **M7** | 投影实测 + 断电恢复 + 500 人压测 | ✅ 已完成 |

---

## 首次运行须知（免签名）

本项目**未购买代码签名证书**。从网络下载后首次运行可能遇到「Windows 已保护你的电脑」。

**正确做法**：下载 zip → 右键 → 属性 → 勾选「解除锁定」→ 确定 → **再**解压。

跳过这步会看到警告，点「更多信息 → 仍要运行」即可，非病毒。

---

## 已知限制

- 仅 Windows x64
- 未做代码签名，首次运行 SmartScreen 可能提示「未知发布者」

---

## 许可证

Lottery 自有代码和文档采用 **CC BY-NC 4.0（署名－非商业性使用 4.0 国际）**，© 2026 wangmiao-awa。此前发布版本的授权以各版本附带的许可为准。[许可全文](./LICENSE)

萨卡兹字体由罗醭坦另行按 CC BY-NC 4.0 授权。主题移植代码和第三方依赖沿用各自的许可。[第三方声明](./THIRD_PARTY_NOTICES.txt)
