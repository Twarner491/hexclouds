const rad = Math.PI / 180

// Look for a narrow light-to-dark step with horizontal ripple texture
// immediately below it. A straight cloud bank or a smooth roofline alone
// is insufficient. Work only on a small, full-frame, upright RGBA preview.
export function detectHorizon({data, width:w, height:h}) {
  if (!Number.isInteger(w) || !Number.isInteger(h) || Math.min(w,h) < 120 ||
      Math.max(w,h) > 1024 || data?.length !== 4*w*h) return null
  const gray = new Uint8Array(w*h)
  for (let i=0; i<gray.length; i++) {
    if (data[4*i+3] !== 255) return null
    gray[i] = (54*data[4*i]+183*data[4*i+1]+19*data[4*i+2]) >> 8
  }
  function ripples(x,y) {
    let dx=0, dy=0
    for (let v=y+4; v<y+20; v++) for (let u=x-3; u<=x+3; u++) {
      const i=v*w+u
      dx+=Math.min(20,Math.abs(gray[i]-gray[i+1]))
      dy+=Math.min(20,Math.abs(gray[i]-gray[i+w]))
    }
    return dy > 1.5*7*16 && dy > 1.4*dx
  }
  const step=Math.max(2,Math.round(w/144))
  const edges=[]
  const row=new Float32Array(h)
  for (let x=4; x<w-4; x+=step) {
    for (let y=0; y<h; y++) {
      const i=y*w+x
      row[y]=(gray[i-2]+gray[i-1]+gray[i]+gray[i+1]+gray[i+2])/5
    }
    for (let y=Math.ceil(.2*h); y<h-20; y++) {
      const drop=row[y-1]-row[y]
      if (drop<5 || drop<row[y-2]-row[y-1] || drop<=row[y]-row[y+1] ||
          row[y-4]<75 || row[y+3]<35 || row[y-4]-row[y+3]<11) continue
      // A narrow dark stripe with bright sky underneath is not the sea.
      if ((row[y+13]+row[y+16]+row[y+19])/3>row[y-4]-4) continue
      // At dusk require a change toward cooler water. Reject further
      // steps within the warm part of a cloud or a uniform gray scene.
      const sky=4*((y-5)*w+x), sea=4*((y+4)*w+x)
      const warmth=data[sea]-data[sea+2]
      if (warmth>40 || data[sky]-data[sky+2]<warmth+4 || !ripples(x,y)) continue
      edges.push({x:x+.5-w/2,y})
      y+=3
    }
  }

  // Vote for a shallow line across separated strips of visible water.
  // Local maxima above are separated by at least four rows, so each
  // column contributes at most once to any three-row neighborhood.
  const minimum=.30*w/step
  if (edges.length<minimum) return null
  const votes=new Uint16Array(h)
  const peaks=new Uint16Array(h)
  let best=0, center, slope
  for (let k=-Math.floor(.15*w); k<=.15*w; k++) {
    votes.fill(0)
    for (const edge of edges) {
      const y=Math.round(edge.y-k*edge.x/w)
      if (y>=0 && y<h) votes[y]++
    }
    for (let y=1; y<h-1; y++) {
      const count=votes[y-1]+votes[y]+votes[y+1]
      if (count<minimum) continue
      peaks[y]=Math.max(peaks[y],count)
      if (count>best) { best=count; center=y; slope=k/w }
    }
  }
  if (!best || peaks.some((n,y)=>n>=.75*best && Math.abs(y-center)>5)) return null

  // Refine the winning line with least squares, then reject ragged or
  // localized edges. Return center height as a fraction and slope in px/px.
  const points=edges.filter(p=>Math.abs(p.y-center-slope*p.x)<=1.5)
  if (points.length<minimum || points.at(-1).x-points[0].x<.6*w) return null
  let sx=0, sy=0, xx=0, xy=0
  for (const {x,y} of points) { sx+=x; sy+=y; xx+=x*x; xy+=x*y }
  const n=points.length
  slope=(xy-sx*sy/n)/(xx-sx*sx/n)
  center=(sy-slope*sx)/n
  const error=points.reduce((v,p)=>v+(p.y-center-slope*p.x)**2,0)/n
  return error<=.8**2 ? {y:center/h,slope} : null
}

function sameFrame({focalDerived,focalAspect}, width, height) {
  if (focalAspect == null) return !focalDerived
  // Rotation and proportional resizing preserve the aspect ratio. Allow
  // one pixel of rounding. A different crop may also have a new center.
  return Number.isFinite(focalAspect) && focalAspect >= 1 &&
    Math.abs(Math.min(width,height) - Math.max(width,height)/focalAspect) <= 1
}

