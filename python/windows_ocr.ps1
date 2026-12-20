# Windows inbox OCR and PDF rendering. Receive file bytes through stdin only.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics,ContentType=WindowsRuntime]
$null = [Windows.Data.Pdf.PdfDocument,Windows.Data.Pdf,ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.InMemoryRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
$tasks = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1
}
$operation = $tasks | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation' + [char]96 + '1' } | Select-Object -First 1
$action = $tasks | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' } | Select-Object -First 1
function Wait-Result($async, [type]$type) {
    $task = $operation.MakeGenericMethod($type).Invoke($null, @($async))
    return $task.GetAwaiter().GetResult()
}
$engines = @()
foreach ($lang in [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages) {
    if ($lang.LanguageTag -match '^(tr|en)(-|$)') {
        $engines += [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
    }
}
if (!$engines.Count) { throw 'No Turkish or English OCR language installed' }
$pages = $env:MERGEN_OCR_PAGES
$stream = [Windows.Storage.Streams.InMemoryRandomAccessStream]::new()
$writer = [IO.WindowsRuntimeStreamExtensions]::AsStreamForWrite($stream)
[Console]::OpenStandardInput().CopyTo($writer)
$writer.Flush()
$stream.Seek(0)
if ($pages -ne 'image') {
    $pdf = Wait-Result ([Windows.Data.Pdf.PdfDocument]::LoadFromStreamAsync($stream)) ([Windows.Data.Pdf.PdfDocument])
}
foreach ($number in $pages.Split(',')) {
    $source = $stream
    if ($pdf) {
        $page = $pdf.GetPage([int]$number - 1)
        $source = [Windows.Storage.Streams.InMemoryRandomAccessStream]::new()
        $options = [Windows.Data.Pdf.PdfPageRenderOptions]::new()
        $scale = [Math]::Min(2.5,2400/[Math]::Max($page.Size.Width,$page.Size.Height))
        $options.DestinationWidth = [uint32]($page.Size.Width*$scale)
        $options.DestinationHeight = [uint32]($page.Size.Height*$scale)
        $task = $action.Invoke($null,@($page.RenderToStreamAsync($source,$options)))
        $null = $task.GetAwaiter().GetResult()
        $page.Dispose()
        $source.Seek(0)
    }
    $decoder = Wait-Result ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($source)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bitmap = Wait-Result ($decoder.GetSoftwareBitmapAsync([Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,[Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied)) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $results = @()
    foreach ($engine in $engines) {
        $recognized = Wait-Result ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
        $lines = @(foreach ($line in $recognized.Lines) {
            $words = @($line.Words)
            $first = $words[0].BoundingRect
            $last = $words[-1].BoundingRect
            @{"text"=$line.Text;"x"=$first.X;"y"=$first.Y;"right"=($last.X+$last.Width);"bottom"=($last.Y+$last.Height)}
        })
        $results += @{"language"=$engine.RecognizerLanguage.LanguageTag;"lines"=$lines}
    }
    $bitmap.Dispose()
    if ($pdf) { $source.Dispose() }
    [Console]::WriteLine((ConvertTo-Json -InputObject $results -Depth 5 -Compress))
}
