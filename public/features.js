// Pixel descriptors for the three-way forest (cloud, clear sky, foreground).
// Integral images keep wide-window statistics independent of window size.
export const dimensions = 25

export function features(rgba,w,h) {
  const stride=w+1
  const n=w*h
  const luma=new Uint8Array(n)
  const smooth=new Float32Array(n)
  const sums=Array.from({length:6},()=>new Float64Array(stride*(h+1)))
  for (let i=0; i<n; i++) {
    luma[i]=(54*rgba[4*i]+183*rgba[4*i+1]+19*rgba[4*i+2])>>8
  }
  // Curvature is high at hard contours, lower at soft cloud transitions.
  for (let i=0; i<n; i++) {
    const x=i%w
    const neighbors=luma[x?i-1:i]+luma[x===w-1?i:i+1]+luma[i<w?i:i-w]+luma[i>=n-w?i:i+w]
    smooth[i]=Math.abs(luma[i]-neighbors*.25)
  }
  for (let y=0; y<h; y++) {
    const row=new Float64Array(6)
    for (let x=0; x<w; x++) {
      const i=x+y*w, k=x+1+(y+1)*stride
      row[0]+=luma[i]
      row[1]+=luma[i]*luma[i]
      row[2]+=smooth[i]
      row[3]+=smooth[i]>9 ? 1 : 0
      row[4]+=rgba[4*i]-rgba[4*i+2]
      row[5]+=2*rgba[4*i+1]-rgba[4*i]-rgba[4*i+2]
      for (let c=0; c<6; c++) sums[c][k]=sums[c][k-stride]+row[c]
    }
  }
  let a,b,c,d,area
  function box(left,top,right,bottom) {
    const x1=Math.max(0,left),x2=Math.min(w,right+1)
    const y1=Math.max(0,top),y2=Math.min(h,bottom+1)
    area=(x2-x1)*(y2-y1)
    a=x1+y1*stride; b=x2+y1*stride; c=x1+y2*stride; d=x2+y2*stride
  }
  function mean(channel) {
    const s=sums[channel]
    return (s[d]+s[a]-s[b]-s[c])/area
  }
  const out=new Uint8ClampedArray(dimensions*n)
  let t=0
  for (let y=0; y<h; y++) {
    for (let x=0; x<w; x++) {
      const i=x+y*w, r=rgba[i*4],g=rgba[i*4+1],blue=rgba[i*4+2]
      out[t++]=luma[i]
      out[t++]=128+r-blue
      out[t++]=128+2*g-r-blue
      out[t++]=255*y/h
      for (const radius of [2,7,20]) {
        box(x-radius,y-radius,x+radius,y+radius)
        const avg=mean(0)
        out[t++]=4*Math.sqrt(Math.max(0,mean(1)-avg*avg))
        out[t++]=mean(2)*16
        out[t++]=mean(3)*400
        out[t++]=128+luma[i]-avg
        out[t++]=128+mean(4)
        out[t++]=128+mean(5)
      }
      box(x-6,0,x+6,y)
      out[t++]=mean(2)*16
      out[t++]=128+luma[i]-mean(0)
      out[t++]=128+r-blue-mean(4)
    }
  }
  return out
}
