# MetLife — «Cotizador Productos Línea Individual» (app de escritorio de MetLife, Java/JavaFX, versión 8.0), MedicaLife.
#
# Lo llama portales/metlife-app.mjs:  powershell -File metlife-app.ps1 -Entrada <json> -Salida <json>
# Entrada: { estado, municipio, plan, sumaPesos, deducible, coaseguro, formaPago, contratante,
#            solicitantes: [{ nombre, sexo: "M"|"F", edad, parentesco: "Titular"|"Cónyuge"|"Hijo"|"Otro" }],
#            adicionales: ["MetDental Plus", ...], muerteAccidental, pdf: <ruta donde dejar el PDF> }
# Salida:  { ok, error?, avisos[], valores{}, personas[], primas{}, pdf? }
#
# Revisado en vivo el 2026-12-21 (app instalada en C:\Program Files\LineaIndividualApp):
#  - Windows UI Automation ve todos los controles (JavaFX). Listas: ExpandCollapse + SelectionItem de sus
#    ListItem (algunas en ventana emergente); casillas: Toggle; radios: SelectionItem; textos: Value.SetValue.
#  - Los BOTONES y los textos del menú NO responden a Invoke ni a la tecla espacio: se les manda un clic con
#    PostMessage a la ventana (WM_LBUTTONDOWN/UP en coordenadas de la ventana). No mueve el ratón ni necesita
#    que la ventana esté al frente.
#  - Menú: «Gastos Médicos» → «MedicaLife». «Regresar» vuelve al menú. La tabla de solicitantes se conserva al
#    regresar: se vacía fila por fila con «Eliminar».
#  - «Ver cotización» escribe %USERPROFILE%\MedicaLife.pdf (borra el anterior) y lo abre con el visor de PDF de
#    Windows. Una página, sin comisiones.
#  - Avisos de la app: ventana aparte con un texto y «OK» (p. ej. «Ya exite el titular»).

param([Parameter(Mandatory = $true)][string]$Entrada, [Parameter(Mandatory = $true)][string]$Salida)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class ZsVentana {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool ScreenToClient(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
}
"@

$A = [System.Windows.Automation.AutomationElement]
$TS = [System.Windows.Automation.TreeScope]
$CT = [System.Windows.Automation.ControlType]
$EXE = 'C:\Program Files\LineaIndividualApp\LineaIndividualApp.exe'

$datos = Get-Content -Raw -Encoding UTF8 $Entrada | ConvertFrom-Json
$avisos = New-Object System.Collections.Generic.List[string]
$script:hwnd = [IntPtr]::Zero
$script:ventana = $null
$script:procId = 0
$reloj = [Diagnostics.Stopwatch]::StartNew()

function Normalizar([string]$s) {
  if ($null -eq $s) { return '' }
  $d = $s.Normalize([Text.NormalizationForm]::FormD)
  $sb = New-Object Text.StringBuilder
  foreach ($c in $d.ToCharArray()) { if ([Globalization.CharUnicodeInfo]::GetUnicodeCategory($c) -ne 'NonSpacingMark') { [void]$sb.Append($c) } }
  return ($sb.ToString().ToUpperInvariant() -replace '[^A-Z0-9 ]', ' ' -replace '\s+', ' ').Trim()
}
function Numero([string]$s) { $t = ($s -replace '[^\d.]', ''); if ($t -eq '' -or $t -eq '.') { return $null }; return [double]$t }

function Terminar($obj) {
  $obj | ConvertTo-Json -Depth 6 -Compress | Out-File -Encoding utf8 $Salida
  exit 0
}
function Fallar([string]$msg) { Terminar @{ ok = $false; error = $msg; avisos = $avisos } }

# ---------- ventana ----------
function Buscar-Ventana {
  $p = Get-Process -Name LineaIndividualApp -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
  if (-not $p) { return $false }
  $script:procId = $p.Id
  $script:hwnd = $p.MainWindowHandle
  $script:ventana = $A::FromHandle($p.MainWindowHandle)
  return $true
}
# Chica, la ventana deja «Ver cotización» y otros controles fuera de la vista: siempre maximizada.
function Agrandar {
  if (-not [ZsVentana]::IsZoomed($script:hwnd)) { [void][ZsVentana]::ShowWindow($script:hwnd, 3); Start-Sleep -Seconds 2 }
}
function Paso([string]$t) { [Console]::WriteLine([string]::Format("{0:N1}s {1}", $reloj.Elapsed.TotalSeconds, $t)) }
function Abrir-App {
  if (Buscar-Ventana) { Agrandar; return }
  if (-not (Test-Path $EXE)) { Fallar 'La app de MetLife (Cotizador Línea Individual) no está instalada en esta computadora.' }
  Start-Process $EXE | Out-Null
  for ($i = 0; $i -lt 90; $i++) { Start-Sleep -Seconds 1; if (Buscar-Ventana) { Start-Sleep -Seconds 3; Agrandar; return } }
  Fallar 'La app de MetLife no abrió en 90 segundos.'
}
function Todos($tipo) { $script:ventana.FindAll($TS::Descendants, (New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, $tipo))) }
function Con-Nombre($tipo, [string]$patron) { @(Todos $tipo | Where-Object { $_.Current.Name -like $patron }) }

