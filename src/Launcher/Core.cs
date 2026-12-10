using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Lottery.Launcher;

/// <summary>
/// 启动器配置与路径表（DESIGN.md §14.3）。
///
/// ROOT 判定顺序（短路）：
///   ① LOTTERY_ROOT 环境变量
///   ② &lt;exeDir&gt;/portable.flag 存在 → 绿色版
///   ③ &lt;exeDir&gt; 可写 → 兜底绿色版
///   ④ 安装版 %LOCALAPPDATA%\Lottery
/// </summary>
internal sealed class LauncherPaths
{
    public string Root { get; init; } = "";
    public string Mode { get; init; } = "";
    public string Reason { get; init; } = "";

    public string AppDir => Path.Combine(Root, "app");
    public string DataDir => Path.Combine(Root, "data");
    public string UpdatesDir => Path.Combine(Root, "updates");
    public string InboxDir => Path.Combine(Root, "updates", "inbox");
    public string StagedDir => Path.Combine(Root, "updates", "staged");
    public string StateFile => Path.Combine(Root, "state.json");
    public string ReadyFile => Path.Combine(Root, "updates", "ready.json");

    /// <summary>
    /// 解析 ROOT。
    /// ⚠️ 必须用 AppContext.BaseDirectory，不能用 CurrentDirectory
    ///    （从快捷方式/以管理员运行/别的目录启动时 cwd 都不同）。
    /// </summary>
    public static LauncherPaths Resolve()
    {
        var exeDir = AppContext.BaseDirectory.TrimEnd(
            Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);

        var envRoot = Environment.GetEnvironmentVariable("LOTTERY_ROOT");
        if (!string.IsNullOrWhiteSpace(envRoot))
        {
            return new LauncherPaths
            {
                Root = Path.GetFullPath(envRoot),
                Mode = File.Exists(Path.Combine(Path.GetFullPath(envRoot), "portable.flag"))
                    ? "portable" : "installed",
                Reason = "环境变量 LOTTERY_ROOT",
            };
        }

        var flag = Path.Combine(exeDir, "portable.flag");
        if (File.Exists(flag))
        {
            return new LauncherPaths { Root = exeDir, Mode = "portable", Reason = "portable.flag 存在" };
        }

        if (IsWritable(exeDir))
        {
            return new LauncherPaths { Root = exeDir, Mode = "portable", Reason = "exe 目录可写" };
        }

        var localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        return new LauncherPaths
        {
            Root = Path.Combine(localAppData, "Lottery"),
            Mode = "installed",
            Reason = "exe 目录不可写",
        };
    }

    private static bool IsWritable(string dir)
    {
        try
        {
            var probe = Path.Combine(dir, $".write-probe-{Guid.NewGuid():N}");
            File.WriteAllText(probe, "");
            File.Delete(probe);
            return true;
        }
        catch
        {
            return false;
        }
    }

    public void EnsureDirectories()
    {
        foreach (var d in new[] { Root, AppDir, DataDir, UpdatesDir, InboxDir, StagedDir })
        {
            Directory.CreateDirectory(d);
        }
    }
}

/// <summary>
/// state.json（启动器与主程序共享，DESIGN.md §14.4）。
/// </summary>
internal sealed class LauncherState
{
    [JsonPropertyName("active")]
    public string Active { get; set; } = "";

    [JsonPropertyName("previous")]
    public string? Previous { get; set; }

    [JsonPropertyName("bootAttempts")]
    public int BootAttempts { get; set; }

    [JsonPropertyName("launcherVersion")]
    public string LauncherVersion { get; set; } = "1.0.0";

    [JsonPropertyName("dataRoot")]
    public string? DataRoot { get; set; }

    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        WriteIndented = true,
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    /// <summary>读 state.json（失败时尝试 .bak，再失败返回 null）。</summary>
    public static LauncherState? Load(string path)
    {
        foreach (var candidate in new[] { path, path + ".bak" })
        {
            try
            {
                if (!File.Exists(candidate)) continue;
                var json = File.ReadAllText(candidate, Encoding.UTF8);
                // ★ AOT：必须用源生成上下文（反射式序列化在 AOT 下被禁用）
                var st = JsonSerializer.Deserialize(json, LauncherJsonContext.Default.LauncherState);
                if (st is not null && !string.IsNullOrEmpty(st.Active)) return st;
            }
            catch
            {
                // 继续尝试 .bak
            }
        }
        return null;
    }

    /// <summary>
    /// 原子写：临时文件 → fsync → File.Replace（带 .bak）。
    /// 断电不会留下半个 state.json。
    /// </summary>
    public void Save(string path)
    {
        var dir = Path.GetDirectoryName(path)!;
        Directory.CreateDirectory(dir);
        var tmp = Path.Combine(dir, $".{Guid.NewGuid():N}.tmp");
        // ★ AOT：用源生成上下文
        var json = JsonSerializer.Serialize(this, LauncherJsonContext.Default.LauncherState);

        using (var fs = new FileStream(tmp, FileMode.Create, FileAccess.Write, FileShare.None))
        using (var sw = new StreamWriter(fs, new UTF8Encoding(false)))
        {
            sw.Write(json);
            sw.Flush();
            fs.Flush(flushToDisk: true);
        }

        if (File.Exists(path))
        {
            File.Replace(tmp, path, path + ".bak", ignoreMetadataErrors: true);
        }
        else
        {
            File.Move(tmp, path);
        }
    }
}

/// <summary>
/// app/&lt;ver&gt;/integrity.json —— 文件清单 + SHA256。
/// </summary>
internal sealed class IntegrityManifest
{
    [JsonPropertyName("version")]
    public string Version { get; set; } = "";

    [JsonPropertyName("files")]
    public Dictionary<string, string> Files { get; set; } = new();

    private static readonly JsonSerializerOptions JsonOpts = new() { WriteIndented = true };

    public static IntegrityManifest? Load(string appVersionDir)
    {
        var path = Path.Combine(appVersionDir, "integrity.json");
        try
        {
            if (!File.Exists(path)) return null;
            // ★ AOT：源生成上下文
            return JsonSerializer.Deserialize(
                File.ReadAllText(path, Encoding.UTF8),
                LauncherJsonContext.Default.IntegrityManifest);
        }
        catch
        {
            return null;
        }
    }

    /// <summary>
    /// 校验 app 目录完整性。返回 (ok, 失败详情)。
    /// </summary>
    public (bool Ok, string Detail) Verify(string appVersionDir)
    {
        if (Files.Count == 0) return (false, "清单为空");

        foreach (var (rel, expected) in Files)
        {
            var full = Path.Combine(appVersionDir, rel.Replace('/', Path.DirectorySeparatorChar));
            if (!File.Exists(full)) return (false, $"缺失: {rel}");

            var actual = Sha256File(full);
            if (!string.Equals(actual, expected, StringComparison.OrdinalIgnoreCase))
            {
                return (false, $"哈希不符: {rel}");
            }
        }
        return (true, $"{Files.Count} 个文件校验通过");
    }

    public static string Sha256File(string path)
    {
        using var fs = File.OpenRead(path);
        using var sha = SHA256.Create();
        var hash = sha.ComputeHash(fs);
        return Convert.ToHexString(hash).ToLowerInvariant();
    }
}
