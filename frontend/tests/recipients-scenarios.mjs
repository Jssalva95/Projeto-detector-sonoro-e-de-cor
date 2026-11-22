import assert from 'node:assert/strict';

export async function verifyRecipients({ evaluate, until, command, capture, reload }) {
  await evaluate("document.querySelector('nav a[href=\"/alerts\"]').click()");
  await until("document.querySelector('#recipients-title') && !document.querySelector('.loading-state')");
  assert.ok(await evaluate("!document.querySelector('.error-state')"),'Real recipient GET failed');
  // All subsequent writes and domain reads stay in this isolated browser.
  const interception = await command('Page.addScriptToEvaluateOnNewDocument',{source:`(() => {
    const original=window.fetch,date=new Date().toISOString();
    const rows=Array.from({length:51},(_,i)=>({id:i+1,name:'Destinatário isolado '+(i+1),channel:i===1?'TELEGRAM':i===2?'SMS':i===3?'WHATSAPP':'EMAIL',
      destination:i===1?'@fixture':i===2||i===3?'000000000':'fixture'+i+'@example.invalid',is_active:i!==3,created_at:date,updated_at:date}));
    window.__rec={calls:[],mode:'normal',role:'ADMIN'};const s=window.__rec;
    const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
    window.fetch=async(input,options={})=>{
      const url=new URL(input instanceof Request?input.url:String(input),location.href),path=url.pathname;
      const method=options.method??(input instanceof Request?input.method:'GET');
      if(path==='/api/v1/auth/browser/session'){const r=await original(input,options);if(!r.ok)return r;const data=await r.json();data.user.role=s.role;return json(data);}
      if(path!=='/api/v1/alert-recipients'&&!path.startsWith('/api/v1/alert-recipients/'))return original(input,options);
      const raw=options.body??(input instanceof Request&&method!=='GET'?await input.clone().text():undefined),body=raw?JSON.parse(raw):undefined;
      s.calls.push({path,query:url.search,method,body});
      if(s.role!=='ADMIN'||s.mode==='forbidden')return json({},403);
      if(method==='GET'&&s.mode==='error')return json({},503);
      if(path==='/api/v1/alert-recipients'&&method==='GET'){
        if(s.mode==='invalid')return json([]);
        const filtered=s.mode==='empty'?[]:rows.filter(r=>(!url.searchParams.has('channel')||r.channel===url.searchParams.get('channel'))&&(!url.searchParams.has('is_active')||String(r.is_active)===url.searchParams.get('is_active')));
        const offset=Number(url.searchParams.get('offset')??0),limit=Number(url.searchParams.get('limit')??50),response=json({total:filtered.length,offset,limit,items:filtered.slice(offset,offset+limit)});
        if(s.mode==='delay-read'){s.mode='normal';return new Promise(resolve=>{s.releaseRead=()=>resolve(response);});}return response;
      }
      const row=rows.find(r=>r.id===Number(path.split('/')[4]));
      if(method==='GET')return row?json(row):json({},404);
      if(method==='POST'&&path==='/api/v1/alert-recipients'){
        const created={...body,id:rows.length+1,created_at:date,updated_at:date};rows.push(created);
        if(s.mode==='lost')throw new TypeError('Isolated response loss after write');
        if(s.mode==='delay-write')return new Promise(resolve=>{s.releaseWrite=()=>resolve(json(created,201));});return json(created,201);
      }
      if(method==='PATCH'&&row){
        if(row.id===1&&((body.destination!==undefined&&body.destination!==row.destination)||(body.channel!==undefined&&body.channel!==row.channel)))return json({},409);
        Object.assign(row,body);return json(row);
      }
      return json({},405);
    };
  })()`});
  const click=text=>evaluate(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(text)}).click()`);
  const input=(name,value)=>evaluate(`(() => {const el=document.querySelector('[name=${JSON.stringify(name)}]');Object.getOwnPropertyDescriptor(el.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));})()`);
  const ready="document.querySelector('#recipients-title') && !document.querySelector('.loading-state') && !document.querySelector('.error-state')";
  try {
    await reload();await until("document.querySelectorAll('.equipment-table tbody tr').length===50");
    await capture('recipients-desktop');await click('Próxima');await until("document.querySelector('.equipment-table tbody')?.textContent.includes('ID 51')");
    await input('recipient-filter-active','false');await until("document.querySelectorAll('.equipment-table tbody tr').length===1");
    assert.ok(await evaluate("window.__rec.calls.at(-1).query.includes('is_active=false')&&window.__rec.calls.at(-1).query.includes('offset=0')"));
    await input('recipient-filter-active','');await until(ready);
    await evaluate("window.__rec.mode='delay-read'");await input('recipient-filter-channel','EMAIL');await until('window.__rec.releaseRead');
    await input('recipient-filter-channel','TELEGRAM');await until("document.querySelectorAll('.equipment-table tbody tr').length===1");
    await evaluate('window.__rec.releaseRead()');assert.ok(await evaluate("document.querySelector('.equipment-table tbody').textContent.includes('@fixture')"));
    await input('recipient-filter-channel','');await until("document.querySelectorAll('.equipment-table tbody tr').length===50");
    await click('Novo destinatário');await until("document.activeElement?.id==='recipient-editor-title'");
    await input('recipient-name','Novo isolado');await input('recipient-destination','new@example.invalid');await evaluate("window.__rec.mode='delay-write'");
    await click('Salvar destinatário');await until('window.__rec.releaseWrite');await click('Salvando…');
    assert.equal(await evaluate("window.__rec.calls.filter(c=>c.method==='POST').length"),1);
    await evaluate("window.__rec.mode='normal';window.__rec.releaseWrite()");await until("!document.querySelector('.editor') && !document.querySelector('.loading-state')");
    assert.ok(await evaluate("document.activeElement?.id==='recipients-title'"));
    await click('Gerenciar destinatário 1');await until("document.querySelector('.editor [name=recipient-name]')");
    await input('recipient-name','Nome alterado');await click('Salvar destinatário');await until("!document.querySelector('.editor') && !document.querySelector('.loading-state')");
    assert.deepEqual(await evaluate("window.__rec.calls.filter(c=>c.method==='PATCH').at(-1).body"),{name:'Nome alterado'});
    await click('Gerenciar destinatário 1');await until("document.querySelector('.editor [name=recipient-destination]')");
    await input('recipient-destination','changed@example.invalid');await click('Salvar destinatário');await until("document.querySelector('.editor [role=alert]')?.textContent.includes('tentativas registradas')");
    assert.ok(await evaluate("document.querySelector('[name=recipient-destination]').value==='changed@example.invalid'"));
    await input('recipient-destination','fixture0@example.invalid');await evaluate("document.querySelector('[name=recipient-active]').click()");await click('Salvar destinatário');await until("!document.querySelector('.editor') && !document.querySelector('.loading-state')");
    assert.deepEqual(await evaluate("window.__rec.calls.filter(c=>c.method==='PATCH').at(-1).body"),{is_active:false});
    await click('Gerenciar destinatário 3');await until("document.querySelector('.editor [name=recipient-name]')");
    assert.ok(await evaluate("document.querySelector('[name=recipient-name]').disabled&&document.querySelector('[name=recipient-channel]').disabled&&document.querySelector('[name=recipient-destination]').disabled"));
    await evaluate("document.querySelector('[name=recipient-active]').click()");await click('Salvar destinatário');await until("!document.querySelector('.editor') && !document.querySelector('.loading-state')");
    assert.deepEqual(await evaluate("window.__rec.calls.filter(c=>c.method==='PATCH').at(-1).body"),{is_active:false});
    await click('Gerenciar destinatário 4');await until("document.querySelector('.editor [name=recipient-name]')");
    assert.ok(await evaluate("document.querySelector('[name=recipient-active]').disabled&&!document.querySelector('.editor button[type=submit]')"));await click('Fechar formulário');await until(ready);
    await click('Novo destinatário');await input('recipient-name','Telegram isolado');await input('recipient-channel','TELEGRAM');await input('recipient-destination','@example_fixture');
    await command('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await evaluate("document.querySelector('.editor').scrollIntoView()");assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth'));await capture('recipients-form-mobile');
    await evaluate("window.__rec.mode='lost'");const beforeLost=await evaluate("window.__rec.calls.filter(c=>c.method==='POST').length");
    await click('Salvar destinatário');await until("document.querySelector('.editor [role=alert]')?.textContent.includes('pode ter sido concluída')");
    await click('Salvar destinatário');assert.equal(await evaluate("window.__rec.calls.filter(c=>c.method==='POST').length"),beforeLost+1);
    assert.ok(await evaluate("document.querySelector('.editor fieldset').disabled"));await evaluate("window.__rec.mode='normal'");await click('Fechar formulário');await until(ready);
    for(const mode of ['error','invalid','empty']){
      await evaluate(`window.__rec.mode=${JSON.stringify(mode)}`);await click('Atualizar destinatários');
      await until(mode==='empty'?"document.querySelector('.empty-state')":"document.querySelector('.error-state')");
    }
    await evaluate("window.__rec.mode='normal'");await click('Atualizar destinatários');await until(ready);
    for(const role of ['OPERATOR','VIEWER']){
      const before=await evaluate('window.__rec.calls.length');await evaluate(`window.__rec.role=${JSON.stringify(role)};window.dispatchEvent(new Event('focus'))`);
      await until("document.querySelector('h1')?.textContent==='Acesso restrito'");
      assert.ok(await evaluate("!document.querySelector('nav a[href=\"/alerts\"]')&&!document.querySelector('.editor')"));assert.equal(await evaluate('window.__rec.calls.length'),before);
    }
    await evaluate("window.__rec.role='ADMIN';window.dispatchEvent(new Event('focus'))");await until(ready);
    await click('Gerenciar destinatário 2');await until("document.querySelector('.editor [name=recipient-name]')");await input('recipient-name','Recusado');
    await evaluate("window.__rec.mode='forbidden'");await click('Salvar destinatário');await until("document.querySelector('.editor [role=alert]')?.textContent.includes('permissão')");
    assert.ok(await evaluate("!window.__rec.calls.some(c=>c.method==='DELETE'||c.path.endsWith('/test'))"));
    console.log('PASS: recipient real GET, isolated create/PATCH, filters/pagination, stale response, history conflict, legacy deactivation, uncertain write lock, ADMIN-only route/nav, 403, focus and mobile.');
  } catch(error){await capture('recipients-browser-failure').catch(()=>{});throw error;}
  finally {
    await command('Page.removeScriptToEvaluateOnNewDocument',{identifier:interception.identifier});
    await command('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false});
    await reload();await until("document.querySelector('nav a[href=\"/dashboard\"]')");await evaluate("document.querySelector('nav a[href=\"/dashboard\"]').click()");
    await until("document.querySelectorAll('.as-of').length===3");
  }
}
