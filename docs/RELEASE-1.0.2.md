# Lottery 1.0.2

**重要更新：修复 OTA 升级链路。**

## 本版修复（实测发现，影响所有用户）

### 1 共享运行时 —— OTA 包从 240 MB 降到 75 KB

旧版每次 OTA 要下发完整 Electron 运行时（240 MB），
且磁盘上每个版本各存一份（10 个版本 = 3 GB）。

现在运行时共享一份：
```
app/
  runtime/     ← Electron 运行时（共享，310 MB）
  1.0.2/       ← 只含应用代码（0.26 MB）
```

装配时用硬链接零拷贝，换版瞬间完成。

### 2 OTA 验签缺 .sig 导致拒绝安装

旧版下载更新包时只写了 `manifest.json`，漏了 `manifest.json.sig`，
启动器报「验签失败：缺少 manifest 或签名文件」并拒绝安装 ——
整个 OTA 链路在最后一步断掉。

### 3 Electron 找不到入口导致静默退出

旧版把应用代码放在可执行文件同级目录，Electron 不认这个位置
（它只认 `resources/app.asar` 或 `resources/app/`），
应用启动后立即退出且无任何错误输出。

现已改为放进 `resources/app/`，并删除旧 asar（否则会加载到上一版代码）。

---

## 下载哪个？

| 文件 | 大小 | 说明 |
|---|---|---|
| **Lottery-1.0.2-portable-win64.zip** | 141.8 MB | **普通用户下载这个**，解压即用 |
| Lottery-full.zip | 74 KB | OTA 载荷，更新器自动用，**不要手动下** |
| manifest.json / .sig | <1 KB | OTA 清单与签名 |

---

## 从旧版升级

**如果你已装 1.0.0 或 1.0.1：建议直接下载整包重新解压。**

原因：旧版启动器没有共享运行时逻辑，无法完成「只下应用代码」的增量升级。
下载整包后解压覆盖即可，`data/` 目录（名单/记录/设置）不受影响。

**装好 1.0.2 之后**，后续更新就能走 OTA 了（每次约 75 KB）。

---

## 使用

1. 解压到任意目录（**不要放 Program Files**，那里需要管理员权限）
2. 双击 `Lottery.exe`
3. 首次运行会自动准备共享运行时（约 5 秒）

数据目录 `data/` 与 `updates/` 在 exe 同级，绿色免安装。

---

## 验证真实性

每次抽取都落盘一条记录（seedCommit / seed / chosenId），可离线复核：

```bash
node scripts/verify-draw.ts data/history/xxxx.json
```

---

## 已知限制

- 仅 Windows x64
- 未做代码签名，首次运行 SmartScreen 可能提示「未知发布者」→ 点「更多信息」→「仍要运行」
- M5 的 ProMax 动效、喜报画面、皮肤切换 UI 尚未实现
- M7 的投影实测与压测未做

## 许可证

MIT
