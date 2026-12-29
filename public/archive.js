import { humid } from './underside.js'
import { cells } from './air.js'
import { photoWeather, interpolate } from './photo.js'
import { offshore } from './offshore.js'

// The second forecast covers photos from about here. One that fails to load
// is worth asking for again.
const checked=Date.UTC(2024,2,1)

// One per image. Cached columns are only used in the hour they describe.
// Match the exact forecast nodes in cells().
export class PhotoArchive {
  constructor(info, update, cache=offshore) {
    this.info=info
    this.update=update
    this.controller=new AbortController()
    this.hour=Math.floor(info.time/3600000)*3600
    this.bundled=cache.filter(row=>row.hour===this.hour)
    this.entries=new Map()
    this.key=''
  }

  find(cell) {
    const id=cell.lat+','+cell.lon
    if (!this.entries.has(id)) {
      const row=this.bundled.find(row=>row.lat===cell.lat && row.lon===cell.lon)
      const data=row && interpolate(row.profiles,row,this.info.time)
      this.entries.set(id,{cell,data,retry:0})
    }
    return this.entries.get(id)
  }

  // A palette scan must never change the active sightline, cancel the
  // user's pending lookup, or fetch a new forecast for each pixel.
  cached(view) {
    const profiles=cells(this.info,view).map(cell=>this.find(cell).data)
    return profiles.every(Boolean) ? profiles : null
  }

  // Only a deliberate palette open can fill gaps outside the active ray.
  // Complete the least expensive views first with a small per-photo budget.
  async fillPalette(views) {
    if(this.controller.signal.aborted || this.info.time<Date.UTC(2021,2,23))return false
    const groups=views.map(view=>cells(this.info,view).map(p=>this.find(p))
      .filter(r=>!r.data && !r.pending && !this.active?.includes(r)))
    const rows=new Set()
    this.remaining??=5
    for(const group of groups.sort((a,b)=>a.length-b.length)){
      if(group.some(r=>r.retry>Date.now()))continue
      const needed=new Set([...rows,...group])
      if(needed.size<=this.remaining)for(const r of group)rows.add(r)
    }
    if(!rows.size)return false
    this.remaining-=rows.size
    await this.fetch([...rows])
    return !this.controller.signal.aborted
  }

  lookup(view,dragging) {
    if(this.info.time<Date.UTC(2021,2,23))view=null
    if (!view) {
      clearTimeout(this.timer)
      this.key=''
      this.active=[]
      this.loading=false
      return {profiles:[],complete:false}
    }
    const points=cells(this.info,view)
    const key=points.map(p=>p.lat+','+p.lon).join('/')
    if(key!==this.key) {
      clearTimeout(this.timer)
      this.key=key
      this.active=points.map(p=>this.find(p))
    }
    // Retry a transient failure on a later interaction, or once on its own
    // after a minute. Never in a loop.
    const now=Date.now()
    const waiting=this.active.filter(row=>(!row.data || row.unchecked) && !row.pending && row.retry<=now)
    if (waiting.length) {
      clearTimeout(this.timer)
      if (dragging) this.timer=setTimeout(()=>this.fetch(waiting),250)
      else this.fetch(waiting)
    }
    const profiles=[...new Set(this.active.map(row=>row.data).filter(Boolean))]
    this.loading=waiting.length>0 || this.active.some(row=>row.pending)
    return {profiles,complete:this.active.every(row=>row.data)}
  }

  async fetch(rows) {
    const {signal}=this.controller
    if (signal.aborted) return
    await Promise.all(rows.map(async row=>{
      if (row.pending || (row.data && !row.unchecked)) return
      row.pending=true
      try {
        const weather=await photoWeather({...row.cell,time:this.info.time},signal)
        row.data=weather.profiles[0] ?? row.data
        row.unchecked=!row.unchecked && Boolean(row.data) && this.info.time>checked &&
          !humid(row.data.levels)
      } finally {
        row.pending=false
        if (!row.data || row.unchecked) {
          row.retry=Date.now()+60_000
          if (!row.again && !signal.aborted) {
            row.again=setTimeout(this.update,60_100)
          }
        }
        // Publish available columns even if another request is still slow.
        // Coalesce cells completed together into one image resample.
        if (!signal.aborted && this.active?.includes(row) && !this.queued) {
          this.queued=true
          queueMicrotask(()=>{
            this.queued=false
            if (!signal.aborted && this.active.includes(row)) this.update()
          })
        }
      }
    }))
  }

  close() {
    this.controller.abort()
    clearTimeout(this.timer)
    for(const row of this.entries.values())clearTimeout(row.again)
  }
}
