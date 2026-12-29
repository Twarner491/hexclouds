import assert from 'node:assert/strict'
import test from 'node:test'
import { detectHorizon, photoView, usableLens } from '../public/view.js'

function near(actual, expected, tolerance=1e-8) {
  assert.ok(Math.abs(actual-expected)<tolerance, `${actual} is not close to ${expected}`)
}

// A warm sky, a cooler sea with short ripples, and optional obstructions.
// Only synthetic RGBA pixels are required for these tests.
function scene({width=480,height=360, center=.49,slope=-.015, obstruction=()=>false,
                wave=(x,y)=>6*Math.sin(1.5*y+.05*x), rows=Infinity,
                bend=()=>0, second=null}={}) {
  const data=new Uint8ClampedArray(width*height*4)
  for (let x=0; x<width; x++) {
    const boundary=Math.round(center*height+slope*(x+.5-width/2)+bend(x))
    for (let y=0; y<height; y++) {
      const q=wave(x,y)
      const water=(y>=boundary && y<boundary+rows) || (second!=null && y>=second*height)
      const rgb=obstruction(x/width,y/height) ? [22,20,23] :
        water ? [126+q,133+q,138+q] : [194,155,141]
      data.set([...rgb,255],(y*width+x)*4)
    }
  }
  return {data,width,height}
}

test('a partly obscured horizon can be fitted from separated stretches of open water', () => {
  const fit=detectHorizon(scene({obstruction:x=>(x>.13 && x<.32) || (x>.45 && x<.79)}))
  near(fit.y,.49,.002)
  near(fit.slope,-.015,.001)
})

test('a low portrait horizon retains its slope and normalized center height', () => {
  const fit=detectHorizon(scene({width:531,height:640,center:.92,slope:.035}))
  near(fit.y,.92,.001)
  near(fit.slope,.035,.001)
})

test('clear sky, a narrow cloud band, a flat ledge and an irregular skyline give no horizon', () => {
  for (const options of [{center:2}, {rows:5}, {rows:12}, {wave:()=>0}, {wave:x=>8*Math.sin(x)},
    {bend:x=>15*Math.sin(x*.085)}, {obstruction:x=>x<.6}]) {
    assert.equal(detectHorizon(scene(options)),null)
  }
})

test('competing water-like edges, transparent pixels and undersized frames are rejected', () => {
  assert.equal(detectHorizon(scene({rows:45,second:.76})),null)
  const input=scene()
  input.data[3]=0
  assert.equal(detectHorizon(input),null)
  assert.equal(detectHorizon({...input,data:input.data.slice(30)}),null)
  assert.equal(detectHorizon(scene({width:100,height:80})),null)
})

const frame={width:360,height:240,focal35:36,bearing:355,horizon:{y:.5,slope:0}}

test('full-frame rays use diagonal equivalence and wrap bearings through north', () => {
  assert.deepEqual(photoView(frame,180,120),{elevation:0,bearing:355,tiltError:3})
  near(photoView(frame,360,120).bearing,21.565051177)
  near(photoView(frame,180,0).elevation,18.434948823)
  near(photoView({...frame,width:240,height:360},120,0).elevation,26.565051177)
  assert.deepEqual(photoView({...frame,width:720,height:480},600,120),photoView(frame,300,60))
})

test('roll levels the horizon across the frame and observer height supplies dip', () => {
  const horizon={y:.6,slope:-.06}
  for (const x of [0,90,180,360]) {
    near(photoView({...frame,horizon},x,144-.06*(x-180)).elevation,0)
  }
  near(photoView({...frame,elevation:20},180,120).elevation,
    -Math.acos(6371000/6371020)*180/Math.PI)
})

test('a missing compass preserves tilt, but missing calibration gives no pixel ray', () => {
  const tilted=photoView({...frame,bearing:null},240,30)
  assert.ok(tilted.elevation>0)
  assert.equal(tilted.bearing,null)
  for (const invalid of [{focal35:null},{focal35:0},{focal35:65535},{horizon:null},
    {horizon:{y:1.1,slope:0}},{horizon:{y:.5}},{width:0}]) {
    assert.equal(photoView({...frame,...invalid},0,0),null)
  }
  assert.equal(photoView(frame,361,240),null)
})

test('a camera elevation without a horizon applies to the axis only and needs no assumed lens or roll', () => {
  const camera={width:361,height:241,bearing:123,pitch:12.5}
  const axis={elevation:12.5,bearing:123,pitchOnly:true,tiltError:1.5}
  assert.deepEqual(photoView(camera,180,120),axis)
  assert.deepEqual(photoView(camera,180.5,120.5),axis)
  assert.equal(photoView(camera,179,120),null)
  assert.equal(photoView({...camera,pitch:91},180,120),null)
  assert.deepEqual(photoView({...camera,bearing:null},180,120),{...axis,bearing:null})
  assert.deepEqual(photoView({...frame,pitch:1},180,120),photoView(frame,180,120))
})

test('explicit and derived lenses survive a proportional resize and rotation but not a new crop', () => {
  for (const lens of [{focalDerived:true},{}]) {
    const tagged={...frame,...lens,focalAspect:1.5}
    const known={...photoView(frame,180,120),tiltError:.5}
    assert.deepEqual(photoView(tagged,180,120),known)
    assert.deepEqual(photoView({...tagged,width:120,height:180},60,90),known)
    assert.equal(usableLens(tagged,240,240),false)
    assert.equal(photoView({...tagged,width:240},120,120),null)
    assert.equal(photoView({...tagged,width:240,horizon:null,pitch:12},120,120),null)
  }
  assert.equal(usableLens(frame,240,240),true)
  assert.equal(usableLens({...frame,focalDerived:true},240,240),false)
})

test('contradictory horizon and EXIF elevation suppress all projected rays', () => {
  const conflict={...frame,pitch:-20,horizon:{y:.9,slope:0}}
  assert.equal(photoView(conflict,180,120),null)
  assert.equal(photoView(conflict,120,25),null)
  // The selected cloud can be far from the axis even when the two agree.
  assert.deepEqual(photoView({...frame,pitch:0},180,0),photoView(frame,180,0))
})

test('gravity gives the same ray as a level horizon in either orientation, and rejects a turned frame', () => {
  const rad=Math.PI/180
  for (const [width,height] of [[4032,3024],[3024,4032]]) for (const pitch of [-4,0,12]) for (const roll of [-7,0,5]) {
    const focal=26*Math.hypot(width,height)/Math.hypot(36,24)
    // World up in the image: right, up and into the scene.
    const right=-Math.cos(pitch*rad)*Math.sin(roll*rad), up=Math.cos(pitch*rad)*Math.cos(roll*rad), z=Math.sin(pitch*rad)
    const info={width,height,focal35:26,focalAspect:4/3,bearing:350,elevation:0}
    const horizon={y:.5+z*focal/up/height,slope:right/up}
    if (horizon.y>1) continue
    const gravity=height>width ? [-right,-up,z] : [-up,right,z]
    const a=photoView({...info,horizon},.8*width,.3*height), b=photoView({...info,gravity},.8*width,.3*height)
    near(a.elevation,b.elevation)
    near(a.bearing,b.bearing)
    assert.equal(b.level,true)
    assert.equal(photoView({...info,gravity,width:height,height:width},100,100),null)
    assert.equal(photoView({...info,gravity,focalAspect:undefined},100,100),null)
  }
})
