import { packager } from '@electron/packager'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import sessions from '../lib/sessions.js'

const require = createRequire(import.meta.url)

execFileSync('swift', ['scripts/Icon.swift'])
execFileSync('iconutil', ['-c', 'icns', 'out/MeetCortex.iconset'])
const dir = 'out/bundle'
rmSync(dir, { recursive: true, force: true })
mkdirSync(dir)
for (const name of [
  'main.js',
  'preload.js',
  'lib',
  'renderer',
  'package.json',
  'out/meeting-audio',
  'out/ui.js',
  'out/ui.css',
]) {
  cpSync(name, path.join(dir, name), { recursive: true })
}
// This is a private local build. Keep sessions, preferences and models outside the app.
writeFileSync(path.join(dir, 'local.json'), JSON.stringify({ home: sessions.ROOT }))
const [output] = await packager({
  dir,
  name: 'MeetCortex',
  platform: 'darwin',
  arch: process.arch,
  out: 'release',
  electronVersion: require('electron/package.json').version,
  icon: 'out/MeetCortex.icns',
  appBundleId: 'com.dciccale.meetcortex',
  overwrite: true,
  asar: false,
  prune: false,
  extendInfo: {
    NSMicrophoneUsageDescription: 'Transcribe your voice during meetings using local Whisper.',
    NSAudioCaptureUsageDescription: 'Transcribe the other side of a meeting using audio playing on your Mac.',
    LSMinimumSystemVersion: '14.4',
  },
})
const app = path.join(output, 'MeetCortex.app')
execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' })
console.log(app)
