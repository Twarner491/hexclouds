const rad = Math.PI / 180
const radius = 35 // km

export function separation(a, b) {
  const hav = Math.sin((a.lat-b.lat)*rad/2) ** 2 +
    Math.cos(a.lat*rad) * Math.cos(b.lat*rad) * Math.sin((a.lon-b.lon)*rad/2) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(Math.min(1,Math.max(0,hav))))
}

// Neighboring rounded positions can resolve to the very same model
// column. Count its nearest occurrence once instead of multiplying its
// influence by the number of aliases. Never blend across pressure levels.
export function spatialField(profiles, limit = 4) {
  const locations = new Set(), groups = new Map(), heights = new Map()
  for (const profile of profiles) {
    const key = profile.lat + ',' + profile.lon
    if (locations.has(key)) continue
    locations.add(key)
    const signature = JSON.stringify(profile.levels.map(l => [l.p,l.z,l.cover]))
    let group = groups.get(signature)
    if (!group) {
      group = { sites:[], levels:new Map() }
      groups.set(signature,group)
      for (const level of profile.levels) {
        group.levels.set(level.p,level)
        if (!heights.has(level.p)) heights.set(level.p,[])
        heights.get(level.p).push(level.z)
      }
    }
    group.sites.push(profile)
  }

  function sample(point,p) {
    const nearby = []
    for (const {sites,levels} of groups.values()) {
      let d = Infinity
      for (const site of sites) d = Math.min(d,separation(point,site))
      if (d <= radius) nearby.push({d,levels})
    }
    nearby.sort((a,b)=>a.d-b.d)
    if (!nearby[0]?.levels.has(p)) return null
    // Exact coincidence and a single nearby column retain the original
    // values. The compact inverse-square weight tapers to zero at 35 km.
    if (nearby[0].d < 1e-9 || nearby[0].d === radius || limit === 1 || nearby.length === 1) {
      const {z,cover} = nearby[0].levels.get(p)
      return {p, z, cover}
    }
    const anchor = nearby[0].levels.get(p)
    let total=0, z=0, cover=0
    for (const {d,levels} of nearby.slice(0,limit)) {
      const level = levels.get(p)
      if (!level || d >= radius) continue
      const weight = (1/d - 1/radius)**2
      total += weight
      // Preserve identical values exactly.
      cover += weight*(level.cover-anchor.cover)
      z += weight*(level.z-anchor.z)
    }
    return {p, z:anchor.z+z/total, cover:anchor.cover+cover/total}
  }

  // The ground projection depends on the height being sampled. Iterate
  // from the mean height at each pressure until they agree within 1 cm.
  // Means are only starting values, never returned as forecast samples.
  function* along(project) {
    for (const [p,values] of heights) {
      let z = values.reduce((sum,x)=>sum+x,0)/values.length
      for (let i=0;i<6;i++) {
        const point = project(z)
        const level = sample(point,p)
        if (!level) break
        if (Math.abs(z-level.z) <= .01) {
          yield {...level,point}
          break
        }
        z = level.z
      }
    }
  }
  return {sample,along}
}
