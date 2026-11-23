import assert from 'node:assert/strict';

export async function verifyAttempts({ evaluate, until, command, capture, reload }) {
  const click = text => evaluate(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(text)}).click()`);
  const input = (name,value) => evaluate(`(() => {const el=document.querySelector('[name=${JSON.stringify(name)}]');Object.getOwnPropertyDescriptor(el.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));})()`);
  await evaluate("document.querySelector('nav a[href=\"/alerts\"]').click()");
  await until("document.querySelector('#recipients-title')&&!document.querySelector('.loading-state')");
  await click('Alertas reais');await until("document.querySelector('.attempts-list')&&!document.querySelector('.loading-state')");
  assert.ok(await evaluate("!document.querySelector('.error-state')"),'Real alert history GET failed');
  await click('Testes de envio');await until("document.querySelector('.attempts-list')&&!document.querySelector('.loading-state')");
  assert.ok(await evaluate("!document.querySelector('.error-state')"),'Real test history GET failed');
  const interception=await command('Page.addScriptToEvaluateOnNewDocument',{source:`(() => {
    const original=window.fetch,date=new Date().toISOString(),key='isolated-attempt-fixture';
    const saved=JSON.parse(sessionStorage.getItem(key)||'null');
    const state=window.__attempts={tests:saved?.tests??[],posts:saved?.posts??[],calls:[],mode:'normal',userId:0};
    const persist=()=>sessionStorage.setItem(key,JSON.stringify({tests:state.tests,posts:state.posts}));
    const json=(value,status=200,extra={})=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json',...extra}});
    const recipients=[{id:2,name:'Destino isolado',destination:'fixture@example.invalid',channel:'EMAIL',is_active:true,created_at:date,updated_at:date},
      {id:3,name:'Inativo',destination:'inactive@example.invalid',channel:'EMAIL',is_active:false,created_at:date,updated_at:date}];
    const real=Array.from({length:51},(_,i)=>({id:i+1,event_id:8,recipient_id:2,channel:'EMAIL',status:i===0?'SENT':i===1?'FAILED':'PENDING',
      created_at:date,attempt_started_at:i<3?date:null,sent_at:i===0?date:null,error_message:i===1?'email_auth_rejected':null}));
    window.fetch=async(input,options={})=>{
      const url=new URL(input instanceof Request?input.url:String(input),location.href),path=url.pathname;
      const method=options.method??(input instanceof Request?input.method:'GET');
      if(path==='/api/v1/auth/browser/session'){const r=await original(input,options);if(!r.ok)return r;const data=await r.json();state.userId=data.user.id;return json(data);}
      if(!['alerts','alert-tests','alert-recipients'].some(p=>path==='/api/v1/'+p||path.startsWith('/api/v1/'+p+'/')))return original(input,options);
      state.calls.push({path,query:url.search,method});
      const raw=options.body??(input instanceof Request&&method!=='GET'?await input.clone().text():undefined),body=raw?JSON.parse(raw):undefined;
      if(method==='POST'&&path.endsWith('/test')){
        state.posts.push({path,body});persist();
        if(state.mode==='cooldown')return json({},429,{'Retry-After':'2'});
        if(state.mode==='conflict')return json({},409);
        let row=state.tests.find(t=>t.uuid===body.uuid);
        if(!row){row={id:state.tests.length+1,uuid:body.uuid,recipient_id:Number(path.split('/')[4]),requested_by:state.userId,channel:'EMAIL',status:'PENDING',created_at:date,attempt_started_at:null,sent_at:null,error_message:null};state.tests.push(row);persist();}
        if(state.mode==='lost')throw new TypeError('Isolated response lost after commit');
        if(state.mode==='delay')return new Promise(resolve=>{state.release=()=>resolve(json(row,202));});return json(row,202);
      }
      if(method!=='GET')return json({},405); // Never forward a test write to the real server.
      if(state.mode==='error')return json({},503);
      if(state.mode==='invalid')return json({});
      if(path==='/api/v1/alert-recipients')return json({total:2,limit:50,offset:0,items:recipients});
      if(path.startsWith('/api/v1/alert-recipients/')){const r=recipients.find(r=>r.id===Number(path.split('/')[4]));return r?json(r):json({},404);}
      const rows=path.startsWith('/api/v1/alert-tests')?state.tests:real;
      const identifier=Number(path.split('/')[4]);
      if(identifier){const row=rows.find(r=>r.id===identifier);return row?json(row):json({},404);}
      const filtered=rows.filter(r=>(!url.searchParams.has('recipient_id')||String(r.recipient_id)===url.searchParams.get('recipient_id'))&&(!url.searchParams.has('status')||r.status===url.searchParams.get('status')));
      const offset=Number(url.searchParams.get('offset')??0),limit=Number(url.searchParams.get('limit')??50);
      return json({total:filtered.length,limit,offset,items:filtered.slice(offset,offset+limit)});
    };
  })()`});
  try {
    await reload();await until("document.querySelectorAll('.recipients-page tbody tr').length===2");
    assert.ok(await evaluate("!Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='Solicitar teste 3')"));
    await click('Solicitar teste 2');await until("document.querySelector('.test-confirm')?.textContent.includes('fixture@example.invalid')");
    await click('Cancelar teste');assert.equal(await evaluate('window.__attempts.posts.length'),0);
    await click('Solicitar teste 2');await until("document.querySelector('.test-confirm button')?.textContent==='Confirmar solicitação de teste'");
    await capture('test-confirm-desktop');await evaluate("window.__attempts.mode='lost'");await click('Confirmar solicitação de teste');
    await until("document.querySelector('.test-request [role=alert]')?.textContent.includes('Preserve esta referência')");
    const uuid=await evaluate('window.__attempts.posts[0].body.uuid');
    assert.deepEqual(await evaluate('Object.keys(window.__attempts.posts[0].body)'),['uuid']);
    const marker=await evaluate("JSON.parse(sessionStorage.getItem(Object.keys(sessionStorage).find(k=>k.startsWith('machine-monitor-alert-request:'))))");
    assert.equal(marker.uuid,uuid);assert.deepEqual(Object.keys(marker).sort(),['phase','recipientId','retryAt','uuid']);
    await reload();await until("document.querySelector('.test-request')?.textContent.includes('Pedido sem confirmação')");
    assert.equal(await evaluate('window.__attempts.posts.length'),1,'F5 resent a test automatically');
    await click('Retomar pedido original');await until("document.querySelector('.test-request')?.textContent.includes('Pedido registrado ou recuperado')");
    assert.equal(await evaluate('window.__attempts.posts.length'),2);assert.equal(await evaluate('window.__attempts.tests.length'),1);
    assert.equal(await evaluate('window.__attempts.posts[1].body.uuid'),uuid);
    assert.ok(await evaluate("!Object.keys(sessionStorage).some(k=>k.startsWith('machine-monitor-alert-request:'))"));
    await evaluate("Object.assign(window.__attempts.tests[0],{status:'SENT',attempt_started_at:new Date().toISOString(),sent_at:new Date().toISOString()})");
    await click('Consultar resultado do teste');await until("document.querySelector('.test-request .attempt-detail')?.textContent.includes('Aceito pelo provedor')");
    await click('Alertas reais');await until("document.querySelectorAll('.attempts-list tbody tr').length===50");
    await click('Próxima');await until("document.querySelectorAll('.attempts-list tbody tr').length===1");
    await input('attempt-status','FAILED');await input('attempt-recipient','2');await input('attempt-event','8');await input('attempt-machine','5');await input('attempt-channel','EMAIL');
    await click('Aplicar filtros de tentativas');await until("window.__attempts.calls.at(-1).query.includes('status=FAILED')");
    assert.ok(await evaluate("window.__attempts.calls.at(-1).query.includes('offset=0')&&window.__attempts.calls.at(-1).query.includes('machine_id=5')"));
    await click('Ver tentativa 2');await until("document.querySelector('.attempts-list .attempt-detail')?.textContent.includes('Autenticação de email recusada')");
    await click('Testes de envio');await until("document.querySelectorAll('.attempts-list tbody tr').length===1");
    assert.ok(await evaluate("!document.querySelector('[name=attempt-event]')&&!document.querySelector('[name=attempt-machine]')"));
    await click('Ver tentativa 1');await until("document.querySelector('.attempts-list .attempt-detail')?.textContent.includes('UUID do teste')");
    await command('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await evaluate("document.querySelector('.attempts-list .attempt-detail').scrollIntoView()");assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth'));await capture('test-result-mobile');
    for(const mode of ['error','invalid']){await evaluate(`window.__attempts.mode=${JSON.stringify(mode)}`);await click('Atualizar tentativas');await until("document.querySelector('.attempts-list .error-state')");}
    await evaluate("window.__attempts.mode='normal'");await click('Atualizar tentativas');await until("!document.querySelector('.attempts-list .error-state')&&!document.querySelector('.loading-state')");
    await click('Destinatários');await until("document.querySelectorAll('.recipients-page tbody tr').length===2");
    await click('Solicitar teste 2');await until("document.querySelector('.test-confirm')?.textContent.includes('fixture@example.invalid')");
    await evaluate("window.__attempts.mode='cooldown'");await click('Confirmar solicitação de teste');await until("document.querySelector('.test-request')?.textContent.includes('conforme o prazo')");
    const before=await evaluate('window.__attempts.posts.length');await click('Retomar pedido original');assert.equal(await evaluate('window.__attempts.posts.length'),before);
    await evaluate("window.__attempts.mode='normal'");await until("!Array.from(document.querySelectorAll('.test-request button')).find(b=>b.textContent==='Retomar pedido original').disabled");
    await click('Retomar pedido original');await until("document.querySelector('.test-request')?.textContent.includes('Pedido registrado ou recuperado')");
    assert.equal(await evaluate('window.__attempts.posts.at(-1).body.uuid'),await evaluate('window.__attempts.posts.at(-2).body.uuid'));
    await click('Solicitar teste 2');await until("document.querySelector('.test-confirm')?.textContent.includes('fixture@example.invalid')");
    await evaluate("window.__attempts.mode='delay';window.__beforeDouble=window.__attempts.posts.length");
    await evaluate("(() => {const b=Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Confirmar solicitação de teste');b.click();b.click();})()");
    await until('window.__attempts.release');assert.ok(await evaluate('window.__attempts.posts.length===window.__beforeDouble+1'));
    await evaluate("window.__attempts.mode='normal';window.__attempts.release()");await until("document.querySelector('.test-request')?.textContent.includes('Pedido registrado ou recuperado')");
    console.log('PASS: real alert/test GETs, isolated explicit send, cancel, uncertain response/F5/replay UUID, one persisted attempt, cooldown, double-click lock, history/filter/detail separation, acceptance labels, errors and mobile.');
  } catch(error){await capture('attempts-browser-failure').catch(()=>{});throw error;}
  finally {
    await evaluate("sessionStorage.removeItem('isolated-attempt-fixture');for(const key of Object.keys(sessionStorage)){if(key.startsWith('machine-monitor-alert-request:'))sessionStorage.removeItem(key);}").catch(()=>{});
    await command('Page.removeScriptToEvaluateOnNewDocument',{identifier:interception.identifier});
    await command('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false});
    await reload();await until("document.querySelector('nav a[href=\"/dashboard\"]')");await evaluate("document.querySelector('nav a[href=\"/dashboard\"]').click()");await until("document.querySelectorAll('.as-of').length===3");
  }
}
