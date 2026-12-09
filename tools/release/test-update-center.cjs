// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 polkovniksyaz
// Headless component tests. Native APIs are fixtures; no desktop client/installer runs.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const { chromium } = require(process.env.NOXTRAIL_PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '../../desktop');
const output = path.resolve(process.env.NOXTRAIL_TEST_OUTPUT || path.join(root, '../../artifacts/update-center/ui'));
fs.mkdirSync(output, { recursive: true });
const stem = `update-center-test-${process.pid}`, html = path.join(root, `${stem}.html`), tsx = path.join(root, `${stem}.tsx`);
assert(!fs.existsSync(html) && !fs.existsSync(tsx));
fs.writeFileSync(html, `<html><meta charset="utf-8"><div id="root"></div><script type="module" src="/${stem}.tsx"></script></html>`);
fs.writeFileSync(tsx, `import {createRoot} from 'react-dom/client';import {UpdateCenter} from './src/components/UpdateCenter';import {api} from './src/api';import './src/styles.css';import './src/profileWorkspace.css';
const test=(window as any).test;Object.assign(api,{updateCenter:async()=>structuredClone(test.state),updatePreferences:async(prefs:any,consent:boolean)=>{test.calls.push({prefs,consent});test.state.prefs=prefs;return structuredClone(test.state);},updateTick:async()=>structuredClone(test.state),updateCanNotify:async()=>test.canNotify,updateReleaseHistory:async()=>['0.1.1','0.1.0'],updateAction:async(action:string,version:string,confirmed:boolean)=>{test.calls.push({action,version,confirmed});if(action==='skip'||action==='later')test.state.notify=false;if(action==='exit')test.state.scheduled=true;if(action==='unschedule')test.state.scheduled=false;if(action==='rollback'){test.state.release.version=version;test.state.release.rollback=true;}return structuredClone(test.state);}});
createRoot(document.getElementById('root')!).render(<><main className="workspaceShell workspaceSettings" style={{overflow:'auto',height:'100vh',padding:24}}><UpdateCenter shell={{native:true,core_version:'158.0.8127.89'} as any} settings/></main>{location.search.includes('offer')&&<UpdateCenter shell={{native:true}as any}/>}</>);`);
let browser, server;
const errors = [], results = [];
async function pageFor(lang='ru', theme='dark', offer=false, canNotify=true) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(({lang,theme,canNotify}) => {
    localStorage.setItem('noxtrail.language',lang);document.addEventListener('DOMContentLoaded',()=>{document.documentElement.dataset.theme=theme;document.documentElement.dataset.motion='off';if(theme==='custom'){document.documentElement.style.setProperty('--surface','#202338');document.documentElement.style.setProperty('--bg','#151828');document.documentElement.style.setProperty('--accent','#b8a5ff');}});
    window.test={canNotify,calls:[],state:{current:'0.1.1-preview.1',prefs:{channel:'stable',auto_check:true,background_download:false,auto_install:false,notifications:true},migrated:true,release:{version:'0.1.2',channel:'stable',notes:'Обновлённый центр обновлений / Update Center\n• Независимые каналы\n• Подписанные обновления',date:'2026-12-08T12:00:00Z',size:15000000,critical:false,rollback:false},stage:'available',error:null,last_check:1796731200,history:[{version:'0.1.1-preview.1',channel:'stable',installed_at:1796731200,previous:null}],scheduled:false,notify:true,received:0,total:15000000,mbps:0,eta_seconds:null,ready:false}};
  },{lang,theme,canNotify});
  await page.goto(`http://127.0.0.1:5292/${stem}.html${offer?'?offer':''}`);
  await page.getByText(lang==='ru'?'Обновление ПО':'Software Update',{exact:true}).waitFor();return page;
}
(async()=>{try{
  server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5292','--strictPort'],{cwd:root,windowsHide:true,stdio:'ignore'});
  for(let n=0;n<100;n++){if(await fetch(`http://127.0.0.1:5292/${stem}.html`).then(r=>r.ok).catch(()=>false))break;await new Promise(r=>setTimeout(r,100));}
  browser=await chromium.launch({channel:'msedge',headless:true});
  for(const [lang,theme] of [['ru','dark'],['en','light'],['ru','custom']]){
    const page=await pageFor(lang,theme);assert.equal(await page.getByRole('checkbox').count(),4);
    for(let n=0;n<4;n++){const box=page.getByRole('checkbox').nth(n),before=await box.isChecked();await box.click();assert.equal(await box.isChecked(),!before);}
    await page.locator('.updateBeta button').click();await page.getByRole('option',{name:'Public Beta',exact:true}).click();
    await page.getByRole('button',{name:lang==='ru'?'Включить бета-обновления':'Enable beta updates',exact:true}).click();
    assert.equal(await page.evaluate(()=>window.test.state.prefs.channel),'beta');assert.equal(await page.evaluate(()=>window.test.calls.at(-1).consent),true);
    await page.locator('main').evaluate(el=>el.scrollTop=0);
    await page.screenshot({path:path.join(output,`${lang}-${theme}.png`),fullPage:true});
    assert(await page.locator('.updateCenter').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await page.setViewportSize({width:900,height:650});await page.evaluate(()=>{document.body.style.zoom='1.25';document.documentElement.style.setProperty('--ui-scale','1.25');});
    assert(await page.locator('.updateCenter').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    results.push(`${lang}/${theme}: four independent preferences, beta consent, no horizontal overflow at 125%`);await page.close();
  }
  let page=await pageFor('ru','dark',true,false);await page.waitForTimeout(600);assert.equal(await page.getByRole('dialog').count(),0);await page.close();results.push('No popup while profiles are active / native notification permission is false');
  page=await pageFor('ru','dark',true);await page.bringToFront();await page.getByRole('dialog').waitFor();assert.equal(await page.getByRole('dialog').getByRole('button').count(),4);
  await page.screenshot({path:path.join(output,'ru-update-offer.png')});await page.getByRole('button',{name:'Не напоминать об этой версии',exact:true}).click();await page.getByRole('dialog').waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>window.test.calls.at(-1).action),'skip');await page.getByRole('button',{name:'Обновить сейчас',exact:true}).click();assert.equal(await page.evaluate(()=>window.test.calls.at(-1).action),'install');results.push('Four offer actions, ignored version remains manually installable');
  await page.evaluate(()=>{window.test.state.notify=true;window.test.state.release.version='0.1.3';});await page.getByRole('dialog').waitFor();await page.getByRole('dialog').getByRole('button',{name:'Напомнить позже',exact:true}).click();await page.getByRole('dialog').waitFor({state:'hidden'});
  await page.evaluate(()=>window.test.state.notify=true);await page.getByRole('dialog').waitFor();await page.getByRole('dialog').getByRole('button',{name:'Обновить при выходе',exact:true}).click();assert.equal(await page.evaluate(()=>window.test.calls.at(-1).action),'exit');results.push('New version and expired reminder can notify again in the same session; update on quit queues');
  await page.evaluate(()=>{window.test.state.notify=false;window.test.state.scheduled=false;window.test.state.current='0.1.2';});
  await page.locator('.updateHistory').last().locator('summary').click();await page.getByRole('button',{name:'Загрузить список версий'}).click();await page.getByRole('combobox',{name:'Предыдущая версия',exact:true}).click();await page.getByRole('option',{name:'0.1.1',exact:true}).click();await page.getByRole('button',{name:'Выбрать для отката',exact:true}).click();await page.getByRole('button',{name:'Копия готова, выбрать версию',exact:true}).click();assert.equal(await page.evaluate(()=>window.test.calls.at(-1).confirmed),true);results.push('Rollback requires explicit backup confirmation');
  await page.evaluate(()=>{window.test.state.stage='downloading';window.test.state.received=7500000;window.test.state.mbps=24;window.test.state.eta_seconds=3;});await page.locator('.updateCenter').getByText('24.0 Мбит/с',{exact:true}).waitFor();assert(await page.getByRole('progressbar').getAttribute('value'));results.push('Download progress, speed, bytes and ETA render');
  await page.close();
  page=await pageFor('ru','dark');await page.evaluate(()=>{window.test.state.preview_installation_blocked=true;window.test.state.stage='preview';window.test.state.installation_paused=true;window.test.state.error=null;});
  await page.getByText('Тестовый режим — установка отключена',{exact:true}).waitFor();assert(await page.getByRole('button',{name:'Обновить сейчас',exact:true}).isDisabled());assert(await page.getByRole('button',{name:'Обновить при выходе',exact:true}).isDisabled());assert(await page.getByRole('button',{name:'Загрузить обновление',exact:true}).isEnabled());assert.equal(await page.getByText('Ошибка обновления',{exact:true}).count(),0);
  const checkButton=page.getByRole('button',{name:'Проверить наличие обновлений',exact:true});await checkButton.screenshot({path:path.join(output,'check-button-fixed.png')});
  await page.locator('main').evaluate(el=>el.scrollTop=0);await page.screenshot({path:path.join(output,'preview-mode-fixed.png')});
  results.push('Preview restriction is localized information, not an update failure; check/download remain available, installation controls disabled');
  await page.close();
  for(const lang of ['ru','en']) {
    page=await pageFor(lang,'dark');
    await page.evaluate(()=>{window.test.state.stage='preparing';});
    await page.getByText(lang==='ru'?'Подготовка к установке…':'Preparing installation…',{exact:true}).waitFor();
    assert(await page.getByRole('button',{name:lang==='ru'?'Проверить наличие обновлений':'Check for updates',exact:true}).isDisabled());
    await page.evaluate(()=>{window.test.state.stage='error';window.test.state.installation_paused=true;window.test.state.error='A Noxtrail file is still in use. Close other Noxtrail copies and MCP clients, then retry. The installer has not been started.';});
    const alert=page.getByRole('alert');await alert.waitFor();
    assert((await alert.innerText()).includes(lang==='ru'?'Установщик не запускался.':'The installer has not been started.'));
    assert((await alert.innerText()).includes(lang==='ru'?'Windows ещё удерживает':'Windows is still holding'));
    assert(await page.getByRole('button',{name:lang==='ru'?'Обновить сейчас':'Update now',exact:true}).isEnabled());
    await page.screenshot({path:path.join(output,`file-locked-${lang}.png`)});
    await page.evaluate(()=>{window.test.state.error='A Noxtrail file cannot be replaced. Check the installation folder permissions and retry. The installer has not been started.';});
    await page.getByRole('alert').filter({hasText:lang==='ru'?'Проверьте права на папку':'Check the installation folder permissions'}).waitFor();
    results.push(`${lang}: preparation disables actions; persistent busy/access errors are localized; manual retry remains available`);
    await page.close();
  }
  assert.deepEqual(errors,[]);fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({results,errors,native:'mocked',desktopClientLaunched:false},null,2));console.log(JSON.stringify({passed:results.length,results,errors},null,2));
}finally{await browser?.close();server?.kill();for(const f of [html,tsx])if(fs.existsSync(f))fs.unlinkSync(f);}})().catch(e=>{console.error(e);process.exitCode=1;});
