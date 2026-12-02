import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const mediaDirectory = new URL('./public/media/', import.meta.url)
mkdirSync(mediaDirectory, { recursive: true })

const clips = [
  {
    filename: 'call.webm',
    input: [
      '-i', fileURLToPath(new URL('./public/call-still.jpg', import.meta.url)),
      '-vf', "zoompan=z='1+0.00025*on':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=150:s=1280x720:fps=25",
    ],
  },
  {
    filename: 'intro.webm',
    input: ['-f', 'lavfi', '-i', 'gradients=s=640x360:r=25:d=5:c0=0x191d35:c1=0x566dad:x0=0:y0=0:x1=640:y1=360:speed=0.08'],
  },
  {
    filename: 'hall.webm',
    input: ['-f', 'lavfi', '-i', 'gradients=s=640x360:r=25:d=2:c0=0x112c2d:c1=0x487b69:x0=0:y0=0:x1=640:y1=360:speed=0.08'],
  },
]

for (const { filename, input } of clips) {
  execFileSync('ffmpeg', [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
    ...input,
    '-c:v', 'libvpx', '-pix_fmt', 'yuv420p', '-b:v', '350k', '-an',
    fileURLToPath(new URL(filename, mediaDirectory)),
  ], { stdio: 'inherit' })
}
