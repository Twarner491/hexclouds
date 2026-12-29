// Run from the project root, passing the published Japan/favs directory.
// Training inputs stay on disk in their original location. Only feature
// vectors and integer region labels are piped to the estimator.
import { spawn, execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { once } from 'node:events'
import { features, dimensions } from '../public/features.js'

const path = process.argv[2]
if (!path) throw new Error('Expected the path to the Japan/favs directory')
const data = JSON.parse(readFileSync('scripts/labels.json'))
const train = spawn('python3',['scripts/forest.py',String(dimensions)],{stdio:['pipe','inherit','inherit']})
for (const [file,classes] of Object.entries(data)) {
  const w=192,h=128
  const bytes = execFileSync('magick',[join(path,file),'-auto-orient','-colorspace','sRGB','-resize',w+'x'+h+'!','-depth','8','rgba:-'])
  if (bytes.length!==w*h*4) throw new Error(file)
  const input=features(bytes,w,h)
  const rows=[]
  for (const [label,regions] of classes.entries()) {
    for (const [x0,y0,x1,y1] of regions) {
      for(let y=y0;y<=y1;y+=2) for(let x=x0;x<=x1;x+=2) {
        const start=(y*w+x)*dimensions
        rows.push(label,...input.subarray(start,start+dimensions))
      }
    }
  }
  if (!train.stdin.write(Buffer.from(rows))) await once(train.stdin,'drain')
}
train.stdin.end()
const [exit]=await once(train,'exit')
process.exitCode=exit
