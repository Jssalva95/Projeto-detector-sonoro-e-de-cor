import assert from 'node:assert/strict';

// Test fixtures exist only in this isolated browser's Fetch, never in PostgreSQL.
export async function verifyDashboard({ evaluate, until, command, capture, reload }) {
  await until("document.querySelectorAll('.as-of').length === 3");
  await until("!!document.querySelector('.recharts-surface')");
  assert.ok(await evaluate("document.querySelectorAll('.metric').length === 7 && !!document.querySelector('.recharts-surface')"), 'Real dashboard did not render');
  await capture('dashboard-real-desktop');
  await reload();
  await until("document.querySelectorAll('.as-of').length === 3");
  assert.ok(await evaluate("location.pathname === '/dashboard'"), 'Dashboard reload lost session');
  // Install before application startup: the shared API client captures Fetch at creation.
  const interception = await command('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    window.__dashboardFetch = window.fetch;
    window.__dashboardMode = 'normal'; window.__dashboardRequests = [];
    window.fetch = async (input, options) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      if (!url.pathname.startsWith('/api/v1/dashboard/')) return window.__dashboardFetch(input, options);
      window.__dashboardRequests.push(url.pathname + url.search);
      const headers = { 'Content-Type': 'application/json' };
      const as_of = '2026-11-20T12:00:00Z';
      if (window.__dashboardMode === 'error') return new Response('{}', { status: 503, headers });
      if (window.__dashboardMode === 'partial-error' && url.pathname.endsWith('/summary')) return new Response('{}', { status: 503, headers });
      if (window.__dashboardMode === 'invalid') return new Response('{}', { headers });
      const empty = window.__dashboardMode === 'empty';
      let data;
      if (url.pathname.endsWith('/summary')) data = { as_of, total_machines: empty ? 0 : 5, normal: empty ? 0 : 1,
        fault: empty ? 0 : 1, offline: empty ? 0 : 1, maintenance: empty ? 0 : 1, unknown: empty ? 0 : 1, critical_events_24h: empty ? 0 : 2 };
      if (url.pathname.endsWith('/events-by-period')) {
        const start_date = url.searchParams.get('start_date'), end_date = url.searchParams.get('end_date');
        const bucket = url.searchParams.get('bucket'), step = bucket === 'hour' ? 3600000 : 86400000, items = [];
        let current = Date.parse(start_date);
        while (current < Date.parse(end_date)) {
          const end = Math.min(Date.parse(end_date), (Math.floor(current / step) + 1) * step);
          items.push({ start: new Date(current).toISOString(), end: new Date(end).toISOString(), count: empty || items.length > 0 ? 0 : 2 });
          current = end;
        }
        data = { as_of, start_date, end_date, bucket, items };
      }
      if (url.pathname.endsWith('/machine-status')) {
        const status = url.searchParams.get('status'), offset = Number(url.searchParams.get('offset'));
        const states = ['NORMAL', 'FAULT', 'OFFLINE', 'MAINTENANCE', null];
        const reasons = ['RECOVERED_AND_ONLINE', 'ACTIVE_FAULT', 'ALL_ACTIVE_DEVICES_OFFLINE', 'REGISTERED_MAINTENANCE', 'INSUFFICIENT_EVIDENCE'];
        const all = states.map((state, index) => ({ machine_id: index + 1, name: 'Máquina de teste ' + (index + 1), serial_number: 'TEST-' + index,
          block: 'Teste', corridor: 'Isolado', operational_status: state, reason: reasons[index] }));
        const filtered = empty ? [] : all.filter(item => !status || (item.operational_status ?? 'UNKNOWN') === status);
        data = { as_of, total: filtered.length, limit: 2, offset, items: filtered.slice(offset, offset + 2) };
      }
      const response = new Response(JSON.stringify(data), { headers });
      if (window.__dashboardMode === 'delayed' && url.pathname.endsWith('/machine-status')) {
        return new Promise(resolve => { window.__releaseOldDashboard = () => resolve(response); });
      }
      return response;
    };
  })()` });
  await reload();
  await until("!!document.querySelector('#machine-status')");
  const refresh = () => evaluate("Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'Atualizar dados').click()");
  const status = value => evaluate(`(() => { const select = document.querySelector('#machine-status'); select.value = ${JSON.stringify(value)}; select.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  try {
    await refresh(); await until("document.querySelector('.machine-table tbody')?.textContent.includes('Máquina de teste 1')");
    await until("!!document.querySelector('.recharts-bar-rectangle')");
    await capture('dashboard-fixture-desktop');
    await evaluate("document.querySelector('#period-title').scrollIntoView()");
    await capture('dashboard-chart-desktop');
    await evaluate("Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'Próxima').click()");
    await until("document.querySelector('.machine-table tbody')?.textContent.includes('Máquina de teste 3')");
    await status('UNKNOWN');
    await until("document.querySelector('.machine-table tbody')?.textContent.includes('Máquina de teste 5')");
    assert.ok(await evaluate("window.__dashboardRequests.at(-1).includes('offset=0') && document.querySelector('.machine-table').textContent.includes('Desconhecido')"), 'Filter did not reset page/preserve unknown');
    await evaluate("window.__dashboardMode = 'delayed'"); await status('FAULT');
    await until("!!window.__releaseOldDashboard");
    await evaluate("window.__dashboardMode = 'normal'"); await status('NORMAL');
    await until("document.querySelector('.machine-table tbody')?.textContent.includes('Máquina de teste 1')");
    await evaluate("window.__releaseOldDashboard()");
    assert.ok(await evaluate("!document.querySelector('.machine-table tbody').textContent.includes('Máquina de teste 2')"), 'Late filter result replaced current data');
    // Inputs are UTC and invalid periods must not launch a request.
    await evaluate(`(() => {
      window.__periodRequestCount = window.__dashboardRequests.length;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      for (const [id, value] of [['period-start','2026-01-01T00:00'], ['period-end','2026-11-01T00:00']]) {
        const input = document.getElementById(id); setter.call(input,value); input.dispatchEvent(new Event('input', {bubbles:true}));
      }
    })()`);
    await evaluate("document.querySelector('.period-filters').requestSubmit()");
    await until("document.querySelector('#period-error')?.textContent.includes('200')");
    assert.ok(await evaluate("window.__periodRequestCount === window.__dashboardRequests.length"), 'Invalid period reached server');
    await evaluate("Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'Últimas 24h').click()");
    await until("document.querySelectorAll('.as-of').length === 3 && !document.querySelector('#period-error').textContent");
    await command('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await until("document.documentElement.scrollWidth <= window.innerWidth");
    await capture('dashboard-fixture-mobile');
    await evaluate("document.querySelector('#period-title').scrollIntoView()");
    await capture('dashboard-chart-mobile');
    await evaluate("document.querySelector('#machines-title').scrollIntoView()");
    await capture('dashboard-machines-mobile');
    await evaluate("document.querySelector('.chart-data').open = true");
    assert.ok(await evaluate("document.querySelector('.chart-data tbody')?.textContent.includes('2')"), 'Chart lacks text values');
    await evaluate("window.__dashboardMode = 'partial-error'"); await refresh();
    await until("document.querySelectorAll('.error-state').length === 1 && document.querySelectorAll('.as-of').length === 2");
    await evaluate("window.__dashboardMode = 'normal'; document.querySelector('.error-state button').click()");
    await until("document.querySelectorAll('.as-of').length === 3 && document.querySelectorAll('.metric').length === 7");
    for (const mode of ['error', 'invalid']) {
      await evaluate(`window.__dashboardMode = '${mode}'`); await refresh();
      await until("document.querySelectorAll('.error-state').length === 3");
      assert.ok(await evaluate("document.querySelectorAll('.metric').length === 0"), 'Failure displayed fabricated metrics');
    }
    await evaluate("window.__dashboardMode = 'empty'"); await refresh();
    await until("document.querySelectorAll('.as-of').length === 3");
    assert.ok(await evaluate("document.body.textContent.includes('Nenhuma máquina cadastrada') && document.body.textContent.includes('Nenhum evento neste período')"), 'Missing real empty states');
    await evaluate("window.__dashboardMode = 'normal'"); await refresh();
    await until("document.querySelectorAll('.as-of').length === 3 && document.querySelectorAll('.metric').length === 7");
    console.log('PASS: real dashboard/F5, isolated chart values, pagination, filters, late responses, UTC limits, empty/error/invalid states, recovery and mobile layout.');
  } finally {
    await command('Page.removeScriptToEvaluateOnNewDocument', { identifier: interception.identifier });
    await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await reload(); await until("document.querySelectorAll('.as-of').length === 3");
  }
}
