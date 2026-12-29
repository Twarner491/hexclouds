// Optional artwork export. Neither the site nor the release build loads Skia.
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { cloudLetters } from '../public/print.js'

const {createCanvas,GlobalFonts}=createRequire(import.meta.url)('@napi-rs/canvas')
const asset=file=>new URL('../public/'+file,import.meta.url)
for (const [name,file] of [['Jet','jetbrains-mono'],['Crimson','crimson-pro']]) {
  if (!GlobalFonts.registerFromPath(fileURLToPath(asset(file+'-regular.woff2')),name)) {
    throw Error('Missing font '+name)
  }
}

function cloud(ctx,x,y,w,h,cols) {
  ctx.font=(w/cols/.6)+'px Jet'
  ctx.textAlign='center'
  ctx.textBaseline='middle'
  ctx.lineWidth=.5
  // Freeze the same instant for both formats. Set fewer, larger characters
  // for the square so the silhouette survives a small thumbnail.
  for (const cell of cloudLetters(3,w,h,cols)) {
    ctx.globalAlpha=cell.alpha
    ctx.fillStyle=ctx.strokeStyle=cell.ink
    ctx.fillText(cell.glyph,x+cell.x,y+cell.y)
    ctx.strokeText(cell.glyph,x+cell.x,y+cell.y)
  }
  ctx.globalAlpha=1
}

function ruler(ctx) {
  ctx.fillStyle='#6a6e76'
  ctx.font='18px Jet'
  ctx.textAlign='right'
  ctx.fillText('km',83,47)
  for(let i=0;i<=60;i++) {
    const y=565-i*8
    const labeled=i%10===0
    ctx.fillStyle=labeled?'#92959b':'#d9dadb'
    ctx.fillRect(96,y-1,labeled?23:i%5===0?14:8,2)
    if (labeled) {
      ctx.fillStyle='#6a6e76'
      ctx.fillText(String(i/5),83,y)
    }
  }
}

function render(w,h,draw) {
  const big=createCanvas(w*2,h*2),ctx=big.getContext('2d')
  ctx.scale(2,2)
  ctx.fillStyle='#fff'
  ctx.fillRect(0,0,w,h)
  draw(ctx)
  const out=createCanvas(w,h),output=out.getContext('2d')
  output.imageSmoothingQuality='high'
  output.drawImage(big,0,0,w,h)
  return execFileSync('pngquant',['--strip','--nofs','--quality=90-100','-'],{
    input:out.toBuffer('image/png')
  })
}

const wide=render(1200,630,ctx=>{
  cloud(ctx,178,66,866,390,99)
  ctx.fillStyle='#202124'
  ctx.font='84px Crimson'
  ctx.letterSpacing='-2.94px'
  ctx.fillText('hexclouds',600,520)
  ctx.letterSpacing='0px'
  ruler(ctx)
})
const square=render(800,800,ctx=>cloud(ctx,52,161,696,450,74))
writeFileSync(asset('hexclouds.png'),wide)
writeFileSync(asset('hexclouds-square.png'),square)
