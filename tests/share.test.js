import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const root='https://hexclouds.com/'
const file=name=>readFileSync(new URL('../public/'+name,import.meta.url))
const head=file('index.html').toString().split('</head>')[0]
const meta=Object.fromEntries(Array.from(
  head.matchAll(/<meta (?:property|name)="([^"]+)" content="([^"]+)"/g),m=>[m[1],m[2]]
))

test('the canonical page and its social previews work without JavaScript',()=>{
  const title=head.match(/<title>(.*?)<\/title>/)[1]
  const canonical=head.match(/<link rel="canonical" href="([^"]+)"/)[1]
  assert.equal(canonical,root)
  assert.equal(meta['og:url'],root)
  assert.equal(meta['twitter:card'],'summary_large_image')
  assert.equal(meta['robots'],'max-image-preview:large')
  for(const format of ['og','twitter']){
    assert.equal(meta[format+':title'],title)
    assert.equal(meta[format+':description'],meta.description)
    const path=format==='og'?'hexclouds.png':'hexclouds-x.png'
    const image=new URL(meta[format+':image'])
    assert.equal(image.origin+image.pathname,root+path)
    assert.ok(meta[format+':image:alt'].length>0)
  }
  assert.equal(meta['og:image:type'],'image/png')
  assert.equal(+meta['og:image:width'],1200)
  assert.equal(+meta['og:image:height'],630)
  const page=JSON.parse(head.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)[1])
  assert.equal(page.isPartOf.name,title)
  assert.equal(page.isPartOf.url,root)
  assert.equal(page.url,root)
  assert.equal(page.primaryImageOfPage,meta['og:image'])
  assert.equal(page.thumbnailUrl,meta.thumbnail)
  assert.equal(new URL(page.thumbnailUrl).pathname,'/hexclouds-square.png')
  assert.equal(new URL(page.thumbnailUrl).origin,new URL(root).origin)
  assert.ok(file('robots.txt').toString().includes('Sitemap: '+root+'sitemap.xml'))
  assert.ok(file('sitemap.xml').toString().includes('<loc>'+canonical+'</loc>'))
})

test('shared art is a lightweight PNG without camera metadata',()=>{
  for(const [name,w,h] of [['hexclouds.png',1200,630],['hexclouds-x.png',1200,600],['hexclouds-square.png',800,800]]){
    const data=file(name)
    assert.equal(data.toString('hex',0,8),'89504e470d0a1a0a')
    assert.deepEqual([data.readUInt32BE(16),data.readUInt32BE(20)],[w,h])
    assert.ok(data.length<200*1024)
    for(let offset=8;offset<data.length;offset+=12+data.readUInt32BE(offset)){
      assert.ok(!['eXIf','tEXt','iTXt','zTXt'].includes(data.toString('ascii',offset+4,offset+8)))
    }
  }
})
