import assert from 'node:assert/strict';

// GET the real list first; all recognition writes are then intercepted in this browser only.
export async function verifyEvents({ evaluate, until, command, capture, reload }) {
  await evaluate("document.querySelector('nav a[href=\"/events\"]').click()");
  await until("location.pathname === '/events' && !document.querySelector('.loading-state')");
  assert.ok(await evaluate("!document.querySelector('.error-state')"), 'Real events query failed');
  const interception = await command('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const original = window.fetch, date = new Date().toISOString();
    window.__eventsRole = 'ADMIN'; window.__eventsMode = 'normal'; window.__eventsCalls = [];
    const rows = Array.from({ length: 50 }, (_, i) => ({ id: i + 1, uuid: '00000000-0000-0000-0000-' + String(i + 1).padStart(12,'0'),
      machine_id: 1, device_id: 2, started_at: date, ended_at: null, created_at: date,
      event_type: 'FAULT_CONFIRMED', severity: 'CRITICAL', message: 'Ocorrência isolada <script>não executar</script>',
      color: null, sound_detected: false, sound_amplitude: -12, sound_duration_ms: 0,
      acknowledged: false, acknowledged_by: null, acknowledged_at: null }));
    window.fetch = async (input, options = {}) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href), path = url.pathname;
      const method = options.method ?? (input instanceof Request ? input.method : 'GET');
      const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
      if (path === '/api/v1/auth/browser/session') {
        const response = await original(input, options); if (!response.ok) return response;
        const data = await response.json(); data.user.role = window.__eventsRole; return json(data);
      }
      if (path !== '/api/v1/events' && !path.startsWith('/api/v1/events/')) return original(input, options);
      const body = options.body ?? (input instanceof Request && method !== 'GET' ? await input.clone().text() : undefined);
      window.__eventsCalls.push({ path, method, body: body || null, query: url.search });
      if (window.__eventsMode === 'read-error' && method === 'GET') return json({},503);
      if (path === '/api/v1/events') {
        if (window.__eventsMode === 'invalid') return json({items:rows});
        if (window.__eventsMode === 'empty') return json([]);
        const filtered = rows.filter(e => !url.searchParams.has('acknowledged') || String(e.acknowledged) === url.searchParams.get('acknowledged'));
        const offset = Number(url.searchParams.get('offset') ?? 0); return json(filtered.slice(offset,offset+50));
      }
      const row = rows.find(e => e.id === Number(path.split('/')[4]));
      if (!row || window.__eventsMode === 'missing') return json({},404);
      if (method === 'POST') {
        if (window.__eventsRole === 'VIEWER' || window.__eventsMode === 'forbidden') return json({},403);
        if (window.__eventsMode === 'network') throw new TypeError('Isolated network failure');
        Object.assign(row,{ acknowledged:true, acknowledged_by:9, acknowledged_at:date });
        if (window.__eventsMode === 'commit-lost') throw new TypeError('Response lost after isolated write');
        if (window.__eventsMode === 'delayed') return new Promise(resolve => { window.__releaseEvent = () => resolve(json(row)); });
        return json(row);
      }
      return json(row);
    };
  })()` });
  const click = text => evaluate(`Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === ${JSON.stringify(text)}).click()`);
  const input = (selector, value) => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input',{bubbles:true})); })()`);
  const mode = value => evaluate(`window.__eventsMode=${JSON.stringify(value)}`);
  try {
    await reload(); await until("document.querySelectorAll('.history-table tbody tr').length === 50");
    await capture('events-list-desktop');
    await click('Próxima'); await until("document.body.textContent.includes('Nenhum registro nesta página')");
    await click('Anterior'); await until("document.querySelectorAll('.history-table tbody tr').length === 50");
    await input('[name=history-machine]','1');
    // Selects are inside individual labels; use their containing text for stable accessible intent.
    await evaluate(`(() => { const labels = Array.from(document.querySelectorAll('.period-filters label'));
      for (const [label,value] of [['Tipo de evento','FAULT_CONFIRMED'],['Severidade','CRITICAL'],['Reconhecimento','false']]) {
        const el=labels.find(l=>l.textContent.startsWith(label)).querySelector('select');
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(el,value); el.dispatchEvent(new Event('change',{bubbles:true}));
      } })()`);
    await click('Aplicar filtros'); await until("window.__eventsCalls.at(-1).query.includes('acknowledged=false')");
    assert.ok(await evaluate("window.__eventsCalls.at(-1).query.includes('machine_id=1') && window.__eventsCalls.at(-1).query.includes('event_type=FAULT_CONFIRMED') && window.__eventsCalls.at(-1).query.includes('severity=CRITICAL')"));
    await click('Ver evento 1'); await until("document.querySelector('.event-detail dl')");
    assert.ok(await evaluate("document.activeElement?.id === 'event-detail-title'"), 'Detail focus missing');
    assert.ok(await evaluate("!document.querySelector('.event-detail dd script')"), 'Event message interpreted as markup');
    await mode('delayed'); await click('Reconhecer evento');
    await until("document.querySelector('.event-detail button:disabled') && window.__releaseEvent");
    await click('Reconhecendo…');
    assert.equal(await evaluate("window.__eventsCalls.filter(c=>c.method==='POST').length"),1);
    assert.equal(await evaluate("window.__eventsCalls.find(c=>c.method==='POST').body"),null);
    await evaluate('window.__releaseEvent()');
    await until("document.querySelector('.event-detail').textContent.includes('Reconhecido pelo usuário 9') && document.querySelectorAll('.history-table tbody tr').length === 49");
    assert.ok(await evaluate("document.querySelector('[name=history-machine]').value === '1'"), 'Recognition lost filter context');
    assert.ok(await evaluate("!Array.from(document.querySelectorAll('.event-detail button')).some(b=>b.textContent==='Reconhecer evento')"));
    await mode('normal'); await capture('events-detail-desktop');
    await click('Fechar detalhes'); assert.ok(await evaluate("document.activeElement?.textContent === 'Lista de eventos'"));
    await until("document.querySelectorAll('.history-table tbody tr').length === 49");
    await click('Ver evento 2'); await until("document.querySelector('.event-detail dl')");
    await mode('commit-lost'); await click('Reconhecer evento'); await until("document.querySelector('.event-detail [role=alert]')?.textContent.includes('Resultado incerto')");
    assert.ok(await evaluate("Array.from(document.querySelectorAll('.event-detail button')).find(b=>b.textContent==='Reconhecer evento').disabled"));
    await mode('read-error'); await click('Consultar evento novamente'); await until("document.querySelector('.event-detail [role=alert]')?.textContent.includes('indisponível')");
    await mode('normal'); await click('Consultar evento novamente'); await until("document.querySelector('.event-detail').textContent.includes('Reconhecido pelo usuário 9')");
    assert.equal(await evaluate("window.__eventsCalls.filter(c=>c.path==='/api/v1/events/2/acknowledge').length"),1);
    await click('Fechar detalhes'); await until("document.querySelectorAll('.history-table tbody tr').length === 48");
    await click('Ver evento 3'); await until("document.querySelector('.event-detail dl')");
    await mode('forbidden'); await click('Reconhecer evento'); await until("document.querySelector('.event-detail [role=alert]')?.textContent.includes('permissão')");
    await mode('normal'); await evaluate("window.__eventsRole='VIEWER'; window.dispatchEvent(new Event('focus'))");
    await until("document.querySelector('.event-detail').textContent.includes('somente consulta')");
    assert.ok(await evaluate("!Array.from(document.querySelectorAll('.event-detail button')).some(b=>b.textContent==='Reconhecer evento')"));
    await evaluate("window.__eventsRole='OPERATOR'; window.dispatchEvent(new Event('focus'))");
    // Role changes reauthenticate WS and refresh the detail before it can be used.
    await until("document.querySelector('.connection-status [role=status]')?.textContent==='Canal de eventos autenticado.' && document.querySelector('.sync-status')?.textContent.startsWith('Consultas ativas atualizadas')");
    await until("Array.from(document.querySelectorAll('.event-detail button')).some(b=>b.textContent==='Reconhecer evento')");
    await click('Reconhecer evento'); await until("document.querySelector('.event-detail').textContent.includes('Reconhecimento confirmado')");
    await command('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Events mobile overflow');
    await evaluate("document.querySelector('.event-detail').scrollIntoView()"); await capture('events-detail-mobile');
    await click('Fechar detalhes'); await mode('empty'); await click('Atualizar histórico'); await until("document.querySelector('.empty-state')");
    await mode('invalid'); await click('Atualizar histórico'); await until("document.querySelector('.error-state')?.textContent.includes('inesperada')");
    await mode('normal'); await click('Tentar novamente'); await until("document.querySelector('.history-table tbody tr')");
    await click('Ver evento 4'); await until("document.querySelector('.event-detail dl')");
    await mode('delayed'); await click('Reconhecer evento'); await until("window.__eventsCalls.some(c=>c.path==='/api/v1/events/4/acknowledge')");
    await click('Fechar detalhes'); await evaluate('window.__releaseEvent()');
    assert.ok(await evaluate("!document.querySelector('.event-detail')"), 'Closed detail was restored by late response');
    await mode('missing'); await until("document.querySelector('.history-table tbody tr')"); await click('Ver evento 5');
    await until("document.querySelector('.event-detail [role=alert]')?.textContent.includes('não foi encontrado')");
    console.log('PASS: events real GET, filters, pagination, details, escaping, keyboard focus, ADMIN/OPERATOR/VIEWER, empty-body acknowledgment, duplicate lock, uncertain reconciliation, first acknowledger, stale response, errors, empty state and mobile layout.');
  } catch (error) { await capture('events-browser-failure').catch(() => {}); throw error; }
  finally {
    await command('Page.removeScriptToEvaluateOnNewDocument',{identifier:interception.identifier});
    await command('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false});
    await evaluate("document.querySelector('nav a[href=\"/dashboard\"]').click()"); await reload();
    await until("location.pathname === '/dashboard' && document.querySelector('nav')");
  }
}
