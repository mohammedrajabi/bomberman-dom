# Speaks the announcer lines in lines.json with the built-in Windows voice into
# raw mono WAVs. Then give them the announcer sound:
#   node tools/voice/process.mjs <outDir> frontend/assets/voice
# Lines marked "style": "mentor" (tut-*) are Master Lin's; speak them into
# their own folder and process that with the mentor style:
#   node tools/voice/process.mjs <outDir> frontend/assets/voice mentor
# usage: powershell -File tools/voice/generate.ps1 <outDir> [name ...]
# Keep each line short. The voice pauses about 0.65 s at every comma or
# sentence break, so one phrase sounds tighter than two.
param([Parameter(Mandatory)] [string] $OutDir, [string[]] $Only)
Add-Type -AssemblyName System.Speech
New-Item -ItemType Directory -Force $OutDir | Out-Null
$lines = Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot "lines.json") | ConvertFrom-Json
$format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(22050,
  [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
foreach ($entry in $lines.PSObject.Properties) {
  if ($Only -and $Only -notcontains $entry.Name) { continue }
  $speech = New-Object System.Speech.Synthesis.SpeechSynthesizer
  $speech.SelectVoice("Microsoft David Desktop")
  if ($entry.Value.rate) { $speech.Rate = [int]$entry.Value.rate } # Narration runs faster; the pitch drop slows it again.
  $speech.SetOutputToWaveFile((Join-Path $OutDir "$($entry.Name).wav"), $format)
  $prompt = New-Object System.Speech.Synthesis.PromptBuilder
  $style = New-Object System.Speech.Synthesis.PromptStyle
  $emphasis = if ($entry.Value.emphasis) { $entry.Value.emphasis } else { "Moderate" }
  $style.Emphasis = [System.Speech.Synthesis.PromptEmphasis]::$emphasis
  $prompt.StartStyle($style); $prompt.AppendText($entry.Value.text); $prompt.EndStyle()
  $speech.Speak($prompt)
  $speech.Dispose()
}
