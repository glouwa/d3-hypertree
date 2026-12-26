# The GDI and USER objects of explorer.exe before, while and after a command (Windows only).
# A browser in the new headless mode (the installed Edge or Chrome) creates hidden windows, and
# Explorer keeps GDI objects for them; at 10000 it ends itself. The tests must not raise the count.
#   pwsh test/explorer-gdi.ps1 npx playwright test            (in test/: pwsh explorer-gdi.ps1 ...)
# The exit code is the command's.
$ErrorActionPreference = 'Stop'
Add-Type -Namespace Gdi -Name User32 -MemberDefinition '[DllImport("user32.dll")] public static extern uint GetGuiResources(System.IntPtr process, uint flag);'

function Read-Explorer {
    Get-Process explorer | Sort-Object StartTime | Select-Object -First 1 | ForEach-Object {
        [pscustomobject]@{ Id = $_.Id; Gdi = [Gdi.User32]::GetGuiResources($_.Handle, 0); User = [Gdi.User32]::GetGuiResources($_.Handle, 1) }
    }
}
function Write-Count($label, $e) { Write-Host ("explorer {0,-12} pid {1}  GDI {2}  USER {3}" -f $label, $e.Id, $e.Gdi, $e.User) }

$command = $args[0]
$rest = @($args | Select-Object -Skip 1)   # an array also for one argument
$before = Read-Explorer
Write-Count 'before' $before
$watch = [Diagnostics.Stopwatch]::StartNew()
& $command @rest
$code = $LASTEXITCODE
$seconds = $watch.Elapsed.TotalSeconds
$after = Read-Explorer
Write-Count 'after' $after
Start-Sleep -Seconds 15
$later = Read-Explorer
Write-Count 'after +15 s' $later
if ($later.Id -ne $before.Id) { Write-Host 'explorer was restarted during the run' }
Write-Host ("GDI change {0:+0;-0;0} in {1:0} s ({2:0.0} per second)" -f ([int]$later.Gdi - [int]$before.Gdi), $seconds, (([int]$after.Gdi - [int]$before.Gdi) / $seconds))
exit $code
