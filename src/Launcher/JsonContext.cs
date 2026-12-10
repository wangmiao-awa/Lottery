using System.Text.Json.Serialization;

namespace Lottery.Launcher;

/// <summary>
/// System.Text.Json 源生成上下文（NativeAOT 必需）。
///
/// ⚠️ 为什么必须：
///   NativeAOT 编译时默认**禁用基于反射的 JSON 序列化**
///   （无法在编译期确定类型信息）。运行时直接抛：
///     "Reflection-based serialization has been disabled for this application"
///   —— 实测踩到：启动器首次运行初始化 state.json 时崩溃。
///
///   解决：用 [JsonSerializable] 标注类型，编译期生成序列化代码。
///        零反射、零运行时开销、完全 AOT 安全。
///
/// 维护提示：新增需要序列化的类型时，必须在这里加一行 [JsonSerializable]，
///          否则 AOT 版本运行时会抛异常（而 JIT 版本正常 —— 容易漏）。
/// </summary>
[JsonSourceGenerationOptions(
    WriteIndented = true,
    // 中文不转义为 \uXXXX（state.json / ready.json 可读性）
    UseStringEnumConverter = false)]
[JsonSerializable(typeof(LauncherState))]
[JsonSerializable(typeof(IntegrityManifest))]
[JsonSerializable(typeof(ReadyMarker))]
internal sealed partial class LauncherJsonContext : JsonSerializerContext
{
}

/// <summary>
/// updates/ready.json 的内容（换版指令）。
///
/// 原来用匿名类型序列化，AOT 下不可用 —— 必须具名类型才能源生成。
/// </summary>
internal sealed class ReadyMarker
{
    [JsonPropertyName("version")]
    public string Version { get; set; } = "";

    [JsonPropertyName("at")]
    public long At { get; set; }
}
