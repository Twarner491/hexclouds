// Smooth at detector resolution, then interpolate the same field for
// pointer hits and the contour. Avoid blurring the underlying photograph.
export function coverage({w,h,mask}) {
  const input=Float32Array.from(mask,m=>m ? 1 : 0)
  const temp=new Float32Array(mask.length)
  const field=new Float32Array(mask.length)
  // A separable five-tap binomial kernel suppresses isolated specks and
  // preserves broad openings. Detector pixels are centered on half-steps.
  for(let i=2;i<mask.length-2;i++) {
    temp[i]=(input[i-2]+4*input[i-1]+6*input[i]+4*input[i+1]+input[i+2])/16
  }
  for(let i=2*w;i<mask.length-2*w;i++) {
    field[i]=(temp[i-2*w]+4*temp[i-w]+6*temp[i]+4*temp[i+w]+temp[i+2*w])/16
  }
  return field
}

const threshold=.54
function density(map,x,y) {
  const left=Math.floor(x), top=Math.floor(y)
  if(left<0 || top<0 || left>=map.w-1 || top>=map.h-1) return 0
  const i=top*map.w+left, next=i+map.w, a=x-left, b=y-top, v=map.field
  return ((1-a)*v[i]+a*v[i+1])*(1-b)+((1-a)*v[next]+a*v[next+1])*b
}

export function inside(map,u,v) {
  return density(map,u*map.w-.5,v*map.h-.5)>=threshold
}

// Draw at roughly a CSS pixel per sample on a laptop. Feather the veil
// over a few pixels, with a narrow pale contour at the selection boundary.
export function highlight(map,context) {
  const {w,h}=map, scale=5
  const image=context.createImageData(w*scale,h*scale)
  const rgba=image.data
  let i=0
  for(let y=0;y<h*scale;y++) {
    for(let x=0;x<w*scale;x++) {
      const d=density(map,(x+.5)/scale-.5,(y+.5)/scale-.5)-threshold
      if(d>=.11) { i+=4; continue }
      const edge=Math.max(0,1-Math.abs(d)/.095)
      const shade=Math.max(0,Math.min(1,-d*4))*82
      const tint=edge*184
      const alpha=shade+tint
      const level=alpha ? 230*tint/alpha : 0
      rgba[i++]=20+level
      rgba[i++]=24+level
      rgba[i++]=40+level
      rgba[i++]=alpha
    }
  }
  return image
}
