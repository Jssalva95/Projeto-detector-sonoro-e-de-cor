import assert from 'node:assert/strict';

// In-memory REST/WS fixtures in an isolated browser. No ingestion or real writes.
export async function verifyUpdates({ evaluate, until, command, capture, reload }) {
  const interception = await command('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const original = window.fetch, Native = window.WebSocket, date = new Date().toISOString();
    window.__live = { calls:[], version:1, mode:'normal', sockets:0 };
    const state = window.__live;
    const json = (data,status=200) => new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
    const machine = { id:1,name:'Máquina isolada',serial_number:'ISOLATED',block:'Teste',corridor:'Local',description:null,status:'NORMAL',created_at:date,updated_at:date };
    const rows = Array.from({length:51},(_,i)=>({id:i+1,uuid:'00000000-0000-0000-0000-'+String(i+1).padStart(12,'0'),machine_id:1,device_id:1,
      started_at:date,ended_at:null,created_at:date,event_type:'FAULT_CONFIRMED',severity:'CRITICAL',message:'Ocorrência isolada',color:null,
      sound_detected:false,sound_amplitude:12,sound_duration_ms:0,acknowledged:false,acknowledged_by:null,acknowledged_at:null}));
    window.fetch = async (input,options={}) => {
      const url = new URL(input instanceof Request ? input.url : String(input),location.href), path=url.pathname;
      const method = options.method ?? (input instanceof Request ? input.method : 'GET');
      if(!['dashboard','events','machines','devices','readings'].some(p=>path==='/api/v1/'+p || path.startsWith('/api/v1/'+p+'/'))) return original(input,options);
      state.calls.push({path,query:url.search,method});
      // Any unanticipated mutation is blocked instead of reaching a real API.
      if(method!=='GET') {
        if(path==='/api/v1/events/1/acknowledge') return new Promise(resolve=>{state.releaseAck=()=>{
          Object.assign(rows[0],{acknowledged:true,acknowledged_by:9,acknowledged_at:date});resolve(json(rows[0]));};});
        return json({},403);
      }
      if(path.endsWith('/summary')) {
        if(state.mode==='error') return json({},503);
        const response=json({as_of:date,total_machines:7,normal:7,fault:0,offline:0,maintenance:0,unknown:0,critical_events_24h:state.version});
        if(state.mode==='delay') {state.mode='normal';return new Promise(resolve=>{state.release=()=>resolve(response);});}
        return response;
      }
      if(path.endsWith('/events-by-period')) {
        const start_date=url.searchParams.get('start_date'),end_date=url.searchParams.get('end_date'),bucket=url.searchParams.get('bucket');
        const step=bucket==='hour'?3600000:86400000,items=[];let current=Date.parse(start_date);
        while(current<Date.parse(end_date)){const end=Math.min(Date.parse(end_date),(Math.floor(current/step)+1)*step);items.push({start:new Date(current).toISOString(),end:new Date(end).toISOString(),count:0});current=end;}
        return json({as_of:date,start_date,end_date,bucket,items});
      }
      if(path.endsWith('/machine-status')) return json({as_of:date,total:1,limit:50,offset:0,items:[{machine_id:1,name:machine.name,serial_number:machine.serial_number,
        block:machine.block,corridor:machine.corridor,operational_status:'NORMAL',reason:'RECOVERED_AND_ONLINE',availability:'ONLINE',device_evidence:[]}]});
      if(path==='/api/v1/machines/1') return json(machine);
      if(path==='/api/v1/machines') return json([machine]);
      if(path==='/api/v1/devices' || path==='/api/v1/readings') return json([]);
      if(path==='/api/v1/events') {const offset=Number(url.searchParams.get('offset')??0),limit=Number(url.searchParams.get('limit')??50);return json(rows.slice(offset,offset+limit));}
      if(path==='/api/v1/events/1') return json(rows[0]);
      return json({},404);
    };
    window.WebSocket = class {
      constructor(url,protocols) {
        if(new URL(url,location.href).pathname!=='/api/v1/ws/events') return new Native(url,protocols);
        state.socket=this;state.sockets++;this.readyState=0;
        queueMicrotask(()=>{if(this.readyState===0){this.readyState=1;this.onopen?.(new Event('open'));}});
      }
      send(){queueMicrotask(()=>{if(this.readyState===1)this.onmessage?.({data:JSON.stringify({type:'authenticated',expires_at:new Date(Date.now()+600000).toISOString()})});});}
      close(){this.readyState=3;}
      fail(){this.readyState=3;this.onclose?.({code:1013});}
    };
    state.emit=(id,machine_id=1,type='FAULT_CONFIRMED')=>state.socket.onmessage?.({data:JSON.stringify({type,event_id:id,machine_id,
      uuid:'00000000-0000-0000-0000-'+String(id).padStart(12,'0'),timestamp:date,severity:'CRITICAL'})});
  })()` });
  const click = text => evaluate(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(text)}).click()`);
  const settled = "document.querySelector('.sync-status')?.textContent.startsWith('Consultas ativas atualizadas')";
  const count = path => evaluate(`window.__live.calls.filter(c=>c.path===${JSON.stringify('/api/v1/'+path)}).length`);
  const pause = () => new Promise(resolve=>setTimeout(resolve,1200));
  try {
    await reload(); await until(settled);
    const baseline = await count('dashboard/summary');
    await evaluate("window.__live.version=9; window.__live.emit(1); window.__live.emit(1); window.__live.emit(2)");
    await until("document.querySelector('.metric-critical strong')?.textContent==='9'"); await until(settled);
    assert.equal(await count('dashboard/summary'),baseline+1,'Burst did not coalesce');
    assert.equal(await evaluate("document.querySelector('.metric-total strong').textContent"),'7','WS fabricated a total');
    assert.ok(await evaluate("document.querySelector('.fault-notice a')?.getAttribute('href')==='/machines/1'"));
    await click('Dispensar aviso');await evaluate('window.__live.emit(2)');await pause();
    assert.equal(await count('dashboard/summary'),baseline+1);assert.ok(await evaluate("!document.querySelector('.fault-notice')"));
    // A notice during an in-flight GET requires a second read after that response.
    await evaluate("window.__live.mode='delay';window.__live.version=10;window.__live.emit(3)");await until('window.__live.release');
    await evaluate('window.__live.version=11;window.__live.emit(4);window.__live.release()');
    await until("document.querySelector('.metric-critical strong')?.textContent==='11'");await until(settled);
    await evaluate("window.__live.mode='error';window.__live.emit(5)");
    await until("document.querySelector('.sync-status')?.textContent.includes('não foram atualizadas')");
    assert.equal(await evaluate("document.querySelector('.metric-critical strong').textContent"),'11','Background failure lost previous values');
    await evaluate("window.__live.mode='normal';window.__live.version=12");await click('Atualizar consultas');await until(settled);
    assert.equal(await evaluate("document.querySelector('.metric-critical strong').textContent"),'12');
    const beforeReconnect=await count('dashboard/summary');await evaluate('window.__live.socket.fail()');
    await until('window.__live.sockets===2');await until(settled);assert.equal(await count('dashboard/summary'),beforeReconnect+1);
    await command('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await evaluate('window.scrollTo(0,0)');assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth'));await capture('updates-fault-mobile');
    await command('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false});
    await evaluate("document.querySelector('nav a[href=\"/events\"]').click()");await until(settled);
    await until("location.pathname==='/events' && document.querySelectorAll('.history-table tbody tr').length===50");
    await click('Próxima');await until("document.querySelectorAll('.history-table tbody tr').length===1");
    const query=await evaluate("window.__live.calls.filter(c=>c.path==='/api/v1/events').at(-1).query");
    const beforeEvents=await count('events');await evaluate('window.__live.emit(6)');await until(`window.__live.calls.filter(c=>c.path==='/api/v1/events').length>${beforeEvents}`);await until(settled);
    assert.equal(await evaluate("window.__live.calls.filter(c=>c.path==='/api/v1/events').at(-1).query"),query,'Automatic query lost page/period');
    await click('Anterior');await until("document.querySelectorAll('.history-table tbody tr').length===50");await click('Ver evento 1');await until("document.querySelector('.event-detail dl')");
    await click('Reconhecer evento');await until('window.__live.releaseAck');const beforeDetail=await count('events/1');
    // Reconnect invalidates all active queries, including the detail, while POST is pending.
    await evaluate('window.__live.socket.fail()');await until('window.__live.sockets===3');await pause();
    assert.equal(await count('events/1'),beforeDetail,'Automatic GET interrupted recognition');
    await evaluate('window.__live.releaseAck()');await until(settled);
    assert.ok(await evaluate("document.querySelector('.event-detail')?.textContent.includes('Reconhecido pelo usuário 9')"));
    assert.equal(await evaluate("window.__live.calls.filter(c=>c.method==='POST').length"),1);
    await evaluate("document.querySelector('.fault-notice a').click()");await until("document.querySelector('h1')?.textContent==='Máquina isolada'");await until(settled);
    await click('Editar máquina');
    await evaluate(`(() => {const el=document.querySelector('.editor [name=name]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'Rascunho preservado');el.dispatchEvent(new Event('input',{bubbles:true}));el.focus();})()`);
    const beforeMachine=await count('dashboard/machine-status');await evaluate("window.__live.emit(7,2,'DEVICE_OFFLINE')");await pause();
    assert.equal(await count('dashboard/machine-status'),beforeMachine,'Another machine invalidated this detail');
    await evaluate("window.__live.emit(8,1,'DEVICE_OFFLINE')");await until(`window.__live.calls.filter(c=>c.path==='/api/v1/dashboard/machine-status').length>${beforeMachine}`);await until(settled);
    assert.ok(await evaluate("document.querySelector('.editor [name=name]').value==='Rascunho preservado' && document.activeElement?.name==='name'"),'Refresh lost draft/focus');
    await capture('updates-machine-draft-desktop');
    console.log('PASS: WS/REST burst, duplicates, in-flight reconciliation, partial error/retry, reconnect, page/period preservation, acknowledgement race, machine scope, draft/focus and mobile.');
  } catch(error) {await capture('updates-browser-failure').catch(()=>{});throw error;}
  finally {
    await command('Page.removeScriptToEvaluateOnNewDocument',{identifier:interception.identifier});
    await command('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false});
    await reload();await until("document.querySelector('nav a[href=\"/dashboard\"]')");
    await evaluate("document.querySelector('nav a[href=\"/dashboard\"]').click()");await until(settled);
  }
}
