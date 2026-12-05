# deploy-all.ps1 — despliegue seguro de los Workers de EL PRIMO
#
# Uso (desde la raíz del repo el-primo-agentes):
#   .\deploy-all.ps1                         # despliega los 5 Workers
#   .\deploy-all.ps1 el-primo-closer el-primo-render   # solo los indicados (uno o varios, separados por espacio)
#
# Qué hace, en orden, y se detiene ante el primer problema:
#   1. Comprueba que el repo esté limpio y al día con origin/main
#      (lo desplegado siempre es exactamente lo que está en GitHub).
#   2. Revisión estática: verificar-seguridad.mjs --estatico (toda ruta clasificada).
#   3. Por Worker: tsc --noEmit, anota la versión en producción y hace wrangler deploy.
#   4. Verificación en vivo: verificar-seguridad.mjs.
#      Si falla, VUELVE ATRÁS solo los Workers desplegados en esta corrida.
#
# No hace commits ni push: eso se hace a mano y con revisión.
param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Workers)

$ErrorActionPreference = "Stop"
$Raiz = $PSScriptRoot
$Todos = @("el-primo-agente", "el-primo-closer", "el-primo-cotizador", "el-primo-render", "elprimo-lead-worker")
if (-not $Workers -or $Workers.Count -eq 0) { $Workers = $Todos }
foreach ($w in $Workers) { if ($Todos -notcontains $w) { throw "Worker desconocido: $w" } }

function Paso($t) { Write-Host "`n== $t" -ForegroundColor Cyan }
function Falla($t) { Write-Host "ERROR: $t" -ForegroundColor Red; exit 1 }

Set-Location $Raiz

Paso "1. Repo limpio y al día"
if (git status --porcelain) { Falla "hay cambios sin commit. Haz commit y push antes de desplegar." }
git fetch -q origin main
$local = git rev-parse HEAD
$remoto = git rev-parse origin/main
if ($local -ne $remoto) { Falla "HEAD ($($local.Substring(0,7))) no es origin/main ($($remoto.Substring(0,7))). Haz pull o push primero." }
Write-Host "ok: desplegando $($local.Substring(0,7))"

Paso "2. Revisión estática de rutas"
node "$Raiz\verificar-seguridad.mjs" --estatico
if ($LASTEXITCODE -ne 0) { Falla "hay rutas sin clasificar. Clasifícalas en verificar-seguridad.mjs." }

$Previas = @{}
Paso "3. Tipos y despliegue"
foreach ($w in $Workers) {
    Set-Location "$Raiz\$w"
    if (-not (Test-Path node_modules)) { npm ci --no-audit --no-fund | Out-Null }
    npx tsc --noEmit
    if ($LASTEXITCODE -ne 0) { Falla "$w no pasa tsc." }
    $v = (npx wrangler deployments list 2>$null | Select-String -Pattern "\(100%\) ([0-9a-f-]{36})" | Select-Object -Last 1)
    if ($v) { $Previas[$w] = $v.Matches[0].Groups[1].Value }
    Write-Host "$w : versión anterior $($Previas[$w])"
    npx wrangler deploy
    if ($LASTEXITCODE -ne 0) { Falla "wrangler deploy de $w falló (la versión anterior sigue en producción)." }
}

Paso "4. Verificación en vivo"
Set-Location $Raiz
node "$Raiz\verificar-seguridad.mjs"
if ($LASTEXITCODE -ne 0) {
    Write-Host "La verificación en vivo falló: volviendo atrás lo desplegado en esta corrida." -ForegroundColor Red
    foreach ($w in $Workers) {
        if ($Previas[$w]) {
            Set-Location "$Raiz\$w"
            npx wrangler rollback $Previas[$w] --message "rollback automatico: verificar-seguridad fallo" -y
        } else {
            Write-Host "$w : no se conoce la versión anterior; revisar a mano en el panel de Cloudflare." -ForegroundColor Yellow
        }
    }
    exit 1
}

Write-Host "`nLISTO: desplegado y verificado." -ForegroundColor Green
foreach ($w in $Workers) { Write-Host "  $w  (vuelta atrás: npx wrangler rollback $($Previas[$w]))" }
