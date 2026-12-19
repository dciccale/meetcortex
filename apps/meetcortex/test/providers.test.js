const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { catalog, listModels } = require('../lib/providers')
const { analyze } = require('../lib/notes')
const { command } = require('../lib/model')

test('Codex models expose only supported efforts and speed tiers', () => {
  const models = catalog('codex', [
    { model: 'hidden', hidden: true },
    {
      model: 'one',
      supportedReasoningEfforts: [{ reasoningEffort: 'high' }],
      serviceTiers: [{ id: 'priority' }],
    },
    { model: 'one' },
    { model: 'two' },
    { model: 'three', additionalSpeedTiers: ['fast'] },
  ])
  assert.deepEqual(
    models.map((m) => m.id),
    ['one', 'two', 'three'],
  )
  assert.deepEqual(models[0].efforts, ['high'])
  assert.deepEqual(
    models.map((m) => m.fast),
    [true, false, true],
  )
  assert.throws(() => listModels('unexpected'))
})

test('Claude aliases do not duplicate resolved names or imply unsupported controls', () => {
  const models = catalog('claude', [
    { value: 'default', resolvedModel: 'model-1' },
    {
      value: 'opus',
      resolvedModel: 'model-1',
      displayName: 'Opus',
      supportsFastMode: true,
      supportsEffort: true,
      supportedEffortLevels: ['max'],
    },
    { value: 'model-1' },
    { value: 'haiku', supportedEffortLevels: ['high'] },
  ])
  assert.deepEqual(
    models.map((m) => m.id),
    ['opus', 'haiku'],
  )
  assert.deepEqual(
    models.map((m) => m.efforts),
    [['max'], []],
  )
  assert.deepEqual(
    models.map((m) => m.fast),
    [true, false],
  )
})

test('provider preferences map to independent, restricted CLI requests', () => {
  const [codex, args] = command({ model: 'model-1', effort: 'xhigh', fast: false })
  assert.equal(codex, 'codex')
  assert.ok(args.includes('model_reasoning_effort="xhigh"'))
  assert.ok(args.includes('service_tier="default"'))
  assert.ok(command({})[1].includes('service_tier="priority"'))
  const [cli, flags] = command({ provider: 'claude', claude: { model: 'opus', effort: '', fast: true } })
  assert.equal(cli, 'claude')
  assert.equal(flags[flags.indexOf('--model') + 1], 'opus')
  assert.ok(!flags.includes('--effort'))
  assert.equal(flags[flags.indexOf('--tools') + 1], '')
  assert.equal(flags[flags.indexOf('--settings') + 1], '{"fastMode":true}')
  assert.ok(flags.includes('--strict-mcp-config') && flags.includes('--no-session-persistence'))
})

test('discovery pages through Codex and Claude notes keep only matching quotes', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-cli-'))
  const original = process.env.PATH
  process.env.PATH = dir
  t.after(() => {
    process.env.PATH = original
    fs.rmSync(dir, { force: true, recursive: true })
  })
  function stub(cli, body) {
    fs.writeFileSync(path.join(dir, cli), '#!' + process.execPath + '\n' + body, { mode: 0o700 })
  }
  stub(
    'codex',
    `
  const rl=require('node:readline').createInterface({input:process.stdin})
  rl.on('line',line=>{
    const {id,method,params}=JSON.parse(line)
    if(method==='initialize') console.log(JSON.stringify({id,result:{}}))
    if(method==='model/list'){
      const second=params.cursor==='more'
      console.log(JSON.stringify({id,result:{data:[{model:second?'second':'first'}],nextCursor:second?null:'more'}}))
    }
  })`,
  )
  const list = listModels('codex')
  assert.equal(list, listModels('codex'))
  assert.deepEqual(
    (await list).map((m) => m.id),
    ['first', 'second'],
  )
  await assert.rejects(listModels('claude'), /Could not start/)
  stub(
    'claude',
    `
    const rl=require('node:readline').createInterface({input:process.stdin})
    if(process.argv.includes('--input-format')){
      rl.once('line',line=>{
        const msg=JSON.parse(line)
        if(msg.request.subtype!=='initialize')process.exit(1)
        console.log(JSON.stringify({type:'control_response',response:{request_id:msg.request_id,response:{models:[{value:'sonnet'}]}}}))
      })
    } else {
      rl.on('close',()=>console.log(JSON.stringify({structured_output:{
        title:'Plan',summary:'Test',decisions:[],questions:[],followUp:'',
        actions:['true quote','invented'].map(quote=>({task:'Review',owner:'',due:'',quote}))
      }})))
    }
  `,
  )
  assert.equal((await listModels('claude'))[0].id, 'sonnet')
  const result = await analyze(
    { transcript: 'Mic | true quote' },
    { provider: 'claude', claude: { model: 'sonnet', effort: 'medium', fast: false } },
  )
  assert.deepEqual(
    result.actions.map((a) => a.quote),
    ['true quote', ''],
  )
})