function Clic($e, [IntPtr]$h = [IntPtr]::Zero) {
  if ($h -eq [IntPtr]::Zero) { $h = $script:hwnd }
  $r = $e.Current.BoundingRectangle
  $p = New-Object ZsVentana+POINT
  $p.X = [int]($r.X + $r.Width / 2); $p.Y = [int]($r.Y + $r.Height / 2)
  [ZsVentana]::ScreenToClient($h, [ref]$p) | Out-Null
  $lp = [IntPtr](($p.Y -shl 16) -bor ($p.X -band 0xFFFF))
  [ZsVentana]::PostMessage($h, 0x0200, [IntPtr]0, $lp) | Out-Null; Start-Sleep -Milliseconds 60
  [ZsVentana]::PostMessage($h, 0x0201, [IntPtr]1, $lp) | Out-Null; Start-Sleep -Milliseconds 60
  [ZsVentana]::PostMessage($h, 0x0202, [IntPtr]0, $lp) | Out-Null; Start-Sleep -Milliseconds 500
}

# Avisos de la app (ventana aparte con «OK»): devuelve sus textos y los cierra.
function Cerrar-Avisos {
  $textos = New-Object System.Collections.Generic.List[string]
  $ws = $A::RootElement.FindAll($TS::Children, (New-Object System.Windows.Automation.PropertyCondition($A::ProcessIdProperty, $script:procId)))
  foreach ($v in $ws) {
    if ($v.Current.NativeWindowHandle -eq $script:hwnd.ToInt32()) { continue }
    $ok = $v.FindAll($TS::Descendants, (New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, $CT::Button))) | Where-Object { $_.Current.Name -match '^(OK|Aceptar|Cerrar)$' } | Select-Object -First 1
    if (-not $ok) { continue }
    $v.FindAll($TS::Descendants, (New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, $CT::Text))) | ForEach-Object { $t = $_.Current.Name.Trim(); if ($t -and $t -notmatch '^(OK|Aceptar|Cerrar)$' -and -not $textos.Contains($t)) { $textos.Add($t) } }
    Clic $ok ([IntPtr]$v.Current.NativeWindowHandle)
  }
  return , $textos
}

