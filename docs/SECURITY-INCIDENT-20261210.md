# 安全事件备忘：2026-12-10 star-orbit 分支短暂泄露事件

> 本文件是泄露事件的处置记录与工单素材。**本文件本身不含任何涉事姓名。**

## 时间线（UTC+8）

1. **22:47** `e493b11` 推送 star-orbit 分支——验收脚本 `scripts/verify-orbit.mjs` 内硬编码了 48 个真实学生姓名（复制参考方案时未脱敏）。
2. **22:52–22:58** M4 开发继续。
3. **23:10 左右** `4777640` 推送——第二个验收脚本 `scripts/verify-m4.mjs` 同样硬编码姓名，且提交信息含 3 处姓名。
4. **23:20 左右** 用户指出「真实人名别推上去」。
5. **23:25–23:50** 止损：
   - 工作区脚本替换为虚构名单（演示甲/乙…样本 A…）
   - `git reset --soft` 回干净基线 `16c4bda`，重写提交
   - 第一次重写失败（`git reset HEAD --` 取消暂存后忘记重新 add，
     commit 1 引用了旧 blob——**soft reset 后必须重新 add 或检查 staged 内容**）
   - 第二次重写成功：单提交 `d4a9c1c`，全历史 11 提交内容+消息逐字节扫描零姓名
   - `push --force-with-lease` 强制更新分支引用
6. **23:55** 验证：
   - 分支 raw 文件内容 ✅ 干净
   - 本地全历史审计 ✅ 干净
   - **残留**：`e493b11` / `4777640` 两个 dangling commit 的
     `https://github.com/wangmiao-awa/Lottery/commit/<hash>.patch`
     仍返回完整 diff（含全部姓名）——GitHub force push 不立即 GC。

## 泄露面评估

- **泄露内容**：48 个真实学生姓名 + 学号映射（`{id, name}` 数组形式）
- **泄露位置**：两个 dangling commit 的 `.patch` 端点（需知道/枚举短 hash）
- **未泄露**：`data/`（本地名单文件被 .gitignore 挡住，从未推送）
- **可达性**：commit 页面需精确 hash；无 PR/issue 引用这些 hash；
  无 fork（仓库为新仓库）；commit 列表页不显示 dangling commit
- **风险等级**：中——可枚举性低（7 位短 hash），但内容敏感（未成年人姓名）

## 待办（需要仓库所有者操作）

1. **联系 GitHub Support 请求清除不可达对象**（唯一可靠手段）：
   - https://support.github.com/request
   - 主题：`Request purge of unreachable commits containing personal data`
   - 仓库：`wangmiao-awa/Lottery`
   - 提交：`e493b11`, `4777640`
   - 理由模板：contains full names of students (personal data of minors),
     pushed accidentally and already rewritten via force push on branch
     star-orbit; please run gc / purge unreachable objects so the
     commit URLs and .patch endpoints stop serving content.
   - 如果仓库愿意配合速度更快：**临时设为 private**（GitHub 会立即
     断开 dangling 对象的公开访问），清除后再改回 public。

2. **若姓名涉及未成年人且传播风险需评估**：可考虑按 GitHub 的
   Private Information Removal 政策提交正式移除请求（比普通工单更快）。

## 教训（已固化到流程）

1. **任何演示数据先虚构再写码**——验收脚本不是 .gitignore 保护的对象，
   它是仓库源码的一部分。
2. **soft reset 重写提交后，必须 `git diff --cached` 全文扫描再 commit**——
   `git reset HEAD -- <file>` 取消暂存后忘记重新 add，
   会把旧 blob 原样提交（本次第一次重写失败的原因）。
3. **force push 不等于清除**——必须用 `.patch` 端点实测 dangling
   commit 是否仍可拉取。
4. **审计要扫消息也要扫内容**——本次提交信息里也有 3 处姓名。
5. 扫描脚本对 11 提交 × 48 名 × 全文件的全量 `git show` 在
   PowerShell 5.1 下极慢（>3min）——改用先 grep 单提交文件清单、
   只对可疑文件做内容匹配。
