import assert from 'node:assert/strict';

// All writes below are intercepted in an isolated browser. No fixture reaches PostgreSQL.
export async function verifyEquipment({ evaluate, until, command, capture, reload }) {
  await evaluate("document.querySelector('nav a[href=\"/machines\"]').click()");
  await until("document.querySelector('h1')?.textContent === 'Máquinas' && !document.querySelector('.loading-state')");
  assert.ok(await evaluate("!document.querySelector('.error-state')"), 'Real equipment query failed');
  const interception = await command('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const original = window.fetch;
    const date = '2026-11-20T12:00:00Z';
    window.__equipmentRole = 'ADMIN'; window.__equipmentMode = 'normal'; window.__equipmentCalls = [];
    const machines = [1,2].map(id => ({ id, name: 'Máquina isolada ' + id, serial_number: 'ISOLATED-' + id, block: 'Teste', corridor: 'Local',
      description: null, status: 'NORMAL', created_at: date, updated_at: date }));
    const devices = [{ id: 1, machine_id: 1, device_uid: 'ISOLATED-DEVICE', device_name: 'Dispositivo isolado', firmware_version: null, is_active: true,
      last_seen_at: date, created_at: date, updated_at: date }];
    window.fetch = async (input, options = {}) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href), path = url.pathname;
      const method = options.method ?? (input instanceof Request ? input.method : 'GET');
      const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
      if (path === '/api/v1/auth/browser/session') {
        const response = await original(input, options); if (!response.ok) return response;
        const data = await response.json(); data.user.role = window.__equipmentRole; return json(data);
      }
      if (!['machines','devices','events','readings','dashboard/machine-status'].some(resource => path === '/api/v1/' + resource || path.startsWith('/api/v1/' + resource + '/'))) return original(input, options);
      const rawBody = options.body ?? (input instanceof Request && method !== 'GET' ? await input.clone().text() : undefined);
      const body = rawBody ? JSON.parse(rawBody) : undefined;
      window.__equipmentCalls.push({ path, query: url.search, method, body });
      if (window.__equipmentMode === 'write-network' && method !== 'GET') throw new TypeError('Isolated transport failure');
      if (window.__equipmentMode === 'read-error' && method === 'GET') return json({},503);
      if (method !== 'GET' && window.__equipmentRole !== 'ADMIN') return json({},403);
      const kind = path.split('/')[3], id = Number(path.split('/')[4]);
      if (kind === 'machines' || kind === 'devices') {
        const list = kind === 'machines' ? machines : devices;
        if (method === 'GET') return id ? (list.find(row => row.id === id) ? json(list.find(row => row.id === id)) : json({},404)) : json(list);
        if (method === 'POST') {
          const row = { ...body, id: kind === 'machines' ? 10 : 20, created_at: date, updated_at: date, ...(kind === 'devices' ? {last_seen_at:null} : {}) };
          list.push(row);
          if (window.__equipmentMode === 'write-delayed') return new Promise(resolve => { window.__releaseEquipmentWrite = () => resolve(json(row,201)); });
          return json(row,201);
        }
        const row = list.find(row => row.id === id); if (!row) return json({},404);
        if (method === 'PATCH') {
          if (body.serial_number === 'DUPLICATE') return json({},409);
          Object.assign(row,body); return json(row);
        }
        if (method === 'DELETE') {
          if ((kind === 'machines' && devices.some(d => d.machine_id === id)) || (kind === 'devices' && id === 1)) return json({},409);
          list.splice(list.indexOf(row),1); return new Response(null,{status:204});
        }
      }
      const machineId = Number(url.searchParams.get('machine_id') ?? 1);
      if (path.endsWith('/machine-status')) {
        const m = machines.find(m => m.id === machineId);
        const items = m ? [{ machine_id: m.id, name:m.name,serial_number:m.serial_number,block:m.block,corridor:m.corridor, operational_status:null,
          reason:'INSUFFICIENT_EVIDENCE',availability:'UNKNOWN',device_evidence:devices.filter(d=>d.machine_id===m.id).map(d=>({device_id:d.id,availability:'UNKNOWN',last_seen_at:d.last_seen_at})) }] : [];
        return json({as_of:date,total:items.length,limit:50,offset:0,items});
      }
      const offset = Number(url.searchParams.get('offset') ?? 0), limit = Number(url.searchParams.get('limit') ?? 50);
      if (kind === 'events') return json(offset || machineId !== 1 ? [] : [{id:1,machine_id:1,device_id:1,started_at:date,ended_at:null,event_type:'FAULT_CONFIRMED',severity:'CRITICAL',
        message:'Mensagem isolada <script>não executar</script>',acknowledged:false,acknowledged_by:null,acknowledged_at:null}].slice(0,limit));
      if (kind === 'readings') return json(offset || machineId !== 1 ? [] : Array.from({length:Math.min(50,limit)},(_,i)=>({id:50-i,machine_id:1,device_id:1,
        timestamp:new Date(Date.parse(date)-i*60000).toISOString(),color:'UNKNOWN',red_value:500,green_value:300,blue_value:100,color_confidence:0,
        sound_detected:false,sound_amplitude:-2-i,sound_duration_ms:0,sound_trigger:null})));
      return json({},404);
    };
  })()` });
  const click = text => evaluate(`Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === ${JSON.stringify(text)}).click()`);
  const input = (name, value) => evaluate(`(() => { const el = document.querySelector('[name=${JSON.stringify(name)}]');
    const setter = Object.getOwnPropertyDescriptor(el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype,'value').set;
    setter.call(el,${JSON.stringify(value)}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input',{bubbles:true})); })()`);
  try {
    await reload(); await until("document.body.textContent.includes('Máquina isolada 1')");
    await click('Nova máquina'); await input('name','Cadastro isolado'); await input('serial_number','ISOLATED-NEW');
    await input('block','Teste'); await input('corridor','C'); await input('status','MAINTENANCE'); await click('Salvar máquina');
    await until("location.pathname === '/machines/10' && document.querySelector('h1')?.textContent === 'Cadastro isolado'");
    assert.equal(await evaluate("window.__equipmentCalls.filter(c=>c.method==='POST' && c.path==='/api/v1/machines').length"),1);
    await click('Editar máquina');
    await evaluate("document.querySelector('.editor').scrollIntoView()"); await capture('equipment-form-desktop');
    await input('name','Cadastro alterado'); await click('Salvar máquina');
    await until("document.querySelector('h1')?.textContent === 'Cadastro alterado'");
    assert.deepEqual(await evaluate("window.__equipmentCalls.filter(c=>c.method==='PATCH').at(-1).body"),{name:'Cadastro alterado'});
    await click('Editar máquina'); await input('serial_number','DUPLICATE'); await click('Salvar máquina');
    await until("document.querySelector('.editor [role=alert]')?.textContent.includes('Conflito')");
    await click('Fechar formulário'); await click('Excluir máquina'); await click('Cancelar');
    assert.equal(await evaluate("window.__equipmentCalls.filter(c=>c.method==='DELETE').length"),0);
    await click('Excluir máquina'); await click('Confirmar exclusão'); await until("location.pathname === '/machines'");
    await evaluate("document.querySelector('a[href=\"/machines/1\"]').click()");
    await until("document.querySelector('h1')?.textContent === 'Máquina isolada 1' && document.body.textContent.includes('Dispositivo isolado')");
    await evaluate("window.scrollTo(0,0)"); await capture('equipment-detail-desktop');
    await click('Excluir máquina'); await click('Confirmar exclusão');
    await until("document.querySelector('[aria-label=\"Confirmar exclusão\"] [role=alert]')?.textContent.includes('Conflito')"); await click('Cancelar');
    await click('Novo dispositivo'); await input('device_uid','NEW-DEVICE'); await input('device_name','Novo isolado'); await click('Salvar dispositivo');
    await until("document.body.textContent.includes('Novo isolado') && !document.querySelector('[aria-label=\"Novo dispositivo\"]')");
    await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Excluir Novo isolado').click()");
    await click('Confirmar exclusão'); await until("!document.body.textContent.includes('Novo isolado')");
    await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Editar Dispositivo isolado').click()");
    await evaluate("document.querySelector('[name=is_active]').click()"); await click('Salvar dispositivo');
    await until("document.body.textContent.includes('Inativo')");
    assert.deepEqual(await evaluate("window.__equipmentCalls.filter(c=>c.method==='PATCH' && c.path==='/api/v1/devices/1').at(-1).body"),{is_active:false});
    await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Editar Dispositivo isolado').click()");
    await input('machine_id','2'); await until("document.body.textContent.includes('A reassociação altera')"); await click('Salvar dispositivo');
    await until("document.body.textContent.includes('Nenhum dispositivo associado')");
    assert.ok(await evaluate("document.body.textContent.includes('Mensagem isolada')"),'Reassociation removed historical events');
    await click('Leituras'); await until("document.querySelector('.history-panel .history-table tbody tr')");
    assert.equal(await evaluate("document.querySelectorAll('.history-panel .history-table tbody tr').length"),50);
    await until("!!document.querySelector('.history-panel .recharts-surface')");
    await evaluate("document.querySelector('.history-panel').scrollIntoView()"); await capture('equipment-history-desktop');
    await evaluate("Array.from(document.querySelectorAll('.history-panel button')).find(b=>b.textContent==='Próxima').click()");
    await until("document.querySelector('.history-panel').textContent.includes('Nenhum registro')");
    await evaluate("Array.from(document.querySelectorAll('.history-panel button')).find(b=>b.textContent==='Anterior').click()");
    await until("document.querySelectorAll('.history-panel .history-table tbody tr').length === 50");
    await command('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    assert.ok(await evaluate("document.documentElement.scrollWidth <= innerWidth"),'Equipment mobile overflow');
    await capture('equipment-history-mobile');
    await evaluate("document.querySelector('nav a[href=\"/history\"]').click()");
    await until("location.pathname === '/history' && document.querySelector('[name=history-machine]')");
    await input('history-machine','1'); await click('Aplicar filtros');
    await until("window.__equipmentCalls.at(-1).query.includes('machine_id=1')");
    await evaluate("document.querySelector('nav a[href=\"/machines\"]').click()");
    await until("document.body.textContent.includes('Máquina isolada 1')");
    await click('Nova máquina'); await input('name','Resultado incerto'); await input('status','NORMAL');
    await evaluate("document.querySelector('.editor').scrollIntoView()"); await capture('equipment-form-mobile');
    await evaluate("window.__equipmentMode='write-network'"); await click('Salvar máquina');
    await until("document.querySelector('.editor [role=alert]')?.textContent.includes('pode ter sido concluída')");
    assert.ok(await evaluate("document.querySelector('.editor fieldset').disabled"),'Ambiguous write remained repeatable');
    await click('Fechar formulário'); await evaluate("window.__equipmentMode='normal'");
    // Two submissions while pending produce one write; leaving the screen prevents a late redirect.
    await click('Nova máquina'); await input('name','Resposta tardia'); await input('status','NORMAL');
    await evaluate("window.__equipmentMode='write-delayed';window.__writesBefore=window.__equipmentCalls.filter(c=>c.method==='POST').length;document.querySelector('.editor form').requestSubmit();document.querySelector('.editor form').requestSubmit()");
    await until("!!window.__releaseEquipmentWrite");
    assert.equal(await evaluate("window.__equipmentCalls.filter(c=>c.method==='POST').length-window.__writesBefore"),1);
    await evaluate("document.querySelector('nav a[href=\"/history\"]').click()");
    await until("location.pathname === '/history' && !!document.querySelector('[name=history-machine]')");
    await evaluate("window.__releaseEquipmentWrite();window.__equipmentMode='normal';new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
    assert.equal(await evaluate("location.pathname"),'/history','Late mutation redirected away from current screen');
    await evaluate("document.querySelector('nav a[href=\"/machines\"]').click()");
    await until("document.body.textContent.includes('Máquina isolada 1')");
    for (const role of ['OPERATOR','VIEWER']) {
      await evaluate(`window.__equipmentRole='${role}';window.dispatchEvent(new Event('focus'))`);
      await until("!Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='Nova máquina')");
      await evaluate("document.querySelector('a[href=\"/machines/1\"]').click()");
      await until("document.querySelector('h1')?.textContent === 'Máquina isolada 1'");
      assert.ok(await evaluate("!Array.from(document.querySelectorAll('button')).some(b=>['Editar máquina','Excluir máquina','Novo dispositivo'].includes(b.textContent))"),'Read role received write controls');
      await evaluate("document.querySelector('nav a[href=\"/machines\"]').click()"); await until("document.querySelector('h1')?.textContent==='Máquinas'");
    }
    console.log('PASS: equipment real reads, isolated CRUD, changed-only PATCH, conflict/restrict, deactivation/reassociation, history pagination/chart, uncertain-write blocking, role controls and mobile.');
  } catch (error) {
    await capture('equipment-test-failure');
    throw error;
  } finally {
    await command('Page.removeScriptToEvaluateOnNewDocument',{identifier:interception.identifier});
    await command('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false});
    await evaluate("document.querySelector('nav a[href=\"/dashboard\"]').click()"); await reload();
    await until("document.querySelectorAll('.as-of').length === 3");
  }
}
