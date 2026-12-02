import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const mediaDirectory = new URL('./public/media/', import.meta.url)
mkdirSync(mediaDirectory, { recursive: true })

const clips = [
  { filename: 'intro.webm', duration: 5, colors: ['0x191d35', '0x566dad'] },
  { filename: 'hall.webm', duration: 2, colors: ['0x112c2d', '0x487b69'] },
]

for (const { filename, duration, colors } of clips) {
  const source = `gradients=s=640x360:r=25:d=${duration}:c0=${colors[0]}:c1=${colors[1]}:x0=0:y0=0:x1=640:y1=360:speed=0.08`
  execFileSync('ffmpeg', [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', source,
    '-c:v', 'libvpx', '-pix_fmt', 'yuv420p', '-b:v', '350k', '-an',
    fileURLToPath(new URL(filename, mediaDirectory)),
  ], { stdio: 'inherit' })
}
