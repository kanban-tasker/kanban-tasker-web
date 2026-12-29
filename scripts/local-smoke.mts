import { chromium } from '@playwright/test'
import { strict as assert } from 'node:assert'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(process.argv[2] || '../kanban-tasker/.community')
const realm = JSON.parse(readFileSync(resolve(root, 'realm.json'), 'utf8').replace(/^\uFEFF/, ''))
assert.equal(realm.realm, 'boards')
const web = 'http://127.0.0.1:51472'
const api = 'http://127.0.0.1:51470'
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ serviceWorkers: 'block' })
  const blocked = new Set<string>()
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if ([web, api, 'http://127.0.0.1:51471', 'http://127.0.0.1:51474'].includes(url.origin))
      return route.continue()
    blocked.add(url.hostname)
    return route.abort()
  })
  // The packaged site has no TypeScript routes. Supply the test driver only
  // to this Playwright page, leaving the shipped browser bundle untouched.
  if (process.argv.includes('--static')) {
    const { build } = await import('vite')
    const output = await build({
      configFile: false,
      envDir: false,
      mode: 'development',
      build: {
        lib: {entry: resolve('src/services/kanbanApi.ts'), formats:['es']},
        write: false,
      },
    })
    if (!Array.isArray(output) && !('output' in output)) throw Error('Unexpected Vite watcher')
    const files = Array.isArray(output) ? output.flatMap(o => o.output) : output.output
    const entry = files.find(item => item.type === 'chunk' && item.isEntry)
    if (!entry || entry.type !== 'chunk' || files.length !== 1) throw Error('Expected a self-contained API driver')
    await page.route(web+'/src/services/kanbanApi.ts', route =>
      route.fulfill({contentType:'text/javascript', body:entry.code}))
  }
  const login = async (name: string) => {
    await page.goto(web)
    await page.getByRole('button', { name: /single sign-on/i }).click()
    await page.locator('#username').fill(name)
    assert.equal(new URL(page.url()).origin, 'http://127.0.0.1:51471')
    const account = realm.users.find((user: {username: string}) => user.username === name)
    await page.locator('#password').fill(account.credentials[0].value)
    const callback = page.waitForResponse(response => response.url().startsWith(api + '/signin-oidc?'))
    await page.locator('#kc-login').click()
    return (await callback).status()
  }
  assert.equal(await login('denied'), 403)
  await page.context().clearCookies()
  assert.equal(await login('owner'), 302)
  await page.getByText('Today',{exact:true}).first().waitFor()
  const capped = process.argv.includes('--capped')
  const demo = process.argv.includes('--demo')
  const result = await page.evaluate(async ({api,capped,demo}) => {
    const { KanbanApi, BrowserSessionAuthProvider } = await import('/src/services/kanbanApi.ts')
    const get = (path: string) => fetch(api+'/api/v1/'+path,{credentials:'include'}).then(r=>r.json())
    const session = await get('auth/browser/session')
    const client = new KanbanApi(new BrowserSessionAuthProvider(async (method): Promise<Record<string,string>> =>
      method === 'GET' ? {} : {'X-Kanban-Csrf':session.csrfToken},async()=>false),'community-smoke')
    const w = (await client.ensureDefaultWorkspace()).id
    const defaults = await Promise.all([client.ensureDefaultWorkspace(), client.ensureDefaultWorkspace()])
    if ((await client.getWorkspaces()).length !== 1 || defaults.some(x => x.id !== w)) throw Error('Inconsistent default')
    const ownerBoards = await fetch(api+'/api/v1/workspaces/'+w+'/boards?pageSize=50',{credentials:'include'})
    if (ownerBoards.status !== 200) throw Error('Expected owner board access')
    const overview = await get('billing/overview')
    if (overview.billingEnabled !== (capped || demo)) throw Error('Unexpected Billing capability')
    if (capped || demo) {
      const added: number[] = []
      if (demo) {
        if (overview.entitlements.features.max_workspaces !== 3) throw Error('Incorrect demo limit')
        for (let n = 0; n < 2; n++) added.push((await client.saveWorkspace({name:'Demo '+Date.now()})).id)
      }
      try {
        await client.saveWorkspace({name:'Over cap'})
        throw Error('Limit ignored')
      } catch (error) {
        if ((error as {status?:number}).status !== 402) throw error
      } finally {
        for (const id of added) await client.archiveWorkspace(id)
      }
    } else {
      const extra = await client.saveWorkspace({name:'Unmetered '+Date.now()})
      if ((await client.getWorkspaces()).length !== 2) throw Error('Unexpected workspace restriction')
      await client.archiveWorkspace(extra.id)
    }
    const features = overview.entitlements.features
    if (features.ai_assistant !== false || features.workspace_access !== true) throw Error('Incorrect policy')
    const board = await client.saveBoard({name:'Local smoke '+Date.now(),id:0}, w)
    const cols = await client.getColumns(board.id,w)
    const task = await client.saveTask({id:0,boardId:board.id,title:'Local smoke',priority:'High',
      category:cols[0]?.columnName ?? 'Open',positionKey:0,dueAt:new Date().toISOString()},w)
    await client.saveTask({...task,title:'Edited local smoke'},w)
    if ((await client.getTask(task.id,w)).title !== 'Edited local smoke') throw Error('Task update lost')
    const content = 'Local fixture'
    const file = new File([content],'fixture.txt',{type:'text/plain'})
    let attachmentId: number | undefined
    if (demo) {
      if (features['attachments.enabled'] !== false) throw Error('Unexpected attachment access')
    } else {
      const att = await client.uploadAttachment(task.id,file,crypto.randomUUID(),w)
      attachmentId = att.id
      const response = await client.downloadAttachment(task.id,att.id,w)
      if (await response.blob.text() !== content) throw Error('Download mismatch')
    }
    let job = await client.createWorkspaceExport(w)
    for(let i=0;i<60 && ['queued','processing'].includes(job.status);i++) {
      await new Promise(resolve=>setTimeout(resolve,1000))
      job=await client.getWorkspaceExport(job.id)
    }
    if(job.status !== 'completed') throw Error('Export failed')
    const link = await client.createWorkspaceExportDownloadLink(job.id)
    const zip = await fetch(link.url)
    if (!zip.ok) throw Error('Export download failed')
    const bytes = Array.from(new Uint8Array(await zip.arrayBuffer()))
    if (attachmentId !== undefined) await client.deleteAttachment(task.id,attachmentId,w)
    await client.deleteTask(task.id,w)
    await client.deleteBoard(board.id,w)
    return { bytes, workspaceId: w }
  },{api,capped,demo})
  assert.deepEqual(result.bytes.slice(0,4),[80,75,3,4])
  writeFileSync(resolve(root,'smoke.zip'),Buffer.from(result.bytes))
  await page.reload()
  await page.getByText('Today',{exact:true}).first().waitFor()
  await page.goto(web+'/account')
  if (capped || demo) await page.locator('#account-billing').waitFor()
  else {
    await page.getByText('Manage sign-in and workspace preferences.').waitFor()
    assert.equal(await page.locator('#account-billing').count(), 0)
    assert.doesNotMatch(await page.locator('body').innerText(), /subscribe|subscription|buy credits|view plans|free cloud|upgrade to personal|billing email/i)
  }
  if (demo) {
    const panel = page.locator('#account-billing')
    await panel.getByText('3 workspaces', {exact:true}).first().waitFor()
    assert.doesNotMatch(await panel.innerText(), /choosing personal|subscribe to personal|upgrade to personal|free cloud/i)
  }
  await page.getByRole('button', {name:'Send feedback', exact:true}).click()
  await page.getByRole('combobox', {name:/Category/}).click()
  await page.getByRole('option', {name:capped || demo ? 'Billing/account' : 'Account', exact:true}).waitFor()
  // Sign out through the client API before asking the second identity to sign in.
  const logout = async () => page.evaluate(async api => {
    const { KanbanApi } = await import('/src/services/kanbanApi.ts')
    const session = await fetch(api+'/api/v1/auth/browser/session',{credentials:'include'}).then(r=>r.json())
    await KanbanApi.logoutBrowserSession(session.csrfToken)
    return (await fetch(api+'/api/v1/workspaces',{credentials:'include'})).status
  }, api)
  assert.equal(await logout(), 401)
  await page.context().clearCookies()
  assert.equal(await login('member'), 302)
  await page.getByText('Today',{exact:true}).first().waitFor()
  const denials = await page.evaluate(async ({api,w}) => {
    const get = (path:string) => fetch(api+'/api/v1/'+path,{credentials:'include'}).then(r=>r.status)
    return Promise.all([get('admin/context'), get('workspaces/'+w+'/boards?pageSize=50')])
  },{api,w:result.workspaceId})
  assert.ok([401,403].includes(denials[0]), 'A workspace account must not grant admin access')
  assert.ok([403,404].includes(denials[1]), 'The second user must not see the owner’s boards')
  assert.equal(await logout(),401)
  assert.equal(blocked.size,0)
  console.log('Local login, denial, workspace policy, task, ZIP, cleanup and reload passed', demo ? 'demo cap' : 'attachment verified')
} finally {
  await browser.close()
}
