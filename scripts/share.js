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

function cloud(ctx,x,y,w,h,cols,stroke=.5) {
  ctx.font=(w/cols/.6)+'px Jet'
  ctx.textAlign='center'
  ctx.textBaseline='middle'
  ctx.lineWidth=stroke
  // Freeze the same instant for all three formats. Set fewer, larger characters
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

function render(w,h,draw,paper='#fff') {
  const big=createCanvas(w*2,h*2),ctx=big.getContext('2d')
  ctx.scale(2,2)
  ctx.fillStyle=paper
  ctx.fillRect(0,0,w,h)
  draw(ctx)
  const out=createCanvas(w,h),output=out.getContext('2d')
  output.imageSmoothingQuality='high'
  output.drawImage(big,0,0,w,h)
  return execFileSync('pngquant',['--strip','--nofs','--quality=90-100','-'],{
    input:out.toBuffer('image/png')
  })
}

function title(ctx,x,y,px) {
  ctx.fillStyle='#202124'
  ctx.font=px+'px Crimson'
  ctx.letterSpacing=(-px*.035)+'px'
  ctx.fillText('hexclouds',x,y)
  ctx.letterSpacing='0px'
}

// The original print, centered in each viewport. Only the white margins
// change for X. The cloud, title and scale keep their proportions.
function card(height) {
  return render(1200,height,ctx=>{
    ctx.translate(0,(height-630)/2)
    cloud(ctx,178,66,866,390,99)
    title(ctx,600,520,84)
    ruler(ctx)
  })
}

const square=render(800,800,ctx=>{
  cloud(ctx,53,129,694,410,55,694/55*.074)
  title(ctx,400,621,93)
},'#f9fafb')
writeFileSync(asset('hexclouds.png'),card(630))
writeFileSync(asset('hexclouds-x.png'),card(600))
writeFileSync(asset('hexclouds-square.png'),square)
