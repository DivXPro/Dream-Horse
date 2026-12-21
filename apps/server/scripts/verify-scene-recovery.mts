// Test a real project against a temporary server. Never opens the application DB.
import { text } from 'node:stream/consumers'
import { strict as assert } from 'node:assert'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { staticTargets, createRemoteScene, submitRemotePosition } from '@dreamloom/script-core/p3'
import { buildServer } from '../src/server.js'
import { registerDrama } from '../src/tenancy.js'
import { createLocalObjectStorage } from '../src/storage/local.js'

const input = process.argv[2]
if (!input) throw new Error('Pass a DreamBird project JSON path or - for stdin')
const state = JSON.parse(input === '-' ? await text(process.stdin) : await readFile(input, 'utf8'))
const [target] = staticTargets(state)
assert.ok(target, 'Expected at least one static target')
const dir = await mkdtemp(join(tmpdir(), 'scene-recovery-'))
const open = () => buildServer({dbPath:join(dir,'test.db'),assetStorage:createLocalObjectStorage(join(dir,'assets'))})
let app: Awaited<ReturnType<typeof open>> | undefined
try {
  app = await open()
  await registerDrama(app.db, 'demo')
  const url = '/api/dramas/demo/scenes3d'
  const create = await app.inject({method:'POST',url,payload:{name:'P3'}})
  assert.equal(create.statusCode,201)
  const path = url + '/' + create.json().scene.id
  const seed = await app.inject({method:'PUT',url:path,payload:{name:'P3',state,expectedRevision:1}})
  assert.equal(seed.statusCode,200)
  const toggle = await app.inject({method:'POST',url:path+'/collaboration',headers:{'if-match':'"2"'},payload:{enabled:true}})
  assert.equal(toggle.statusCode,200)
  let origin = await app.listen({host:'127.0.0.1',port:0})
  const keys: string[] = []
  let drop = true
  const client = createRemoteScene({
    url:path,initial:{state,revision:3},pollMs:0,
    isBusy:()=>false,onChange:()=>{},apply:()=>{},
    fetch:async (endpoint,init)=>{
      const result = await fetch(origin+endpoint,init)
      if (init?.method==='POST') {
        keys.push(new Headers(init.headers).get('Idempotency-Key')!)
        assert.equal(result.status,200)
        if(drop){
          drop=false
          await result.text()
          throw new Error('connection lost after save')
        }
      }
      return result
    },
  })
  await submitRemotePosition(client,{uid:target.uid,baseRevision:3,source:'target | position(2,1,0)'})
  assert.equal(client.status().phase,'offline')
  await app.close()
  app=await open()
  origin=await app.listen({host:'127.0.0.1',port:0})
  await client.retry()
  assert.equal(keys.length,2)
  assert.equal(keys[0],keys[1])
  assert.equal(client.status().revision,4)
  assert.deepEqual(client.status().targets[0]?.position,[2,1,0])
  const samples:number[]=[]
  let bytes=0
  for(let index=0;index<20;index++){
    const start=performance.now()
    await client.move(target.uid,[index,1,0],4+index)
    const text=await (await fetch(origin+path)).text()
    const snapshot=JSON.parse(text)
    assert.equal(snapshot.scene.revision,5+index)
    assert.equal(staticTargets(snapshot.scene.state)[0]?.position[0],index)
    samples.push(performance.now()-start)
    bytes=Buffer.byteLength(text)
  }
  client.close()
  samples.sort((a,b)=>a-b)
  console.log({stateBytes:Buffer.byteLength(JSON.stringify(state)),responseBytes:bytes,
    targets:staticTargets(state).length,samples:samples.length,medianMs:(samples[9]!+samples[10]!)/2,p95Ms:samples[18]})
} finally {
  await app?.close()
  await rm(dir,{recursive:true,force:true})
}