# ---------- listas ----------
# A veces (sobre todo tras cambiar de plan) una lista se abre pero Windows no entrega sus elementos. Entonces se recorre
# con las flechas del teclado, cerrada, mandadas a la ventana.
function Flecha([bool]$abajo) {
  $vk = if ($abajo) { 0x28 } else { 0x26 }; $sc = if ($abajo) { 0x50 } else { 0x48 }
  [void][ZsVentana]::PostMessage($script:hwnd, 0x0100, [IntPtr]$vk, [IntPtr](1 -bor ($sc -shl 16) -bor (1 -shl 24)))
  [void][ZsVentana]::PostMessage($script:hwnd, 0x0101, [IntPtr]$vk, [IntPtr]([int64]1 -bor ($sc -shl 16) -bor (1 -shl 24) -bor 0xC0000000L))
  Start-Sleep -Milliseconds 130
}
# Recorre de arriba abajo: se detiene en $hasta (o al final) y devuelve lo que vio.
function Recorrer($combo, [string]$hasta) {
  $vistos = New-Object System.Collections.Generic.List[string]
  $combo.SetFocus(); Start-Sleep -Milliseconds 200
  foreach ($abajo in $false, $true) {
    $iguales = 0
    if ($abajo) { $vistos.Clear() } # ya está hasta arriba: de aquí salen en el orden de la lista
    for ($k = 0; $k -lt 80 -and $iguales -lt 3; $k++) {
      $v = Valor $combo
      if ($v -and -not $vistos.Contains($v)) { $vistos.Add($v) }
      if ($hasta -and $v -eq $hasta) { return $vistos.ToArray() }
      Flecha $abajo
      if ((Valor $combo) -eq $v) { $iguales++ } else { $iguales = 0 }
    }
  }
  return $vistos.ToArray()
}
# Cerradas, las listas no tienen elementos; abierta una, sus elementos aparecen (a veces en una ventana emergente).
# Una lista que se quedó abierta de antes se cierra primero: si no, ya no se vuelve a dibujar.
function Elementos-Lista($combo) {
  $ec = $combo.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern)
  $condItem = New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, $CT::ListItem)
  $condLista = New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, $CT::List)
  $condProc = New-Object System.Windows.Automation.PropertyCondition($A::ProcessIdProperty, $script:procId)
  for ($vez = 0; $vez -lt 1; $vez++) {
    if ($ec.Current.ExpandCollapseState -ne 'Collapsed') { $ec.Collapse(); Start-Sleep -Milliseconds 400 }
    if ($vez) { Start-Sleep -Milliseconds (300 * $vez) }
    $ec.Expand()
    for ($k = 0; $k -lt 6; $k++) {
      Start-Sleep -Milliseconds 200
      foreach ($v in $A::RootElement.FindAll($TS::Children, $condProc)) {
        foreach ($l in $v.FindAll($TS::Descendants, $condLista)) {
          if ($l.FindAll($TS::Descendants, $condItem).Count -gt 0) { return @{ ec = $ec; lista = $l; cond = $condItem } }
        }
      }
    }
  }
  return @{ ec = $ec; lista = $null; cond = $condItem }
}
# Nombres de una lista. A veces se abre y responde vacía: se vuelve a abrir.
function Opciones($combo) {
  $nombres = New-Object System.Collections.Generic.List[string]
  for ($vez = 0; $vez -lt 1; $vez++) {
    $x = Elementos-Lista $combo
    if ($x.lista) {
      for ($k = 0; $k -lt 20; $k++) {
        foreach ($it in $x.lista.FindAll($TS::Descendants, $x.cond)) { $n = $it.Current.Name; if ($n -and -not $nombres.Contains($n)) { $nombres.Add($n) } }
        try {
          $sp = $x.lista.GetCurrentPattern([System.Windows.Automation.ScrollPattern]::Pattern)
          if ($sp.Current.VerticallyScrollable -and $sp.Current.VerticalScrollPercent -lt 99.9) { $sp.Scroll([System.Windows.Automation.ScrollAmount]::NoAmount, [System.Windows.Automation.ScrollAmount]::LargeIncrement); Start-Sleep -Milliseconds 200 } else { break }
        } catch { break }
      }
    }
    $x.ec.Collapse(); Start-Sleep -Milliseconds 300
  }
  if ($nombres.Count -eq 0) { return (Recorrer $combo '') }
  return $nombres.ToArray()
}
function Valor($e) { try { return $e.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value } catch { return '' } }
function Elegir($combo, [string]$nombre) {
  if ((Valor $combo) -eq $nombre) { return $true }
  $x = Elementos-Lista $combo
  $hecho = $false
  if ($x.lista) {
    try { $x.lista.GetCurrentPattern([System.Windows.Automation.ScrollPattern]::Pattern).SetScrollPercent(-1, 0); Start-Sleep -Milliseconds 200 } catch {}
    for ($k = 0; $k -lt 20 -and -not $hecho; $k++) {
      $it = $x.lista.FindAll($TS::Descendants, $x.cond) | Where-Object { $_.Current.Name -eq $nombre } | Select-Object -First 1
      if ($it) {
        try { $it.GetCurrentPattern([System.Windows.Automation.ScrollItemPattern]::Pattern).ScrollIntoView() } catch {}
        $it.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select(); $hecho = $true; break
      }
      try {
        $sp = $x.lista.GetCurrentPattern([System.Windows.Automation.ScrollPattern]::Pattern)
        if ($sp.Current.VerticallyScrollable -and $sp.Current.VerticalScrollPercent -lt 99.9) { $sp.Scroll([System.Windows.Automation.ScrollAmount]::NoAmount, [System.Windows.Automation.ScrollAmount]::LargeIncrement); Start-Sleep -Milliseconds 200 } else { break }
      } catch { break }
    }
  }
  Start-Sleep -Milliseconds 300
  try { $x.ec.Collapse() } catch {}
  Start-Sleep -Milliseconds 500
  [void](Cerrar-Avisos)
  if ((Valor $combo) -ne $nombre) { [void](Recorrer $combo $nombre); Start-Sleep -Milliseconds 300; [void](Cerrar-Avisos) }
  return ((Valor $combo) -eq $nombre)
}
# La opción de menor diferencia numérica con lo pedido.
function Mas-Cercana($opciones, [double]$buscado) {
  $mejor = $null; $dif = [double]::MaxValue
  foreach ($o in $opciones) { $n = Numero $o; if ($null -ne $n) { $d = [math]::Abs($n - $buscado); if ($d -lt $dif) { $dif = $d; $mejor = $o } } }
  return $mejor
}

