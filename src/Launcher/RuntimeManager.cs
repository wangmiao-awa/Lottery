using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Lottery.Launcher;

/// <summary>
/// 运行时共享与装配（DESIGN.md §14.13）。
///
/// ══ 为什么需要共享运行时 ══
///
///   OTA 包只含应用代码（约 0.26 MB），不含 Electron 运行时（310 MB）。
///   如果每个版本目录都要完整运行时：
///     · 每次 OTA 要下 310 MB（失去 OTA 的意义）
///     · 磁盘上每个版本占 310 MB（10 个版本 = 3 GB）
///
///   实测踩到的缺陷：启动器切换到 1.0.1 后报
///   「找不到可执行文件: app/1.0.1」，因为该目录只有应用代码。
///
/// ══ 方案：运行时共享 ══
///
///   app/
///     runtime/          ← Electron 运行时（共享，一份）
///       Lottery.exe
///       resources/
///       locales/ ...
///     1.0.0/            ← 只含应用代码
///       main/ orbit/ preload/ renderer/ integrity.json package.json
///     1.0.1/
///       ...
///
///   启动流程：
///     ① 准备 runtime/（首次运行从整包复制，或从已有版本迁移）
///     ② 把 app/&lt;ver&gt;/ 的内容装配进 runtime/ 的临时副本
///     ③ 启动该副本
///
///   为了不破坏完整性校验，装配用「符号链接/硬链接」而非复制：
///     在 runtime 目录下建 staging/，把应用代码链接进去。
/// </summary>
internal sealed class RuntimeManager
{
    private readonly LauncherPaths _paths;

    public RuntimeManager(LauncherPaths paths) => _paths = paths;

    public string RuntimeDir => Path.Combine(_paths.AppDir, "runtime");

    /// <summary>运行时是否已就绪（有 Lottery.exe）。</summary>
    public bool IsReady => File.Exists(Path.Combine(RuntimeDir, "Lottery.exe"));

    /// <summary>
    /// 准备共享运行时。
    ///
    /// 优先从「已存在的完整版本目录」迁移（老用户从整包安装的情况），
    /// 否则从整包的 app/&lt;ver&gt;/ 里找带运行时的那个版本。
    /// </summary>
    public bool EnsureRuntime()
    {
        if (IsReady) return true;

        // 找一个含 Lottery.exe 的版本目录作为运行时来源
        var source = FindVersionWithRuntime();
        if (source is null)
        {
            UpdateEngine.Log("找不到含运行时的版本目录，无法准备共享运行时");
            return false;
        }

        try
        {
            UpdateEngine.Log($"从 {Path.GetFileName(source)} 迁移运行时到 app/runtime/");
            Directory.CreateDirectory(RuntimeDir);

            // 只复制运行时文件（排除应用代码目录）
            var appCodeDirs = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            {
                "main", "orbit", "preload", "renderer",
            };

            foreach (var entry in Directory.GetFileSystemEntries(source))
            {
                var name = Path.GetFileName(entry);
                if (appCodeDirs.Contains(name)) continue;   // 应用代码不复制
                if (name == "integrity.json") continue;     // 版本清单不复制
                if (name == "package.json") continue;       // 应用清单不复制

                var target = Path.Combine(RuntimeDir, name);
                if (Directory.Exists(entry))
                {
                    CopyDirectory(entry, target);
                }
                else
                {
                    File.Copy(entry, target, overwrite: true);
                }
            }

            UpdateEngine.Log("共享运行时就绪");
            return true;
        }
        catch (Exception ex)
        {
            UpdateEngine.Log($"迁移运行时失败: {ex.Message}");
            return false;
        }
    }

    private string? FindVersionWithRuntime()
    {
        if (!Directory.Exists(_paths.AppDir)) return null;

        foreach (var dir in Directory.GetDirectories(_paths.AppDir))
        {
            var name = Path.GetFileName(dir);
            if (name == "runtime" || name.EndsWith(".tmp", StringComparison.Ordinal)) continue;
            if (File.Exists(Path.Combine(dir, "Lottery.exe"))) return dir;
        }
        return null;
    }

