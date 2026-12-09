# data.sample

这里放**空模板**，用于首次运行时复制到 `data/`。

## 为什么真实数据不在仓库里

`data/` 目录存放人员名单、抽取历史、设置，**包含真实姓名**。

- 本仓库是**公开**的
- GitHub 的 push protection 只识别密钥格式，**不识别姓名**
- 一旦提交，即使 force push 也可能已被缓存或 fork

因此 `data/` 在 `.gitignore` 中，永远不入库。

## 模板文件

| 文件 | 内容 |
|---|---|
| `roster.sample.json` | 人员名单空模板（含 3 个示例条目） |
| `settings.sample.json` | 默认设置 |

首次启动时，程序会把 `*.sample.json` 复制成 `data/*.json`。