# ---------- pantalla MedicaLife ----------
# La app puede abrir otra ventana al cambiar de pantalla: se vuelve a buscar cada vez.
function En-MedicaLife {
  if (-not (Buscar-Ventana)) { return $false }
  return (@(Con-Nombre $CT::Button 'Ver cotizaci*').Count -gt 0 -and @(Con-Nombre $CT::Button 'Agregar').Count -gt 0)
}
function Ir-A-MedicaLife {
  [void](Cerrar-Avisos)
  if (En-MedicaLife) {
    # Ya está en la pantalla: se limpia lo de la cotización anterior.
    Agrandar
    $borrar = @(Con-Nombre $CT::Button 'Borrar datos')
    if ($borrar.Count) { Clic $borrar[0]; Start-Sleep -Milliseconds 800; [void](Cerrar-Avisos) }
    return
  }
  $medica = { @(Todos $CT::Text | Where-Object { $_.Current.Name -eq 'MedicaLife' -and -not $_.Current.IsOffscreen }) }
  for ($i = 0; $i -lt 3 -and -not (En-MedicaLife); $i++) {
    if (-not (& $medica).Count) {
      $gm = Con-Nombre $CT::Text 'Gastos M*dicos'
      if ($gm.Count) { Clic $gm[0] }
    }
    # El submenú entra con animación: se espera a que «MedicaLife» deje de moverse antes de darle clic.
    $ultimo = $null
    for ($k = 0; $k -lt 12; $k++) {
      Start-Sleep -Milliseconds 500
      $ml = & $medica
      if ($ml.Count) { $r = $ml[0].Current.BoundingRectangle; if ($ultimo -and $ultimo -eq "$r") { Clic $ml[0]; break }; $ultimo = "$r" }
    }
    for ($k = 0; $k -lt 10 -and -not (En-MedicaLife); $k++) { Start-Sleep -Milliseconds 500 }
  }
  for ($i = 0; $i -lt 30; $i++) { Start-Sleep -Milliseconds 500; if (En-MedicaLife) { Agrandar; Start-Sleep -Seconds 1; return } }
  Fallar 'La app de MetLife no abrió la pantalla de MedicaLife (Gastos Médicos → MedicaLife).'
}