    /// <summary>
    /// 装配某版本：把 app/&lt;ver&gt;/ 的应用代码放进 runtime 的 staging 副本。
    ///
    /// 返回可执行的完整目录路径。
    /// </summary>
    public string? PrepareVersion(string version)
    {
        var versionDir = Path.Combine(_paths.AppDir, version);
        if (!Directory.Exists(versionDir))
        {
            UpdateEngine.Log($"版本目录不存在: {versionDir}");
            return null;
        }
        if (!EnsureRuntime()) return null;

        var staging = Path.Combine(_paths.AppDir, ".staging", version);
        try
        {
            // 清理旧 staging
            if (Directory.Exists(staging)) Directory.Delete(staging, recursive: true);
            Directory.CreateDirectory(staging);

            /*
             * 装配策略：链接运行时 + 复制应用代码。
             *
             * 用硬链接（File.CreateHardLink）而非复制：
             *   · 310 MB 运行时零拷贝，装配瞬间完成
             *   · 同一分区内硬链接不占额外空间
             *   · 若跨分区/失败则回退到复制
             */
            LinkOrCopyDirectory(RuntimeDir, staging, skipAppCode: true);

            /*
             * ★ 应用代码必须放进 resources/app/（实测踩到关键 bug）：
             *
             *   Electron 只认这两个位置：
             *     resources/app.asar     （打包形态）
             *     resources/app/         （解包形态，内含 package.json）
             *   它**不会**去读可执行文件旁边的 package.json ——
             *   所以把 main/ 放在 staging 根目录时，Electron 找不到入口，
             *   静默退出（exit 0，无任何输出，极难排查）。
             *
             *   因此：删掉旧 asar，把版本代码放进 resources/app/。
             */
            var staleAsar = Path.Combine(staging, "resources", "app.asar");
            if (File.Exists(staleAsar))
            {
                File.Delete(staleAsar);
                UpdateEngine.Log("已移除 runtime 的旧 app.asar（避免覆盖版本代码）");
            }

            var resourcesApp = Path.Combine(staging, "resources", "app");
            if (Directory.Exists(resourcesApp)) Directory.Delete(resourcesApp, recursive: true);
            Directory.CreateDirectory(resourcesApp);

            // 应用代码复制进 resources/app/（每个版本不同）
            foreach (var sub in new[] { "main", "orbit", "preload", "renderer" })
            {
                var src = Path.Combine(versionDir, sub);
                if (!Directory.Exists(src)) continue;
                CopyDirectory(src, Path.Combine(resourcesApp, sub));
            }

            // 版本自己的 package.json（Electron 靠 main 字段定位入口）
            var pkg = Path.Combine(versionDir, "package.json");
            if (File.Exists(pkg))
            {
                File.Copy(pkg, Path.Combine(resourcesApp, "package.json"), overwrite: true);
            }

            var exe = Path.Combine(staging, "Lottery.exe");
            return File.Exists(exe) ? staging : null;
        }
        catch (Exception ex)
        {
            UpdateEngine.Log($"装配 {version} 失败: {ex.Message}");
            return null;
        }
    }

    /// <summary>清理 staging 目录（应用退出后调用）。</summary>
    public void CleanStaging()
    {
        var stagingRoot = Path.Combine(_paths.AppDir, ".staging");
        try
        {
            if (Directory.Exists(stagingRoot)) Directory.Delete(stagingRoot, recursive: true);
        }
        catch
        {
            // 文件被占用时忽略（下次启动再清）
        }
    }

    private static void CopyDirectory(string source, string target)
    {
        Directory.CreateDirectory(target);
        foreach (var dir in Directory.GetDirectories(source, "*", SearchOption.AllDirectories))
        {
            Directory.CreateDirectory(dir.Replace(source, target));
        }
        foreach (var file in Directory.GetFiles(source, "*", SearchOption.AllDirectories))
        {
            var dest = file.Replace(source, target);
            Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
            File.Copy(file, dest, overwrite: true);
        }
    }

    /// <summary>链接目录（硬链接文件），失败时回退到复制。</summary>
    private static void LinkOrCopyDirectory(string source, string target, bool skipAppCode)
    {
        var skip = skipAppCode
            ? new HashSet<string>(StringComparer.OrdinalIgnoreCase) { "main", "orbit", "preload", "renderer", ".staging" }
            : new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        Directory.CreateDirectory(target);

        foreach (var entry in Directory.GetFileSystemEntries(source))
        {
            var name = Path.GetFileName(entry);
            if (skip.Contains(name)) continue;

            var dest = Path.Combine(target, name);
            if (Directory.Exists(entry))
            {
                LinkOrCopyDirectory(entry, dest, skipAppCode: false);
            }
            else
            {
                if (!TryHardLink(entry, dest))
                {
                    File.Copy(entry, dest, overwrite: true);
                }
            }
        }
    }

    private static bool TryHardLink(string source, string target)
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(target)!);
            if (File.Exists(target)) File.Delete(target);
            // .NET 没有内置硬链接 API，用 P/Invoke 或 cmd mklink
            var psi = new ProcessStartInfo
            {
                FileName = "cmd.exe",
                Arguments = $"/c mklink /H \"{target}\" \"{source}\"",
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
            };
            using var proc = Process.Start(psi);
            proc?.WaitForExit(3000);
            return File.Exists(target);
        }
        catch
        {
            return false;
        }
    }
}