export function usableLens(info, width, height) {
  const {focal35} = info
  return Number.isFinite(focal35) && focal35 >= 12 && focal35 <= 2000 && sameFrame(info,width,height)
}

// Use the full, upright frame that the browser decoded. Its diagonal is
// unchanged by EXIF rotation. CSS cropping must already be undone for x,y.
// Assume a rectilinear lens and a centered optical axis. An edited crop
// cannot be calibrated from the original focal length alone.
// Estimated tilt errors in degrees: a sea horizon, a phone's own sensor,
// and a lens whose frame size was never recorded.
const horizonError = .5, sensorError = 1.5, frameError = 3

export function photoView(info, x, y) {
  const {width,height,focal35,elevation,bearing,horizon,pitch:cameraPitch} = info
  if (![width,height,x,y].every(Number.isFinite) ||
      width <= 0 || height <= 0 || x < 0 || x > width || y < 0 || y > height) return null
  const heading = Number.isFinite(bearing) && bearing >= 0 && bearing < 360 ? bearing : null
  const u = x - width/2, v = height/2 - y
  const manual=info.manualPitch && Number.isFinite(cameraPitch) && Math.abs(cameraPitch)<=90
  if (!horizon && !(manual && usableLens(info,width,height))) {
    // CameraElevationAngle describes the optical axis. Without measured
    // roll, projecting it to a point elsewhere in the image is ambiguous.
    if (Number.isFinite(cameraPitch) && Math.abs(cameraPitch) <= 90 && sameFrame(info,width,height) &&
        Math.abs(u) <= .5 && Math.abs(v) <= .5) {
      return { elevation:cameraPitch, bearing:heading, pitchOnly:true, ...(manual && {manual:true}), tiltError:manual?frameError:sensorError }
    }
    return info.gravity ? levelView(info,u,v,heading) : null
  }
  if (!usableLens(info,width,height) || (!manual && (!Number.isFinite(horizon.y) ||
      !Number.isFinite(horizon.slope) || horizon.y < 0 || horizon.y > 1))) return null

  const focal = focal35 * Math.hypot(width,height) / Math.hypot(36,24)
  const roll = manual ? 0 : -Math.atan(horizon.slope)
  const c = Math.cos(roll), s = Math.sin(roll)
  // The sea horizon dips below horizontal at an elevated viewpoint.
  // Without an altitude the visible horizon is the zero reference.
  const altitude = Number.isFinite(elevation) ? Math.max(0,elevation) : 0
  const dip = Math.acos(6371000 / (6371000 + altitude))
  const pitch = manual ? cameraPitch*rad : Math.atan2((horizon.y - .5) * height * c, focal) - dip
  // Compare two estimates of the optical axis, not the off-center ray.
  // A discrepancy over 5° is a conflict check, not an accuracy claim.
  if (Number.isFinite(cameraPitch) && Math.abs(cameraPitch - pitch/rad) > 5) return null
  const right = u*c + v*s
  const up = v*c - u*s
  const vertical = up*Math.cos(pitch) + focal*Math.sin(pitch)
  const forward = focal*Math.cos(pitch) - up*Math.sin(pitch)
  return {
    elevation: Math.atan2(vertical,Math.hypot(right,forward))/rad,
    bearing: heading == null ? null : (heading + Math.atan2(right,forward)/rad + 360) % 360,
    ...(manual && {manual:true}),
    tiltError: manual || info.focalAspect == null ? frameError : horizonError
  }
}

// Use the phone's own gravity reading when there is no sea horizon. u and v
// are pixels right of and above the center of the upright frame.
function levelView(info, u, v, heading) {
  const {width,height,focal35,gravity:[x,y,z]} = info
  if (!usableLens(info,width,height) || info.focalAspect == null) return null
  // World up on the screen is opposite to gravity. The saved rotation can be
  // stale, so snap to the nearer axis and drop a frame turned another way.
  const portrait = Math.abs(y) > Math.abs(x)
  if (Math.hypot(x,y) < .5 || portrait !== (height > width)) return null
  const sign = Math.sign(portrait ? -y : -x)
  const up = Math.abs(portrait ? y : x), right = sign*(portrait ? -x : y)
  const focal = focal35 * Math.hypot(width,height) / Math.hypot(36,24)
  const flat = Math.hypot(right,up)
  const elevation = Math.asin((u*right + v*up + focal*z)/Math.hypot(u,v,focal))/rad
  // Split the ray into parts along and across the horizontal heading.
  const across = (u*up - v*right)/flat
  const along = focal*flat - z*(u*right + v*up)/flat
  return {elevation, bearing: heading == null ? null : (heading + Math.atan2(across,along)/rad + 360) % 360,
    level:true, tiltError:sensorError}
}