# Combos en el orden en que la app los crea: estado, municipio, plan, suma, deducible, coaseguro, tabulador,
# últimos gastos, muerte accidental, renta diaria, forma de pago, parentesco.
# El plan Internacional agrega una más: el deducible en dólares para el extranjero («800 usd»).
function Combos {
  $todas = @(Todos $CT::ComboBox)
  $ext = @($todas | Where-Object { (Valor $_) -match 'usd' })
  $c = @($todas | Where-Object { (Valor $_) -notmatch 'usd' })
  if ($c.Count -ne 12) { Fallar "La pantalla de MedicaLife cambió: se esperaban 12 listas y hay $($c.Count)." }
  return @{ estado = $c[0]; municipio = $c[1]; plan = $c[2]; suma = $c[3]; deducible = $c[4]; coaseguro = $c[5]; tabulador = $c[6]; ultimos = $c[7]; muerte = $c[8]; renta = $c[9]; forma = $c[10]; parentesco = $c[11]; dedExtranjero = $(if ($ext.Count) { $ext[0] } else { $null }) }
}
function Edits {
  $e = @(Todos $CT::Edit | Sort-Object { $_.Current.BoundingRectangle.Y })
  if ($e.Count -ne 3) { Fallar "La pantalla de MedicaLife cambió: se esperaban 3 campos de texto y hay $($e.Count)." }
  return @{ contratante = $e[0]; nombre = $e[1]; edad = $e[2] }
}
function Escribir($e, [string]$t) { $e.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($t); Start-Sleep -Milliseconds 150 }
function Filas {
  $celdas = @(Todos $CT::DataItem | Where-Object { $_.Current.Name } | Sort-Object { $_.Current.BoundingRectangle.Y }, { $_.Current.BoundingRectangle.X })
  $filas = @()
  for ($i = 0; $i + 4 -lt $celdas.Count; $i += 5) {
    $filas += , @{ celda = $celdas[$i]; nombre = $celdas[$i].Current.Name; parentesco = $celdas[$i + 1].Current.Name; edad = $celdas[$i + 2].Current.Name; sexo = $celdas[$i + 3].Current.Name; prima = Numero $celdas[$i + 4].Current.Name }
  }
  return , $filas
}
function Vaciar-Tabla {
  $eliminar = (Con-Nombre $CT::Button 'Eliminar')[0]
  for ($k = 0; $k -lt 12; $k++) {
    $f = Filas
    if ($f.Count -eq 0) { return }
    Clic $f[$f.Count - 1].celda
    Clic $eliminar
    Start-Sleep -Milliseconds 400
    [void](Cerrar-Avisos)
  }
  if ((Filas).Count) { Fallar 'No se pudo vaciar la tabla de solicitantes de la app de MetLife.' }
}
function Casilla([string]$patron, [bool]$quiero) {
  $c = @(Con-Nombre $CT::CheckBox $patron)
  if (-not $c.Count) { if ($quiero) { $avisos.Add("MetLife no tiene «$($patron -replace '\*', '')» en su app: no va incluida.") }; return }
  $tp = $c[0].GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern)
  if (($tp.Current.ToggleState -eq 'On') -eq $quiero) { return }
  $tp.Toggle(); Start-Sleep -Milliseconds 300
  $msg = Cerrar-Avisos
  if (($tp.Current.ToggleState -eq 'On') -ne $quiero) {
    $porque = if ($msg.Count) { ": $($msg -join ' / ')" } else { '.' }
    if ($quiero) { $avisos.Add("MetLife no dejó activar «$($c[0].Current.Name)»$porque") } else { Fallar "No se pudo quitar «$($c[0].Current.Name)» en la app de MetLife$porque" }
  }
}
# Valor numérico que está en el mismo renglón (Y) que una etiqueta, a su derecha.
function Junto-A([string]$etiqueta) {
  $l = Con-Nombre $CT::Text $etiqueta | Select-Object -First 1
  if (-not $l) { return $null }
  $ly = $l.Current.BoundingRectangle.Y + $l.Current.BoundingRectangle.Height / 2
  $v = Todos $CT::Text | Where-Object { $_.Current.Name -match '^-?[\d,]*\.?\d+$' -and [math]::Abs(($_.Current.BoundingRectangle.Y + $_.Current.BoundingRectangle.Height / 2) - $ly) -lt 8 -and $_.Current.BoundingRectangle.X -gt $l.Current.BoundingRectangle.X } | Select-Object -First 1
  if ($v) { return Numero $v.Current.Name }
  return $null
}

