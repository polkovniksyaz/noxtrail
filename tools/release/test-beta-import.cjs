// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 polkovniksyaz
// Native APIs are fixtures. No installed app, source sessions or passwords used.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process');const {chromium}=require(process.env.NOXTRAIL_PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(__dirname,'../../desktop'),out=process.env.NOXTRAIL_TEST_OUTPUT;
assert(out);fs.mkdirSync(out,{recursive:true});const stem='beta-fixture-'+process.pid;
const html=path.join(root,stem+'.html'),tsx=path.join(root,stem+'.tsx');
fs.writeFileSync(html,`<html><meta charset="utf-8"><div id="root"></div><script type="module" src="/${stem}.tsx"></script></html>`);
fs.writeFileSync(tsx,`import {createRoot} from 'react-dom/client';import {DonutImport} from './src/components/DonutImport';import {AppPasswordSettings} from './src/components/AppLock';import {useAppearance} from './src/theme';import {api} from './src/api';import './src/styles.css';import './src/profileWorkspace.css';const t=(window as any).test;Object.assign(api,{donutPreview:async()=>t.preview,donutDetail:async()=>({proxy_line:null,warning:null}),donutCookies:async()=>({imported:1,skipped:1}),personas:async()=>[{id:'fixture-windows',os:'Windows 11',weight:1}],createProject:async(name:string,origin:string)=>{t.calls.push({kind:'group',name,origin});return{id:'new-group'};},saveProfile:async(value:any,origin:string)=>{t.calls.push({kind:'profile',value,origin});return{id:'new-profile'};},donutCopy:async()=>{t.calls.push({kind:'copy'});return{files:3,bytes:100,cookies_skipped:1};}});function Review(){useAppearance();return location.search.includes('password')?<div className="workspaceShell" style={{display:'block',height:'auto',minHeight:'100vh',padding:20}}><section className="workspaceSettings" style={{height:'auto',overflow:'visible',maxWidth:900,margin:'0 auto'}}><AppPasswordSettings/></section></div>:<DonutImport projectId={null} onDone={()=>{t.done=true}} onClose={()=>{}}/>;}createRoot(document.getElementById('root')!).render(<Review/>);`);
let browser,server;const errors=[],results=[];
async function pageFor(lang,password=false,options={}){
 const page=await browser.newPage({viewport:{width:options.width??1100,height:900}});page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(({lang,password,options})=>{
  localStorage.setItem('noxtrail.language',lang);localStorage.setItem('noxtrail.appearance',JSON.stringify({theme:options.theme??'dark',palette:'tokyo',scale:options.scale??100,animations:false,customPalettes:[]}));
  window.test={calls:[],done:false,storage:{enabled:false,active:false,phase:null,driver_installed:true,runtime_ready:true,restart_required:false},preview:{root:'X:/private-fixture/DonutBrowser',groups:[{id:'g',name:'Example folder'}],settings:{theme:'light',language:'en'},warnings:[],profiles:[{id:'one',name:'Example session',group_id:'g',tags:['test'],notes:'fixture',os:'windows',has_data:true,password_protected:false,source_running:false,has_proxy:false,start_urls:['https://example.test/']},{id:'locked',name:'Running fixture',group_id:null,tags:[],notes:'',os:'windows',has_data:true,password_protected:false,source_running:true,has_proxy:false,start_urls:[]}]}};
  if(password)window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'}},invoke:async(command,args)=>{
   const t=window.test;if(options.fresh)t.storage={...t.storage,runtime_ready:false,driver_installed:false};if(command==='app_lock_status')return{enabled:!options.fresh,locked:false};if(command==='storage_status')return structuredClone(t.storage);
   if(command==='storage_enable'){t.calls.push({kind:command,password:args.password});t.storage={...t.storage,enabled:true,phase:'enable',restart_required:true};return structuredClone(t.storage);}
   if(command==='plugin:window|set_theme')return;
   throw Error('Unexpected fixture command '+command);
  }};
 },{lang,password,options});
 await page.goto(`http://127.0.0.1:5293/${stem}.html${password?'?password':''}`);return page;
}
(async()=>{try{
 server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5293','--strictPort'],{cwd:root,windowsHide:true,stdio:'ignore'});
 for(let i=0;i<100;i++){if(await fetch(`http://127.0.0.1:5293/${stem}.html`).then(r=>r.ok).catch(()=>false))break;await new Promise(r=>setTimeout(r,100));}
 browser=await chromium.launch({channel:'msedge',headless:true});
 for(const lang of ['ru','en']){
  let p=await pageFor(lang);await p.getByRole('button',{name:lang==='ru'?'Найти сессии':'Find sessions'}).click();
  const running=p.locator('label').filter({hasText:'Running fixture'}).getByRole('checkbox');assert(await running.isDisabled());
  await p.getByRole('button',{name:lang==='ru'?'Импортировать 1':'Import 1',exact:true}).click();
  await p.waitForFunction(()=>window.test.done);const calls=await p.evaluate(()=>window.test.calls);
  assert.equal(calls.filter(c=>c.kind==='profile').length,1);assert.equal(calls.find(c=>c.kind==='profile').origin,'local');assert.equal(calls.find(c=>c.kind==='profile').value.name,'Example session');assert.equal(calls.find(c=>c.kind==='group').origin,'local');assert.equal(calls.filter(c=>c.kind==='copy').length,1);
  await p.getByText(lang==='ru'?/Неподдерживаемые зашифрованные cookies/:/Unsupported encrypted cookies/).waitFor();await p.screenshot({path:path.join(out,`import-${lang}.png`)});results.push(`${lang}: selected local session/group import, running source blocked, foreign secret warning`);await p.close();
  p=await pageFor(lang,true);const button=p.getByRole('button',{name:lang==='ru'?'Включить шифрование с текущим паролем':'Enable encryption with the current password',exact:true});await button.waitFor();assert(await button.isDisabled());
  await p.getByLabel(lang==='ru'?'Текущий пароль':'Current password',{exact:true}).fill('fixture-password');await button.click();await p.getByText(lang==='ru'?'Нужен перезапуск для завершения изменения шифрования.':'Restart required to finish changing encryption.',{exact:true}).waitFor();assert.equal(await p.evaluate(()=>window.test.calls.at(-1).kind),'storage_enable');
  await p.screenshot({path:path.join(out,`encryption-${lang}.png`)});results.push(`${lang}: existing password required for encryption, explicit prepare and restart status`);await p.close();
 }
 for(const theme of ['dark','light','custom'])for(const fresh of [true,false])for(const size of [{width:1000,scale:100},{width:620,scale:150}]){
  const lang=theme==='light'?'en':'ru';const p=await pageFor(lang,true,{theme,fresh,...size});const panel=p.locator('.appStoragePanel');await panel.waitFor();
  await p.locator('#app-password-form').waitFor();
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'Settings must not overflow horizontally');
  if(fresh){const toggle=p.locator('.appStorageToggle');await toggle.waitFor();const actions=await p.locator('.appStorageActions').boundingBox(),row=await toggle.boundingBox();assert(row.y>=actions.y+actions.height,'Switch must be below the download actions');assert(await toggle.getByRole('checkbox').isChecked());await toggle.getByRole('checkbox').uncheck();assert(!await toggle.getByRole('checkbox').isChecked());}
  else {const current=p.getByLabel(lang==='ru'?'Текущий пароль':'Current password',{exact:true});const field=await current.boundingBox(),box=await panel.boundingBox();assert(field.y+field.height<=box.y,'Current password must precede encryption controls');const enable=p.getByRole('button',{name:lang==='ru'?'Включить шифрование с текущим паролем':'Enable encryption with the current password',exact:true});assert(await enable.isDisabled());await p.screenshot({path:path.join(out,`password-${theme}-before-enable-${size.scale}.png`),fullPage:true});await current.fill('fixture-password');assert(await enable.isEnabled());await enable.click();await p.getByText(lang==='ru'?'Нужен перезапуск для завершения изменения шифрования.':'Restart required to finish changing encryption.',{exact:true}).waitFor();}
  await p.screenshot({path:path.join(out,`password-${theme}-${fresh?'new':'existing'}-${size.scale}.png`),fullPage:true});results.push(`${lang}/${theme}/${size.scale}%: ${fresh?'download and switch on separate rows':'current password above encryption; enable action prepares restart'}, no horizontal overflow`);await p.close();
 }
 assert.deepEqual(errors,[]);fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({results,errors,native:'mocked',realUserData:false},null,2));console.log(JSON.stringify({passed:results.length,results,errors}));
}catch(e){for(const context of browser?.contexts()??[])for(const page of context.pages()){console.error((await page.locator('body').innerText()).slice(0,7000));await page.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});}throw e;}finally{await browser?.close();server?.kill();for(const file of [html,tsx])if(fs.existsSync(file))fs.unlinkSync(file);}})().catch(e=>{console.error(e);process.exitCode=1;});
