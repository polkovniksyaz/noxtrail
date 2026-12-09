// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 polkovniksyaz
import { useState } from "react";
import { api, type DonutPreview } from "../api";
import { languages, useI18n, type Language } from "../i18n";
import { interfaceScales, useAppearance, type Theme } from "../theme";
import { Icon } from "./Icon";

export function DonutImport({projectId, onDone, onClose}: {projectId: string | null; onDone: () => void; onClose: () => void}) {
  const {resolved, say, setLanguage} = useI18n(); const ru=resolved==="ru";
  const text=(r:string,e:string)=>ru?r:e;
  const [appearance,setAppearance]=useAppearance();
  const [root,setRoot]=useState(""); const [preview,setPreview]=useState<DonutPreview|null>(null);
  const [selected,setSelected]=useState<string[]>([]); const [busy,setBusy]=useState(false);
  const [error,setError]=useState(""); const [copyData,setCopyData]=useState(true);
  const [copyGroups,setCopyGroups]=useState(true); const [copySettings,setCopySettings]=useState(false);
  const [results,setResults]=useState<{name:string;ok:boolean;message:string}[]>([]);
  const scan=async()=>{setBusy(true);setError("");setResults([]);try {const p=await api.donutPreview(root);setPreview(p);setRoot(p.root);setSelected(p.profiles.filter(p=>!p.source_running).map(p=>p.id));}catch(e){setError(say(e));}finally{setBusy(false);}};
  const run=async()=>{
    if(!preview)return; setBusy(true);setError("");const out:typeof results=[];let created=0;
    try {
      const personas=await api.personas(); if(personas.length===0)throw Error(text("Нет доступных устройств Noxtrail.","No Noxtrail devices available."));
      const groups=new Map<string,string>();
      for(const profile of preview.profiles.filter(p=>selected.includes(p.id))) {
        try {
          let group=projectId;
          if(copyGroups && profile.group_id) {
            if(!groups.has(profile.group_id)) { const name=preview.groups.find(g=>g.id===profile.group_id)?.name ?? "Donut";groups.set(profile.group_id,(await api.createProject(name,"local")).id); }
            group=groups.get(profile.group_id)!;
          }
          const detail=await api.donutDetail(root,profile.id); let proxyId:string|null=null;const notes:string[]=[];
          if(detail.proxy_line) { const saved=await api.importProxies(detail.proxy_line,"Donut","local");proxyId=saved.saved[0]?.id??null;if(!proxyId)notes.push(text("Прокси не перенесён — назначьте его перед запуском.","Proxy not imported; assign it before launching.")); }
          if(detail.warning)notes.push(text("Прокси/VPN Donut требует ручной проверки.","Donut proxy/VPN needs manual review."));
          const prefix=({windows:"windows",win:"windows",macos:"macos",mac:"macos",linux:"linux",android:"android"} as Record<string,string>)[profile.os?.toLowerCase()??""];
          const persona=personas.find(p=>prefix && p.os.toLowerCase().startsWith(prefix))??personas[0];
          const saved=await api.saveProfile({id:"",project_id:group,name:profile.name,notes:profile.notes,tags:profile.tags,status:"",blocklists:[],persona_id:persona.id,fp_seed:0,proxy_id:proxyId,timezone:null,languages:null,start_urls:profile.start_urls},"local");created++;
          if(copyData && profile.has_data && !profile.password_protected) {
            try {const copied=await api.donutCopy(root,profile.id,saved.id);notes.push(text(`Перенесено файлов: ${copied.files}.`,`Files copied: ${copied.files}.`));
              try {const cookies=await api.donutCookies(root,profile.id,saved.id);notes.push(text(`Cookies перенесено: ${cookies.imported}, пропущено: ${cookies.skipped}.`,`Cookies imported: ${cookies.imported}, skipped: ${cookies.skipped}.`));}catch(e){notes.push(text("Cookies не перенесены: ","Cookies not imported: ")+say(e));}
              if(copied.cookies_skipped)notes.push(text("Неподдерживаемые зашифрованные cookies/пароли пропущены; может потребоваться вход на сайты.","Unsupported encrypted cookies/passwords skipped; site sign-in may be needed."));}
            catch(e){notes.push(text("Сессия создана, но данные браузера не скопированы: ","Session created, but browser data was not copied: ")+say(e));}
          } else if(profile.password_protected)notes.push(text("Перенесены настройки. Для данных снимите защиту профиля в Donut и повторите импорт в новую сессию.","Settings imported. Decrypt the profile in Donut before copying data into a new session."));
          out.push({name:profile.name,ok:true,message:notes.join(" ")});
        }catch(e){out.push({name:profile.name,ok:false,message:say(e)});}
        setResults([...out]);
      }
      if(copySettings) {
        const s=preview.settings;const scale=s.interface_scale??s.ui_scale;
        setAppearance({...appearance,theme:(["light","dark","system"].includes(s.theme??"")?s.theme:appearance.theme) as Theme,scale:scale && interfaceScales.includes(scale)?scale:appearance.scale,animations:typeof s.reduce_motion==="boolean"?!s.reduce_motion:appearance.animations});
        if(s.language && languages.includes(s.language as Language))setLanguage(s.language as Language);
      }
      if(created)onDone();
      setSelected([]);
    }catch(e){setError(say(e));}finally{setBusy(false);}
  };
  return <div className="scrim"><section className="modal" role="dialog" aria-modal="true" aria-labelledby="donut-import-title" style={{width:780,maxWidth:"95vw",maxHeight:"90vh",display:"flex",flexDirection:"column"}}>
    <header style={{padding:"20px 20px 16px",borderBottom:"1px solid var(--line)"}}><h2 id="donut-import-title" style={{margin:0,display:"flex",alignItems:"center",gap:10}}><Icon name="folder"/> {text("Импорт из Donut Browser","Import from Donut Browser")}</h2></header>
    <div style={{overflow:"auto",padding:20,display:"grid",gap:14}}>
      <p className="hint">{text("Выберите папку DonutBrowser. Оставьте путь пустым для автоматического поиска. Исходные файлы останутся на месте; импорт создаёт новые локальные сессии.","Select the DonutBrowser folder or leave the path empty for automatic discovery. Source files stay in place; import creates new local sessions.")}</p>
      <label>{text("Папка Donut","Donut folder")}<input value={root} onChange={e=>{setRoot(e.target.value);setPreview(null);}} placeholder={text("Автоматически","Automatic")} disabled={busy}/></label>
      <button onClick={()=>void scan()} disabled={busy}>{text("Найти сессии","Find sessions")}</button>
      {error&&<p className="error" role="alert">{error}</p>}
      {preview&&<>
        <p className="hint">{text("Отпечаток Wayfern не копируется: Noxtrail выбирает поддерживаемое устройство той же ОС. Cookies переносятся для поддерживаемого Windows-ключа Donut; неподдерживаемые и повреждённые записи пропускаются с отчётом. Сохранённые пароли, облачные аккаунты, API-токены и удалённый MCP Donut не переносятся.","Wayfern fingerprints are not copied: Noxtrail selects a supported device of the same OS. Cookies are imported for supported Donut Windows keys; unsupported or damaged records are reported and skipped. Saved passwords, cloud accounts, API tokens and remote MCP are not imported.")}</p>
        <label><input type="checkbox" checked={copyData} onChange={e=>setCopyData(e.target.checked)} disabled={busy}/>{text("Перенести историю, закладки, вкладки и данные сайтов","Copy history, bookmarks, tabs and site data")}</label>
        <label><input type="checkbox" checked={copyGroups} onChange={e=>setCopyGroups(e.target.checked)} disabled={busy}/>{text("Создать папки по группам Donut","Create folders from Donut groups")}</label>
        <label><input type="checkbox" checked={copySettings} onChange={e=>setCopySettings(e.target.checked)} disabled={busy}/>{text("Применить поддерживаемые настройки внешнего вида и языка","Apply supported appearance and language settings")}</label>
        <div className="settingsGroup">{preview.profiles.map(p=><label key={p.id} style={{display:"flex",gap:10,padding:10}}><input type="checkbox" disabled={busy||p.source_running} checked={selected.includes(p.id)} onChange={e=>setSelected(ids=>e.target.checked?[...ids,p.id]:ids.filter(id=>id!==p.id))}/><span><strong>{p.name}</strong><small className="hint" style={{display:"block"}}>{p.os??"—"} · {p.source_running?text("Сначала закройте профиль Donut","Close the Donut profile first"):p.password_protected?text("Только настройки — профиль зашифрован","Settings only — encrypted profile"):text("Готов к импорту","Ready to import")}</small></span></label>)}</div>
        {preview.profiles.length===0&&<p>{text("Сохранённых сессий не найдено.","No saved sessions found.")}</p>}
        {preview.warnings.map((w,i)=><p className="hint" key={i}>{w}</p>)}
      </>}
      {results.length>0&&<div aria-live="polite">{results.map((r,i)=><p key={i} className={r.ok?"hint":"error"}><strong>{r.name}</strong> · {r.message||text("Настройки перенесены","Settings imported")}</p>)}</div>}
    </div>
    <footer style={{padding:"16px 20px",borderTop:"1px solid var(--line)",display:"flex",gap:8,justifyContent:"flex-end"}}><button onClick={onClose} disabled={busy}>{text("Закрыть","Close")}</button><button className="primary" disabled={busy||selected.length===0} onClick={()=>void run()}>{busy?text("Импорт…","Importing…"):text(`Импортировать ${selected.length}`,`Import ${selected.length}`)}</button></footer>
  </section></div>;
}
