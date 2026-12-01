param(
    [int]$Port = 8765,
    [string]$Root = $PSScriptRoot
)

$ErrorActionPreference = 'Stop'
$rootPath = [System.IO.Path]::GetFullPath($Root)
$stateRoot = if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'GarmentDetailDesignerPortable' } else { Join-Path ([System.IO.Path]::GetTempPath()) 'GarmentDetailDesignerPortable' }
[System.IO.Directory]::CreateDirectory($stateRoot) | Out-Null
$pidFile = Join-Path $stateRoot 'portable-server.pid'
$logFile = Join-Path $stateRoot 'portable-server.log'
$clientLog = Join-Path $stateRoot 'client-errors.log'

function Write-Log([string]$Message) {
    $line = "{0} {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
    Add-Content -LiteralPath $logFile -Value $line -Encoding UTF8
    Write-Host $line
}

function Get-ContentType([string]$Path) {
    switch ([System.IO.Path]::GetExtension($Path).ToLowerInvariant()) {
        '.html' { return 'text/html; charset=utf-8' }
        '.css'  { return 'text/css; charset=utf-8' }
        '.js'   { return 'text/javascript; charset=utf-8' }
        '.json' { return 'application/json; charset=utf-8' }
        '.png'  { return 'image/png' }
        '.jpg'  { return 'image/jpeg' }
        '.jpeg' { return 'image/jpeg' }
        '.webp' { return 'image/webp' }
        '.svg'  { return 'image/svg+xml' }
        '.txt'  { return 'text/plain; charset=utf-8' }
        default { return 'application/octet-stream' }
    }
}

function Send-Response($Stream, [int]$Status, [string]$Reason, [byte[]]$Body, [string]$ContentType) {
    $header = "HTTP/1.1 $Status $Reason`r`nContent-Type: $ContentType`r`nContent-Length: $($Body.Length)`r`nCache-Control: no-store`r`nConnection: close`r`n`r`n"
    $headerBytes = [System.Text.Encoding]::ASCII.GetBytes($header)
    $Stream.Write($headerBytes, 0, $headerBytes.Length)
    if ($Body.Length -gt 0) { $Stream.Write($Body, 0, $Body.Length) }
    $Stream.Flush()
}

$listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Port)
try {
    Set-Content -LiteralPath $pidFile -Value $PID -Encoding ASCII
    $listener.Start()
    Write-Log "Portable server started at http://127.0.0.1:$Port/"
    Write-Log "Serving root: $rootPath"
    Write-Host 'Keep this window open while using the designer.'

    while ($true) {
        $client = $listener.AcceptTcpClient()
        try {
            $stream = $client.GetStream()
            $reader = [System.IO.StreamReader]::new($stream, [System.Text.Encoding]::ASCII, $false, 4096, $true)
            $requestLine = $reader.ReadLine()
            if ([string]::IsNullOrWhiteSpace($requestLine)) { continue }
            $parts = $requestLine.Split(' ')
            if ($parts.Length -lt 2) { continue }
            $method = $parts[0].ToUpperInvariant()
            $rawTarget = $parts[1]
            $contentLength = 0
            while ($true) {
                $line = $reader.ReadLine()
                if ([string]::IsNullOrEmpty($line)) { break }
                if ($line.StartsWith('Content-Length:', [System.StringComparison]::OrdinalIgnoreCase)) {
                    [int]::TryParse($line.Substring(15).Trim(), [ref]$contentLength) | Out-Null
                }
            }

            if ($method -eq 'POST' -and $rawTarget.StartsWith('/client-log')) {
                $chars = New-Object char[] $contentLength
                $read = 0
                while ($read -lt $contentLength) {
                    $count = $reader.Read($chars, $read, $contentLength - $read)
                    if ($count -le 0) { break }
                    $read += $count
                }
                $payload = -join $chars[0..([Math]::Max(0, $read - 1))]
                Add-Content -LiteralPath $clientLog -Value $payload -Encoding UTF8
                Send-Response $stream 204 'No Content' ([byte[]]::new(0)) 'text/plain'
                continue
            }

            if ($method -ne 'GET' -and $method -ne 'HEAD') {
                Send-Response $stream 405 'Method Not Allowed' ([System.Text.Encoding]::UTF8.GetBytes('Method Not Allowed')) 'text/plain; charset=utf-8'
                continue
            }

            $pathPart = $rawTarget.Split('?')[0]
            $decoded = [System.Uri]::UnescapeDataString($pathPart).TrimStart('/')
            if ([string]::IsNullOrWhiteSpace($decoded)) { $decoded = 'index.html' }
            if ($decoded.Contains('..')) {
                Send-Response $stream 403 'Forbidden' ([System.Text.Encoding]::UTF8.GetBytes('Forbidden')) 'text/plain; charset=utf-8'
                continue
            }
            $filePath = [System.IO.Path]::GetFullPath((Join-Path $rootPath $decoded))
            if (-not $filePath.StartsWith($rootPath, [System.StringComparison]::OrdinalIgnoreCase) -or -not (Test-Path -LiteralPath $filePath -PathType Leaf)) {
                Send-Response $stream 404 'Not Found' ([System.Text.Encoding]::UTF8.GetBytes('Not Found')) 'text/plain; charset=utf-8'
                continue
            }
            $body = if ($method -eq 'HEAD') { [byte[]]::new(0) } else { [System.IO.File]::ReadAllBytes($filePath) }
            Send-Response $stream 200 'OK' $body (Get-ContentType $filePath)
        } catch {
            Write-Log "Request error: $($_.Exception.Message)"
        } finally {
            $client.Close()
        }
    }
} catch {
    Write-Log "Portable server failed: $($_.Exception.Message)"
    throw
} finally {
    $listener.Stop()
    Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
    Write-Log 'Portable server stopped.'
}
