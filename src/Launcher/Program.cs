// Lottery 启动器 —— M6 里程碑实现（DESIGN.md §14）。
//
// 职责（唯一会「砖机」的环节都集中在这里，几百行几乎不改）：
//   ① 读 state.json 选版本
//   ② 校验 app/<ver>/integrity.json
//   ③ 原子换版 + 启动 Electron 应用
//   ④ 健康检查 10s，连续 2 次失败自动回滚 previous
//
// 当前为骨架：只实现 ROOT 解析与 Electron 启动，
// 完整换版/回滚逻辑在 M6 按 DESIGN.md §14.5 流程图填充。

namespace Lottery.Launcher;

internal static class Program
{
    public static int Main(string[] args)
    {
        // ROOT 解析（DESIGN.md §14.3）：
        //   ① LOTTERY_ROOT 环境变量
        //   ② <exeDir>/portable.flag 存在 → 绿色版
        //   ③ exe 目录可写 → 兜底绿色版
        //   ④ 安装版 %LOCALAPPDATA%\Lottery
        // ⚠️ 必须用 AppContext.BaseDirectory，不能用 CurrentDirectory
        var exeDir = AppContext.BaseDirectory;
        var root = ResolveRoot(exeDir);
        Console.WriteLine($"[root] {root.mode} @ {root.root}  (依据: {root.reason})");

        // TODO(M6): 读 state.json → 校验完整性 → 启动 app/<active>/Lottery.exe
        //           → 健康检查 10s → 失败 2 次回滚 previous
        Console.WriteLine("[launcher] 骨架版本：换版/回滚逻辑将在 M6 实现");

        return 0;
    }

    private static (string root, string mode, string reason) ResolveRoot(string exeDir)
    {
        var env = Environment.GetEnvironmentVariable("LOTTERY_ROOT");
        if (!string.IsNullOrEmpty(env))
        {
            return (env, "installed", $"环境变量 LOTTERY_ROOT");
        }

        var flagPath = Path.Combine(exeDir, "portable.flag");
        if (File.Exists(flagPath))
        {
            return (exeDir, "portable", "portable.flag 存在");
        }

        try
        {
            // 探测可写性：尝试在 exe 目录创建临时文件
            var probe = Path.Combine(exeDir, $".write-probe-{Guid.NewGuid():N}");
            File.WriteAllText(probe, "");
            File.Delete(probe);
            return (exeDir, "portable", "exe 目录可写");
        }
        catch (UnauthorizedAccessException)
        {
            var localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            return (Path.Combine(localAppData, "Lottery"), "installed", "exe 目录不可写");
        }
        catch (IOException)
        {
            var localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            return (Path.Combine(localAppData, "Lottery"), "installed", "exe 目录不可写");
        }
    }
}
