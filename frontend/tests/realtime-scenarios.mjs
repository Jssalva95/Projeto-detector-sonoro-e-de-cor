import assert from 'node:assert/strict';

export async function verifyRealtime({ evaluate, until, command, capture, reload }) {
  const ready = "document.querySelector('.connection-status [role=status]')?.textContent === 'Canal de eventos autenticado.'";
  await until(ready); // Real Origin, current session, backend and PostgreSQL.
  const realProbe = await command('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const Native = window.WebSocket;
    window.__socketProbe = { created:0, live:0, closed:0, safe:true };
    window.WebSocket = class extends Native {
      constructor(url, protocols) {
        super(url, protocols);
        const address = new URL(url, location.href);
        if (address.pathname !== '/api/v1/ws/events') return;
        const p=window.__socketProbe; p.created++; p.live++;
        p.safe = p.safe && !address.search && !address.hash && !address.username && !protocols;
        this.addEventListener('close',()=>{p.live--;p.closed++;});
        window.__closeEventSocket = () => this.close(1000);
      }
    };
  })()` });
  try {
    await reload(); await until(ready);
    assert.equal(await evaluate('window.__socketProbe.created'),1);
    for (const path of ['/events','/machines','/dashboard']) {
      await evaluate(`document.querySelector('nav a[href=${JSON.stringify(path)}]').click()`); await until(ready);
    }
    assert.equal(await evaluate('window.__socketProbe.created'),1,'Navigation recreated the socket');
    assert.ok(await evaluate('window.__socketProbe.safe'),'Unsafe WebSocket URL or subprotocol');
    await evaluate('window.__closeEventSocket()');
    await until("document.querySelector('.connection-status [role=status]')?.textContent.includes('interrompida')");
    await until(ready); assert.equal(await evaluate('window.__socketProbe.created'),2);
    assert.equal(await evaluate('window.__socketProbe.live'),1);
    await capture('realtime-authenticated-desktop');
    // Session logout is covered by the enclosing script; here stop a real socket via session removal.
    await command('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
    await evaluate("window.dispatchEvent(new Event('focus'))");
    await until("document.querySelector('h1')?.textContent === 'Não foi possível continuar'");
    await until('window.__socketProbe.live === 0');
    await command('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
    await evaluate("window.dispatchEvent(new Event('online'))"); await until(ready);
  } finally {
    await command('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
    await command('Page.removeScriptToEvaluateOnNewDocument',{identifier:realProbe.identifier});
  }

  // Deterministic transport failures in one browser profile. No event ingestion or alert sends.
  const fake = await command('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const Native = window.WebSocket, originalFetch = window.fetch;
    window.__wsMode='normal'; window.__wsCount=0; window.__wsSent=0; window.__wsRestores=0;
    window.__wsClosed=0; window.__wsDenied=false; window.__wsSafe=true;
    window.fetch = async (input,options) => {
      const address=new URL(input instanceof Request ? input.url : String(input),location.href);
      if(address.pathname==='/api/v1/auth/browser/session') {
        window.__wsRestores++;
        if(window.__wsDenied) return new Response('{}',{status:401,headers:{'Content-Type':'application/json'}});
      }
      return originalFetch(input,options);
    };
    window.WebSocket = class {
      static CONNECTING=0; static OPEN=1; static CLOSING=2; static CLOSED=3;
      constructor(url,protocols) {
        const address=new URL(url,location.href);
        if(address.pathname!=='/api/v1/ws/events') return new Native(url,protocols);
        window.__wsCount++; window.__wsSocket=this; this.readyState=0;
        window.__wsSafe=window.__wsSafe && !address.search && !address.hash && !protocols;
        queueMicrotask(()=>{if(this.readyState!==0)return;this.readyState=1;this.onopen?.(new Event('open'));});
      }
      send(raw) {
        window.__wsSent++;
        const parsed=JSON.parse(raw); // Inspect shape only; never retain a credential.
        window.__wsSafe=window.__wsSafe && parsed.type==='authenticate' && typeof parsed.access_token==='string' && Object.keys(parsed).length===2;
        queueMicrotask(()=>{ if(this.readyState!==1)return;
          this.onmessage?.({data:JSON.stringify({type:'authenticated',expires_at:new Date(Date.now()+60000).toISOString()})});
        });
      }
      close(){ if(this.readyState!==3){this.readyState=3;window.__wsClosed++;} }
      fail(code){this.readyState=3;window.__wsClosed++;this.onclose?.({code});}
      frame(data){this.onmessage?.({data});}
    };
  })()` });
  try {
    await reload(); await until(ready);
    assert.equal(await evaluate('window.__wsCount'),1); assert.ok(await evaluate('window.__wsSafe'));
    const before = await evaluate('window.__wsRestores');
    await evaluate('window.__wsSocket.fail(4401)'); await until(ready);
    assert.ok(await evaluate(`window.__wsRestores > ${before}`)); assert.equal(await evaluate('window.__wsCount'),2);
    await evaluate('window.__wsSocket.fail(4403)'); await until("document.querySelector('.connection-status')?.textContent.includes('recusado')");
    assert.equal(await evaluate('window.__wsCount'),2);
    await evaluate("document.querySelector('.connection-status button').click()"); await until(ready);
    await evaluate("window.__wsSocket.frame('not JSON')");
    await until("document.querySelector('.connection-status')?.textContent.includes('incompatível')");
    await command('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await evaluate("window.scrollTo(0,0)");
    assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'));
    await capture('realtime-error-mobile');
    await evaluate("document.querySelector('.connection-status button').click()"); await until(ready);
    const start = await evaluate('window.__wsCount');
    for(let i=0;i<5;i++) {
      await evaluate('window.__wsSocket.fail(1013)'); await until(ready);
    }
    await evaluate('window.__wsSocket.fail(1013)');
    await until("document.querySelector('.connection-status')?.textContent.includes('Limite de reconexões')");
    assert.equal(await evaluate('window.__wsCount'),start+5);
    await evaluate("document.querySelector('.connection-status button').click()"); await until(ready);
    await evaluate('window.__wsDenied=true; window.__wsSocket.fail(4401)');
    await until("location.pathname === '/login' && document.querySelector('#password')");
    assert.ok(await evaluate("localStorage.length === 0 && !document.cookie.includes('mm_')"));
    console.log('PASS: real WS authentication, one connection across navigation, real reconnect, session outage cleanup, safe URL, 4401 REST revalidation, 4403/protocol stop, five-retry limit, manual retry, inactive-session rejection and mobile.');
  } catch(error) { await capture('realtime-browser-failure').catch(()=>{}); throw error; }
  finally {
    await command('Page.removeScriptToEvaluateOnNewDocument',{identifier:fake.identifier});
    await command('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false});
    await reload(); await until(ready);
    await evaluate("document.querySelector('nav a[href=\"/dashboard\"]').click()");
  }
}
