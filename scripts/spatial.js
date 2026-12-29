// node scripts/spatial.js
// Cross-validate reconstruction of model fields only. No measured cloud
// heights, photo metadata, model fits, network access or file writes.
import assert from 'node:assert/strict'
import { offshore } from '../public/offshore.js'
import { spatialField, separation } from '../public/spatial.js'

const sites = new Map(), folds = new Map()
for (const row of offshore) {
  const site = row.lat + ',' + row.lon
  assert.equal(row.profiles.length,2)
  const key = JSON.stringify(row.profiles.map(h => h.levels.map(l=>[l.p,l.z,l.cover])))
  if (sites.has(site)) {
    assert.equal(sites.get(site).key,key,'conflicting profiles at one location')
    continue
  }
  const target = {...row,key}
  sites.set(site,target)
  if (!folds.has(key)) folds.set(key,[])
  folds.get(key).push(target)
}

const metrics = () => ({weight:0, cover:0, coverSquared:0, height:0, heightSquared:0, disagreement:0})
function score(sum,truth,prediction,w) {
  const dc = truth.cover-prediction.cover, dz = truth.z-prediction.z
  sum.weight += w
  sum.cover += w*Math.abs(dc)
  sum.coverSquared += w*dc**2
  sum.height += w*Math.abs(dz)
  sum.heightSquared += w*dz**2
  sum.disagreement += w*Number((truth.cover>=10)!==(prediction.cover>=10))
}
function report(s) {
  return {
    coverMAE:s.cover/s.weight, coverRMSE:Math.sqrt(s.coverSquared/s.weight),
    heightMAE:s.height/s.weight, heightRMSE:Math.sqrt(s.heightSquared/s.weight),
    disagreementPercent:100*s.disagreement/s.weight
  }
}

const totals = [metrics(),metrics()], hours = [[metrics(),metrics()],[metrics(),metrics()]]
const sparse = metrics(), rawFour = metrics(), wins = {cover:0, height:0}
let attempted=0, paired=0
for (const [key,targets] of folds) {
  // Remove both hours of every alias before building either predictor.
  // All aliases in a holdout together have the weight of one location.
  const train = [...sites.values()].filter(row=>row.key!==key)
  const group = [metrics(),metrics()]
  for (const h of [0,1]) {
    const columns = train.map(row=>({lat:row.lat,lon:row.lon,...row.profiles[h]}))
    const fields = [spatialField(columns,1),spatialField(columns)]
    const two = spatialField(columns,2)
    for (const target of targets) {
      const {at,levels} = target.profiles[h]
      assert.ok(columns.every(c=>c.at===at))
      // Guard against a repeated single-hour vector with a different
      // two-hour signature leaking into the predictors.
      assert.ok(columns.every(c=>JSON.stringify(c.levels)!==JSON.stringify(levels)))
      // The browser requests at most four positions before alias removal.
      // Check sensitivity to that restriction and a two-column blend.
      const closest = [...columns].sort((a,b)=>separation(target,a)-separation(target,b))
      const four = spatialField(closest.slice(0,4))
      for (const truth of levels) {
        attempted++
        const values = fields.map(field=>field.sample(target,truth.p))
        if (values.includes(null)) continue
        paired++
        const weight=1/(targets.length*levels.length)
        score(sparse,truth,two.sample(target,truth.p),weight)
        score(rawFour,truth,four.sample(target,truth.p),weight)
        for (const [i,prediction] of values.entries()) {
          score(totals[i],truth,prediction,weight)
          score(hours[h][i],truth,prediction,weight)
          score(group[i],truth,prediction,weight)
        }
      }
    }
  }
  for (const k of Object.keys(wins)) if (group[1][k]<group[0][k]) wins[k]++
}
assert.ok(paired)
const results = pair => ({nearest:report(pair[0]), tapered:report(pair[1])})
console.log(JSON.stringify({
  rows:offshore.length, locations:sites.size, folds:folds.size, attempted, paired,
  overall:results(totals), byHour:hours.map(results), foldsWithLowerMAE:wins,
  twoNearestProfiles:report(sparse), fourNearestLocations:report(rawFour)
},null,2))
