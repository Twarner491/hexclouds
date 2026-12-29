import test from 'node:test'
import assert from 'node:assert/strict'
import { frameTime, Attitudes, cameraFix } from '../public/capture.js'

test('frame time removes latency from UTC and discards stale frames',()=>{
  const clock=3200,utc=Date.UTC(2026,10,15,1,18,14)
  assert.deepEqual(frameTime({captureTime:2893.5,presentationTime:3105},clock,utc),
    {clock:2893.5,time:utc-306.5,captured:true})
  assert.deepEqual(frameTime({captureTime:utc,presentationTime:3105},clock,utc),
    {clock:3105,time:utc-95,captured:false})
  assert.deepEqual(frameTime(undefined,clock,utc),{clock,time:utc,captured:false})
  assert.equal(frameTime({captureTime:2000,presentationTime:3105},clock,utc),null)
})

test('camera takes the viewing direction at capture, including across north',()=>{
  const angles=new Attitudes()
  angles.record({timeStamp:2500,beta:120,gamma:0,alpha:1,absolute:true},false,2600)
  angles.record({timeStamp:2700,beta:130,gamma:0,alpha:359,absolute:true},false,2730)
  const view=angles.at(2600)
  assert.ok(Math.abs(view.elevation-35)<1e-7)
  assert.equal(view.bearing,0)
  assert.equal(angles.at(1000),null)
  assert.equal(angles.at(3250),null)
  angles.record({timeStamp:2800,beta:150,gamma:10,absolute:false},false,2810)
  assert.equal(angles.at(2800).bearing,1)
  angles.record({timeStamp:3000,beta:150,gamma:10,absolute:false},false,3010)
  assert.equal(angles.at(3000).bearing,null)
  angles.clear()
  assert.equal(angles.at(3000),null)
})

test('camera fixes require recent valid coordinates and preserve reported uncertainty',()=>{
  const coords={latitude:37.8,longitude:-122.5,altitude:20,accuracy:6,altitudeAccuracy:13}
  assert.deepEqual(cameraFix({coords,timestamp:30000},31000),
    {lat:37.8,lon:-122.5,elevation:20,accuracy:6,vertical:13,at:30000})
  assert.equal(cameraFix({coords,timestamp:10000},31000),null)
  assert.equal(cameraFix({coords,timestamp:50000},31000),null)
  assert.equal(cameraFix({coords:{...coords,latitude:91}},31000),null)
  assert.equal(cameraFix({coords:{...coords,altitude:null}},31000).vertical,null)
})
