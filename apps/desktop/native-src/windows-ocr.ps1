<#
  Windows 系统 OCR helper:用系统自带的 Windows.Media.Ocr 批量识别目录内的 PNG 页面。
  契约:
    windows-ocr.ps1 -Dir <png 目录> [-Lang zh-Hans]
    stdout 每页文本以 U+000C(换页符)结尾,页序按文件名排序。
    exit 0 = 成功;exit 3 = 没有可用的 OCR 引擎/语言包;其他非 0 = 失败。
  仅依赖 Windows 10/11 自带 WinRT,不需要额外安装组件。
#>
param(
    [Parameter(Mandatory = $true)][string]$Dir,
    [string]$Lang = ''
)

$ErrorActionPreference = 'Stop'
# 中文等非 ASCII 文本必须按 UTF-8 输出,否则调用方按 UTF-8 解码会乱码。
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

# WinRT 类型不会由 PowerShell 自动加载,逐个显式引用。
[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrResult,Windows.Foundation,ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder,Windows.Foundation,ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.SoftwareBitmap,Windows.Foundation,ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.StorageFile,Windows.Foundation,ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.FileAccessMode,Windows.Foundation,ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.Streams.IRandomAccessStream,Windows.Foundation,ContentType=WindowsRuntime] | Out-Null
[Windows.Globalization.Language,Windows.Foundation,ContentType=WindowsRuntime] | Out-Null

# PowerShell 5.1 不能直接等待 WinRT 的 IAsyncOperation<T>:
# 反射取到 AsTask<T>,转成 .NET Task 后同步等待。
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and
    $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await($Operation, [Type]$ResultType) {
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $task = $asTask.Invoke($null, @($Operation))
    $task.Wait(-1) | Out-Null
    return $task.Result
}

# 语言包必须与已安装的 recognizer 语言匹配:显式 -Lang 时前缀匹配
# (zh-Hans 可匹配 zh-Hans-CN);未指定时要求存在 zh-Hans* 引擎,
# 只有英文包就按缺语言处理,不能静默接受乱码。
$available = @(
    [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages |
        ForEach-Object { $_.LanguageTag }
)

if ($Lang -ne '') {
    $matchedTag = $available | Where-Object {
        $_ -eq $Lang -or $_.StartsWith("$Lang-")
    } | Select-Object -First 1
} else {
    $matchedTag = $available | Where-Object { $_ -like 'zh-Hans*' } | Select-Object -First 1
}

if (-not $matchedTag) {
    [Console]::Error.WriteLine("no OCR engine available for language '$Lang' (available: $($available -join ', '))")
    exit 3
}

try {
    $language = New-Object Windows.Globalization.Language $matchedTag
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($language)
} catch {
    $engine = $null
}

if ($null -eq $engine) {
    [Console]::Error.WriteLine("failed to create OCR engine for language '$matchedTag'")
    exit 3
}

$files = @(Get-ChildItem -LiteralPath $Dir -Filter '*.png' | Sort-Object Name)
foreach ($file in $files) {
    $storageFile = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($file.FullName)) ([Windows.Storage.StorageFile])
    $stream = Await ($storageFile.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    try {
        $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
        $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
        try {
            $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
            [Console]::Out.Write($result.Text + "`f")
        } finally {
            $bitmap.Dispose()
        }
    } finally {
        $stream.Dispose()
    }
}
