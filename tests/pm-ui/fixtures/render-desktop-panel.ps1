# R142: renders the Command Center panel off-screen for each controller state.
# Proves the XAML loads and every state applies; the PNGs are for eyeballing.
param(
    [Parameter(Mandatory)] [string] $Repo,
    [Parameter(Mandatory)] [string] $Out
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
. (Join-Path $Repo 'scripts\pm\windows\PmDesktopWindow.ps1')
[IO.Directory]::CreateDirectory($Out) | Out-Null

$today = [DateTime]::UtcNow.AddMinutes(-42).ToString('o')
$scenarios = [ordered]@{
    current = @{ status = @{ ok = $true; state = 'running'; message = 'Command Center is running. Phone bridge is running.'; phone = $true
        versions = @{ server = 'current'; since = $today; chrome = 'current'; tabs = 2; older = 0; build = '3f2a9c1b04de' } } }
    older = @{ status = @{ ok = $true; state = 'running'; message = 'x'; phone = $false
        versions = @{ server = 'restart'; file = 'scripts/delivery-v2/local-lane.mjs'; since = '2026-11-25T19:44:00.000Z'; chrome = 'older'; tabs = 2; older = 1; build = '3f2a9c1b04de' } } }
    broken = @{ status = @{ ok = $true; state = 'running'; message = 'x'; phone = $true
        versions = @{ server = 'current'; since = $today; chrome = 'build-failed'; tabs = 1; older = 0; build = '3f2a9c1b04de'; build_error = "Expected `";`" but found `"}`"`nLocalRunGame.tsx:12" } } }
    stopped = @{ status = @{ ok = $true; state = 'stopped'; message = 'Command Center is stopped.' } }
    failed = @{ status = @{ ok = $false; state = 'failed'; message = 'PM exited with code 1. See Log for details, then choose Open to start again.' } }
    refused = @{ status = @{ ok = $true; state = 'running'; message = 'x'; phone = $true
        versions = @{ server = 'current'; since = $today; chrome = 'none'; tabs = 0; older = 0 } }
        notice = @{ ok = $false; text = 'A Local delivery is running. Wait for it to finish.' } }
    busy = @{ status = @{ ok = $true; state = 'running'; message = 'x'; phone = $true
        versions = @{ server = 'current'; since = $today; chrome = 'current'; tabs = 1; older = 0 } }; busy = 'Restarting' }
}

$results = @()
foreach ($name in $scenarios.Keys) {
    $scenario = $scenarios[$name]
    $ui = New-PmPanel $Repo
    $status = [pscustomobject]$scenario.status
    if ($scenario.status.versions) { $status.versions = [pscustomobject]$scenario.status.versions }
    $notice = if ($scenario.notice) { [pscustomobject]$scenario.notice } else { $null }
    Set-PmPanelStatus $ui $status $notice
    if ($scenario.busy) { Set-PmPanelBusy $ui $true $scenario.busy }
    $window = $ui.Window
    $window.WindowStartupLocation = 'Manual'
    $window.Left = -20000
    $window.Top = -20000
    $window.ShowActivated = $false
    $window.ShowInTaskbar = $false
    $window.Show()
    $window.UpdateLayout()
    $root = $window
    $scale = 2
    $bitmap = New-Object Windows.Media.Imaging.RenderTargetBitmap ([int]($root.ActualWidth * $scale)), ([int]($root.ActualHeight * $scale)), (96 * $scale), (96 * $scale), ([Windows.Media.PixelFormats]::Pbgra32)
    $bitmap.Render($root)
    $encoder = New-Object Windows.Media.Imaging.PngBitmapEncoder
    $encoder.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($bitmap))
    $path = Join-Path $Out ($name + '.png')
    $stream = [IO.File]::Create($path)
    try { $encoder.Save($stream) } finally { $stream.Dispose() }
    $results += [pscustomobject]@{
        name = $name; width = $root.ActualWidth; height = $root.ActualHeight; headline = $ui.Headline.Text
        server = $ui.ServerValue.Text; chrome = $ui.ChromeValue.Text; phone = $ui.PhoneValue.Text
        reload = [string]$ui.ReloadButton.Visibility; detail = $ui.Detail.Text; busy = [string]$ui.Progress.Visibility
        openEnabled = $ui.OpenButton.IsEnabled
    }
    $window.Close()
}
$results | ConvertTo-Json -Compress