# ================= flujo =================
try {
  Abrir-App
  Paso 'app abierta'
  Ir-A-MedicaLife
  Paso 'pantalla MedicaLife'
  $c = Combos
  $ed = Edits
  Vaciar-Tabla

  $radio = Con-Nombre $CT::RadioButton 'P*liza nueva'
  if ($radio.Count) { $radio[0].GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select(); Start-Sleep -Milliseconds 300 }
  foreach ($x in 'Conversi*n por PG', 'Conversi*n por endoso*', 'Campa*a GMM') { Casilla $x $false }

  # Residencia: estado y municipio (la tarifa cambia por zona).
  $estados = Opciones $c.estado
  $buscado = Normalizar $datos.estado
  $estado = $estados | Where-Object { (Normalizar $_) -eq $buscado } | Select-Object -First 1
  if (-not $estado) { $estado = $estados | Where-Object { (Normalizar $_).StartsWith($buscado) } | Select-Object -First 1 }
  if (-not $estado) { Fallar "La app de MetLife no tiene el estado «$($datos.estado)»." }
  if (-not (Elegir $c.estado $estado)) { Fallar "No se pudo elegir el estado «$estado» en la app de MetLife." }
  Start-Sleep -Milliseconds 800
  # Los nombres de la app vienen cortos («Tlaquepaque») y a veces con una letra perdida («Tonal », «Berrioz bal»).
  $munis = @(Opciones $c.municipio | Where-Object { $_ })
  $mb = Normalizar $datos.municipio
  $muni = $munis | Where-Object { (Normalizar $_) -eq $mb } | Select-Object -First 1
  if (-not $muni) { $muni = $munis | Where-Object { $n = Normalizar $_; $n.StartsWith($mb) -or $mb.StartsWith($n) } | Select-Object -First 1 }
  if (-not $muni) { $muni = $munis | Where-Object { $n = Normalizar $_; $n.Length -ge 6 -and $mb.EndsWith(" $n") } | Select-Object -First 1 }
  if (-not $muni) { $uno = $mb.Split(' ')[0]; if ($uno.Length -ge 6) { $muni = $munis | Where-Object { (Normalizar $_).Split(' ')[0] -eq $uno } | Select-Object -First 1 } }
  if (-not $muni) {
    $muni = $munis | Where-Object { (Normalizar $_) -match '^(RESTO|OTROS|TODOS)' } | Select-Object -First 1
    if ($muni -and (Normalizar $muni) -ne 'TODOS') { $avisos.Add("Zona MetLife: $estado, $muni (no tiene aparte «$($datos.municipio)»).") }
  }
  if (-not $muni -and (Valor $c.municipio) -eq 'Todos') { $muni = 'Todos' }
  if (-not $muni) { Fallar "La app de MetLife no tiene la zona de «$($datos.municipio)», $estado." }
  if (-not (Elegir $c.municipio $muni)) { Fallar "No se pudo elegir el municipio «$muni» en la app de MetLife." }

  Paso 'zona'
  # Plan.
  $planes = Opciones $c.plan
  $plan = $planes | Where-Object { (Normalizar $_) -eq (Normalizar $datos.plan) } | Select-Object -First 1
  if (-not $plan) { Fallar "La app de MetLife no tiene el plan «$($datos.plan)»." }
  if (-not (Elegir $c.plan $plan)) { Fallar "No se pudo elegir el plan «$plan»." }
  Start-Sleep -Milliseconds 600
  $c = Combos # Internacional agrega una lista

  # Suma asegurada (en UMAM): la de equivalencia en pesos más cercana a lo pedido.
  $sumas = Opciones $c.suma
  $equiv = { Junto-A 'Equivalente a*' }
  if ($datos.sumaPesos) {
    $uno = $sumas | Select-Object -First 1
    [void](Elegir $c.suma $uno)
    $porUmam = (& $equiv) / (Numero $uno)
    if (-not ($porUmam -gt 0)) {
      $tx = Todos $CT::Text | Where-Object { $_.Current.Name -match '^\$[\d,]+$' } | Select-Object -First 1
      if ($tx) { $porUmam = (Numero $tx.Current.Name) / (Numero $uno) }
    }
    if (-not ($porUmam -gt 0)) { Fallar 'La app de MetLife no mostró la equivalencia en pesos de la suma asegurada.' }
    $suma = $sumas | Sort-Object { [math]::Abs((Numero $_) * $porUmam - [double]$datos.sumaPesos) } | Select-Object -First 1
  } else {
    $suma = $sumas | Where-Object { (Numero $_) -eq 1000 } | Select-Object -First 1
  }
  if (-not $suma -or -not (Elegir $c.suma $suma)) { Fallar 'No se pudo elegir la suma asegurada en la app de MetLife.' }
  Start-Sleep -Milliseconds 600
  $sumaEquiv = $null
  $txEq = Todos $CT::Text | Where-Object { $_.Current.Name -match '^\$[\d,]+$' } | Select-Object -First 1
  if ($txEq) { $sumaEquiv = Numero $txEq.Current.Name }

  Paso 'plan y suma'
  # Deducible y coaseguro: exactos o los más cercanos. Siempre se fijan: «Borrar datos» conserva los del cliente anterior.
  # Sin pedir uno, los de fábrica de la app: $25,000 y 10 %.
  $pd = if ($datos.deducible) { [double]$datos.deducible } else { 25000 }
  $ded = Mas-Cercana (Opciones $c.deducible) $pd
  if (-not $ded -or -not (Elegir $c.deducible $ded)) { Fallar 'No se pudo elegir el deducible en la app de MetLife.' }
  if (-not $datos.deducible) { $avisos.Add("No se pidió deducible: va con $ded.") }
  elseif ((Numero $ded) -ne $pd) { $avisos.Add("MetLife no tiene deducible de `$$('{0:N0}' -f $pd); se cotizó con $ded.") }
  $pc = if ($null -ne $datos.coaseguro) { [double]$datos.coaseguro } else { 10 }
  $co = Mas-Cercana (Opciones $c.coaseguro) $pc
  if (-not $co -or -not (Elegir $c.coaseguro $co)) { Fallar 'No se pudo elegir el coaseguro en la app de MetLife.' }
  if ((Numero $co) -ne $pc) { $avisos.Add("MetLife no tiene coaseguro de $pc %; se cotizó con $co.") }
  if ($c.dedExtranjero) {
    $de = Opciones $c.dedExtranjero | Sort-Object { Numero $_ } | Select-Object -First 1 # el más bajo, como viene de fábrica
    if (-not $de -or -not (Elegir $c.dedExtranjero $de)) { Fallar 'No se pudo elegir el deducible del extranjero en la app de MetLife.' }
    $avisos.Add("Deducible en el extranjero: $de.")
  }
  Paso 'deducible y coaseguro'

  # Coberturas opcionales: solo las pedidas.
  $pedidas = @($datos.adicionales)
  foreach ($n in 'MetDental Plus', 'Visi*n', 'Emergencia en el extranjero', 'Enf. catastr*fica en extranjero', 'Reducci*n de deducible', 'Protecci*n Garantizada', 'Estudiantes en el extranjero') {
    $quiero = [bool]($pedidas | Where-Object { $_ -like $n })
    Casilla $n $quiero
  }
  $c = Combos
  foreach ($x in @($c.tabulador, '0 %'), @($c.ultimos, 'Excluida'), @($c.renta, 'Excluida')) {
    if (-not (Elegir $x[0] $x[1])) { Fallar "No se pudo dejar en «$($x[1])» una cobertura opcional de la app de MetLife." }
  }
  if ($datos.muerteAccidental) {
    $ops = Opciones $c.muerte
    $m = Mas-Cercana ($ops | Where-Object { $_ -ne 'Excluida' }) ([double]$datos.muerteAccidental)
    if (-not $m -or -not (Elegir $c.muerte $m)) { Fallar 'No se pudo elegir la muerte accidental en la app de MetLife.' }
  } elseif (-not (Elegir $c.muerte 'Excluida')) { Fallar 'No se pudo quitar la muerte accidental en la app de MetLife.' }

  Paso 'coberturas'
  # Contratante y solicitantes.
  if ($datos.contratante) { Escribir $ed.contratante ([string]$datos.contratante).Substring(0, [math]::Min(60, ([string]$datos.contratante).Length)) }
  $agregar = (Con-Nombre $CT::Button 'Agregar')[0]
  foreach ($s in @($datos.solicitantes)) {
    $ed = Edits
    Escribir $ed.nombre ([string]$s.nombre)
    $sx = if ($s.sexo -eq 'F') { 'Femenino' } else { 'Masculino' }
    (Con-Nombre $CT::RadioButton $sx)[0].GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select()
    Escribir $ed.edad ([string]$s.edad)
    $c = Combos
    if (-not (Elegir $c.parentesco ([string]$s.parentesco))) { Fallar "No se pudo poner el parentesco «$($s.parentesco)» en la app de MetLife." }
    $antes = (Filas).Count
    Clic $agregar
    Start-Sleep -Milliseconds 600
    $msg = Cerrar-Avisos
    if ((Filas).Count -le $antes) {
      $t = if ($msg.Count) { $msg -join ' / ' } else { 'no se agregó' }
      Fallar "La app de MetLife no aceptó a «$($s.nombre)» ($($s.parentesco), $($s.edad) años): $t."
    }
  }

  Paso 'solicitantes'
  # Forma de pago (sin «TC»: pago directo). Se lee el total de cada una y al final queda la pedida.
  $c = Combos
  $formas = [ordered]@{ CONTADO = 'Anual'; SEMESTRAL = 'Semestral'; TRIMESTRAL = 'Trimestral'; MENSUAL = 'Mensual' }
  $pedida = if ($formas.Contains([string]$datos.formaPago)) { [string]$datos.formaPago } else { 'CONTADO' }
  $otras = @()
  foreach ($k in $formas.Keys) {
    if ($k -eq $pedida) { continue }
    if (Elegir $c.forma $formas[$k]) { Start-Sleep -Milliseconds 500; $t = Junto-A 'Prima total'; if ($t) { $otras += @{ formaPago = $k; primaTotal = $t } } }
  }
  if (-not (Elegir $c.forma $formas[$pedida])) { Fallar "No se pudo poner la forma de pago «$($formas[$pedida])»." }
  Start-Sleep -Milliseconds 800

  # Lectura del resultado.
  $leidas = Filas
  $personas = @(foreach ($f in $leidas) { @{ nombre = $f.nombre; parentesco = $f.parentesco; edad = $f.edad; sexo = $f.sexo; prima = $f.prima } })
  $primas = @{
    neta = Junto-A 'Prima Neta'; recargo = Junto-A 'Recargo Forma de Pago'; derecho = Junto-A 'Derecho de p*liza'
    subtotal = Junto-A 'Subtotal'; iva = Junto-A 'IVA*'; total = Junto-A 'Prima total'
  }
  if (-not $primas.total) { Fallar 'La app de MetLife no mostró la prima total.' }
  $c = Combos
  $valores = @{
    estado = Valor $c.estado; municipio = Valor $c.municipio; plan = Valor $c.plan; suma = Valor $c.suma; sumaPesos = $sumaEquiv
    deducible = Valor $c.deducible; coaseguro = Valor $c.coaseguro; formaPago = Valor $c.forma; muerte = Valor $c.muerte
    adicionales = @(Todos $CT::CheckBox | Where-Object { $_.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Current.ToggleState -eq 'On' } | ForEach-Object { $_.Current.Name })
  }
  # Nada debe haber cambiado solo por elegir otra cosa después: sería el precio de otra cotización.
  foreach ($x in @('estado', $estado), @('municipio', $muni), @('plan', $plan), @('suma', $suma), @('deducible', $ded), @('coaseguro', $co)) {
    if ($valores[$x[0]] -ne $x[1]) { Fallar "La app de MetLife cambió sola $($x[0]): quedó «$($valores[$x[0]])» y se eligió «$($x[1])»." }
  }
  if ($personas.Count -ne @($datos.solicitantes).Count) { Fallar "La app de MetLife quedó con $($personas.Count) personas y se pidieron $(@($datos.solicitantes).Count)." }

  Paso 'leido'
  # PDF: «Ver cotización» reescribe %USERPROFILE%\MedicaLife.pdf.
  $archivo = Join-Path $env:USERPROFILE 'MedicaLife.pdf'
  $antes = if (Test-Path $archivo) { (Get-Item $archivo).LastWriteTimeUtc } else { [datetime]::MinValue }
  Clic (Con-Nombre $CT::Button 'Ver cotizaci*')[0]
  $listo = $false
  for ($i = 0; $i -lt 40 -and -not $listo; $i++) {
    Start-Sleep -Milliseconds 500
    if ((Test-Path $archivo) -and (Get-Item $archivo).LastWriteTimeUtc -gt $antes) {
      $t1 = (Get-Item $archivo).Length; Start-Sleep -Milliseconds 700; $listo = ((Get-Item $archivo).Length -eq $t1 -and $t1 -gt 100)
    }
  }
  $msg = Cerrar-Avisos
  $pdf = $null
  if ($listo -and $datos.pdf) { Copy-Item $archivo $datos.pdf -Force; $pdf = [string]$datos.pdf }
  elseif (-not $listo) { $avisos.Add('La app de MetLife no generó el PDF (si quedó abierto en Acrobat, ciérralo)' + $(if ($msg.Count) { ": $($msg -join ' / ')" } else { '.' })) }

  Terminar @{ ok = $true; avisos = $avisos; valores = $valores; personas = $personas; primas = $primas; otras = $otras; pdf = $pdf }
} catch {
  Fallar ("La app de MetLife falló: " + $_.Exception.Message)
}
