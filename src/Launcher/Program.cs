// Lottery 启动器 —— M6 实现（DESIGN.md §14）。
//
// 职责（唯一会「砖机」的环节都集中在这里，几百行几乎不改）：
//   ① 解析 ROOT（绿色版 / 安装版）
//   ② 应用离线包（updates/inbox/*.zip）
//   ③ 应用 ready.json（版本切换）
//   ④ 校验 app/<active>/integrity.json
//   ⑤ 启动 Electron 应用 + 健康检查 10s
//   ⑥ 连续 2 次启动失败 → 自动回滚 previous
//
// 在线 OTA 由 Electron 应用负责下载到 updates/staged/，
// 写 ready.json 后由本启动器完成换版 —— 分工见 DESIGN.md §14.2。

using System.Text.Json;

namespace Lottery.Launcher;

internal static class Program
{
    /// <summary>连续启动失败多少次后自动回滚（DESIGN.md §14.5）</summary>
    private const int MaxBootAttempts = 2;

    private const int HealthCheckSeconds = 10;

    public static int Main(string[] args)
    {
        Console.OutputEncoding = System.Text.Encoding.UTF8;

        // 命令行工具模式（打包/维护用）
        if (args.Length > 0)
        {
            return RunCommand(args);
        }

        var paths = LauncherPaths.Resolve();
        Console.WriteLine($"[root] {paths.Mode} @ {paths.Root}  (依据: {paths.Reason})");
        paths.EnsureDirectories();
        // 运行时的 resources/app 由启动器装配，同一个安装目录只允许一个启动器操作。
        using var launchLock = TryLockLauncher(paths);
        if (launchLock is null) return 0;

        var engine = new UpdateEngine(paths);

        // ── ① 应用离线包 ──
        engine.ApplyInboxPackages();

        // ── ② 读 state.json（首次运行时初始化）──
        var state = LauncherState.Load(paths.StateFile);
        if (state is null)
        {
            state = InitializeFirstRun(paths);
            if (state is null)
            {
                Console.Error.WriteLine("[launcher] 没有可用版本，无法启动");
                WaitForExit();
                return 2;
            }
        }

        // ── ③ 应用 ready.json（版本切换）──
        engine.ApplyReady(state);

        // ── ④ 校验完整性 + 启动 + 健康检查 ──
        for (var attempt = 0; attempt < MaxBootAttempts; attempt++)
        {
            var appDir = Path.Combine(paths.AppDir, state.Active);

            // 完整性校验
            var manifest = IntegrityManifest.Load(appDir);
            if (manifest is not null)
            {
                var (ok, detail) = manifest.Verify(appDir);
                if (!ok)
                {
                    Console.Error.WriteLine($"[launcher] 完整性校验失败（{detail}），尝试回滚");
                    if (!engine.Rollback(state)) break;
                    continue;
                }
                Console.WriteLine($"[launcher] 完整性: {detail}");
            }
            else
            {
                Console.WriteLine("[launcher] 无 integrity.json，跳过校验（开发模式）");
            }

            // 旧版多次误判可能留下超过上限的计数。
            state.BootAttempts = Math.Clamp(state.BootAttempts, 0, MaxBootAttempts - 1) + 1;
            state.Save(paths.StateFile);
            Console.WriteLine($"[launcher] 启动尝试 {state.BootAttempts}/{MaxBootAttempts}  版本 {state.Active}");

            var (exitCode, healthy) = engine.LaunchApp(state, HealthCheckSeconds);

            if (healthy)
            {
                Console.WriteLine($"[launcher] 应用已退出，退出码 {exitCode}");
                return exitCode;
            }

            Console.Error.WriteLine($"[launcher] 启动失败（退出码 {exitCode}）");
            if (state.BootAttempts >= MaxBootAttempts)
            {
                Console.Error.WriteLine("[launcher] 连续失败达到上限，触发回滚");
                if (!engine.Rollback(state))
                {
                    Console.Error.WriteLine("[launcher] 无 previous 可回滚");
                    break;
                }
            }
        }

        Console.Error.WriteLine("[launcher] 启动失败");
        WaitForExit();
        return 1;
    }

