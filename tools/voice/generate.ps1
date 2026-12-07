# Speaks announcer lines with the built-in Windows voice into raw mono WAVs.
# Then run: node tools/voice/process.mjs <outDir> frontend/assets/voice
# usage: powershell -File tools/voice/generate.ps1 <outDir>
param([Parameter(Mandatory)] [string] $OutDir)
Add-Type -AssemblyName System.Speech
New-Item -ItemType Directory -Force $OutDir | Out-Null
# name = text. Countdown calls use strong emphasis. Keep each line one phrase:
# the voice pauses ~0.65 s at every comma or sentence break.
$lines = [ordered]@{
  "count-3"  = "Three!"
  "count-2"  = "Two!"
  "count-1"  = "One!"
  "count-go" = "Let the battle begin!"
}
$format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(22050,
  [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
foreach ($name in $lines.Keys) {
  $speech = New-Object System.Speech.Synthesis.SpeechSynthesizer
  $speech.SelectVoice("Microsoft David Desktop")
  $speech.SetOutputToWaveFile((Join-Path $OutDir "$name.wav"), $format)
  $prompt = New-Object System.Speech.Synthesis.PromptBuilder
  $style = New-Object System.Speech.Synthesis.PromptStyle
  $style.Emphasis = [System.Speech.Synthesis.PromptEmphasis]::Strong
  $prompt.StartStyle($style); $prompt.AppendText($lines[$name]); $prompt.EndStyle()
  $speech.Speak($prompt)
  $speech.Dispose()
}
