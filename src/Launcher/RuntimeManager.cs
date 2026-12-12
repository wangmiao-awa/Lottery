using System.Security.Cryptography;

namespace Lottery.Launcher;

/// <summary>运行时只放在 app/runtime，版本目录保留可校验的应用代码。</summary>
internal sealed class RuntimeManager(LauncherPaths paths)
{
    private static readonly HashSet<string> PayloadEntries = new(StringComparer.OrdinalIgnoreCase)
    {
        "main", "orbit", "preload", "renderer", "integrity.json", "package.json",
    };

    private string RuntimeDir => Path.Combine(paths.AppDir, "runtime");

    public string? PrepareVersion(string version)
    {
        if (!Version.TryParse(version, out _)) return null;
        var versionDir = Path.Combine(paths.AppDir, version);
        if (!Directory.Exists(versionDir))
        {
            UpdateEngine.Log($"版本目录不存在: {versionDir}");
            return null;
        }

        try
        {
            EnsureRuntime();
            var resources = Path.Combine(RuntimeDir, "resources");
            var app = Path.Combine(resources, "app");
            var next = Path.Combine(resources, "app.next");
            if (Directory.Exists(next)) Directory.Delete(next, recursive: true);
            Directory.CreateDirectory(next);

            foreach (var entry in Directory.GetFileSystemEntries(versionDir))
            {
                var name = Path.GetFileName(entry);
                if (!PayloadEntries.Contains(name) || name == "integrity.json") continue;
                var target = Path.Combine(next, name);
                if (Directory.Exists(entry)) CopyDirectory(entry, target);
                else File.Copy(entry, target);
            }

            if (!File.Exists(Path.Combine(next, "package.json")) || !File.Exists(Path.Combine(next, "main", "main.cjs")))
                throw new IOException("版本缺少 Electron 应用入口");

            if (Directory.Exists(app)) Directory.Delete(app, recursive: true);
            Directory.Move(next, app);
            // Electron 优先加载 app.asar。旧整包里有一份旧版应用代码。
            File.Delete(Path.Combine(resources, "app.asar"));
            CleanLegacyStaging();
            return RuntimeDir;
        }
        catch (Exception ex)
        {
            UpdateEngine.Log($"装配 {version} 失败: {ex.Message}");
            return null;
        }
    }

    private void EnsureRuntime()
    {
        var runtimeExe = Path.Combine(RuntimeDir, "Lottery.exe");
        // 旧绿色整包把运行时放在 app/<版本>。移动原文件可原地完成升级；
        // 曾经运行过的目录可能已有副本，逐个校验相同后才移除旧文件。
        foreach (var source in Directory.GetDirectories(paths.AppDir))
        {
            var sourceExe = Path.Combine(source, "Lottery.exe");
            if (!Version.TryParse(Path.GetFileName(source), out _) || !File.Exists(sourceExe)) continue;
            var existingRuntime = File.Exists(runtimeExe);
            if (existingRuntime && !SameFileContents(sourceExe, runtimeExe))
            {
                UpdateEngine.Log($"保留不同版本的运行时: {source}");
                continue;
            }
            UpdateEngine.Log($"合并 {Path.GetFileName(source)} 的运行时到 app/runtime/");
            Directory.CreateDirectory(RuntimeDir);
            // 处理完其余文件才移动 EXE。中断时下次仍能识别到旧运行时目录。
            foreach (var entry in Directory.GetFileSystemEntries(source))
            {
                var name = Path.GetFileName(entry);
                if (PayloadEntries.Contains(name) || name.Equals("Lottery.exe", StringComparison.OrdinalIgnoreCase)) continue;
                MergeRuntimeEntry(entry, Path.Combine(RuntimeDir, name));
            }
            if (existingRuntime) File.Delete(sourceExe);
            else File.Move(sourceExe, runtimeExe);
        }
        if (!File.Exists(runtimeExe) || !Directory.Exists(Path.Combine(RuntimeDir, "resources")))
            throw new IOException("找不到共享 Electron 运行时");
    }

    private static void MergeRuntimeEntry(string source, string target)
    {
        if (File.GetAttributes(source).HasFlag(FileAttributes.ReparsePoint))
            throw new IOException($"运行时路径是链接: {source}");

        if (Directory.Exists(source))
        {
            if (!Directory.Exists(target))
            {
                Directory.Move(source, target);
                return;
            }
            foreach (var entry in Directory.GetFileSystemEntries(source))
                MergeRuntimeEntry(entry, Path.Combine(target, Path.GetFileName(entry)));
            if (!Directory.EnumerateFileSystemEntries(source).Any()) Directory.Delete(source);
            return;
        }
        if (!File.Exists(target))
        {
            File.Move(source, target);
            return;
        }

        if (SameFileContents(source, target)) File.Delete(source);
    }

    private static bool SameFileContents(string source, string target) =>
        new FileInfo(source).Length == new FileInfo(target).Length && HashFile(source).AsSpan().SequenceEqual(HashFile(target));

    private static byte[] HashFile(string path)
    {
        using var stream = File.OpenRead(path);
        return SHA256.HashData(stream);
    }

    private void CleanLegacyStaging()
    {
        var staging = Path.Combine(paths.AppDir, ".staging");
        if (!Directory.Exists(staging)) return;
        try
        {
            if (!File.GetAttributes(staging).HasFlag(FileAttributes.ReparsePoint))
                Directory.Delete(staging, recursive: true);
        }
        catch (IOException ex) { UpdateEngine.Log($"旧启动缓存清理失败: {ex.Message}"); }
        catch (UnauthorizedAccessException ex) { UpdateEngine.Log($"旧启动缓存清理失败: {ex.Message}"); }
    }

    private static void CopyDirectory(string source, string target)
    {
        Directory.CreateDirectory(target);
        foreach (var file in Directory.GetFiles(source)) File.Copy(file, Path.Combine(target, Path.GetFileName(file)));
        foreach (var directory in Directory.GetDirectories(source)) CopyDirectory(directory, Path.Combine(target, Path.GetFileName(directory)));
    }
}