    private static FileStream? TryLockLauncher(LauncherPaths paths)
    {
        try
        {
            return new FileStream(Path.Combine(paths.AppDir, ".launcher.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
        }
        catch (IOException ex) when ((ex.HResult & 0xffff) == 32)
        {
            Console.WriteLine("[launcher] 此目录已有 Lottery 实例");
            return null;
        }
    }

    /// <summary>
    /// 首次运行：app/ 下已有版本则取最新，否则创建示例版本。
    /// </summary>
    private static LauncherState? InitializeFirstRun(LauncherPaths paths)
    {
        if (!Directory.Exists(paths.AppDir)) return null;

        var versions = Directory.GetDirectories(paths.AppDir)
            .Select(Path.GetFileName)
            .Where(v => Version.TryParse(v, out _) && File.Exists(Path.Combine(paths.AppDir, v!, "package.json")))
            .Select(v => v!)
            .OrderByDescending(Version.Parse)
            .ToList();

        if (versions.Count == 0) return null;

        var state = new LauncherState
        {
            Active = versions[0],
            Previous = versions.Count > 1 ? versions[1] : null,
            BootAttempts = 0,
            LauncherVersion = "1.0.0",
        };
        state.Save(paths.StateFile);
        Console.WriteLine($"[launcher] 首次运行，使用版本 {state.Active}");
        return state;
    }

    /// <summary>命令行工具：status / list / rollback / apply-ready / pack</summary>
    private static int RunCommand(string[] args)
    {
        var paths = LauncherPaths.Resolve();
        paths.EnsureDirectories();
        var engine = new UpdateEngine(paths);

        switch (args[0].ToLowerInvariant())
        {
            case "status":
            {
                var state = LauncherState.Load(paths.StateFile);
                if (state is null) { Console.WriteLine("无 state.json"); return 1; }
                Console.WriteLine($"ROOT     : {paths.Root} ({paths.Mode})");
                Console.WriteLine($"active   : {state.Active}");
                Console.WriteLine($"previous : {state.Previous ?? "(无)"}");
                Console.WriteLine($"attempts : {state.BootAttempts}");
                var appDir = Path.Combine(paths.AppDir, state.Active);
                var m = IntegrityManifest.Load(appDir);
                if (m is null) Console.WriteLine("integrity: 无");
                else
                {
                    var (ok, detail) = m.Verify(appDir);
                    Console.WriteLine($"integrity: {(ok ? "OK" : "FAIL")} — {detail}");
                }
                return 0;
            }

            case "list":
            {
                if (!Directory.Exists(paths.AppDir)) { Console.WriteLine("app/ 不存在"); return 1; }
                foreach (var d in Directory.GetDirectories(paths.AppDir).OrderBy(x => x))
                {
                    Console.WriteLine(Path.GetFileName(d));
                }
                return 0;
            }

            case "rollback":
            {
                var state = LauncherState.Load(paths.StateFile);
                if (state is null) { Console.WriteLine("无 state.json"); return 1; }
                return engine.Rollback(state) ? 0 : 1;
            }

            case "apply-ready":
            {
                var state = LauncherState.Load(paths.StateFile);
                if (state is null) { Console.WriteLine("无 state.json"); return 1; }
                return engine.ApplyReady(state) ? 0 : 1;
            }

            case "apply-inbox":
            {
                engine.ApplyInboxPackages();
                return 0;
            }

            case "verify-manifest":
            {
                // 验证 manifest.json + manifest.json.sig（运维/CI 用）
                var mPath = args.Length > 1 ? args[1] : Path.Combine(paths.InboxDir, "manifest.json");
                var sPath = mPath + ".sig";
                var ok = UpdateEngine.VerifyManifestSignature(mPath, sPath);
                Console.WriteLine(ok ? "验签通过" : "验签失败");
                return ok ? 0 : 1;
            }

            default:
                Console.WriteLine("用法: LotteryLauncher [status|list|rollback|apply-ready|apply-inbox|verify-manifest <path>]");
                return 2;
        }
    }

    private static void WaitForExit()
    {
        if (Console.IsInputRedirected) return;
        Console.WriteLine("按回车退出…");
        try { Console.ReadLine(); } catch { }
    }
}
