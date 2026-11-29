import assert from 'node:assert/strict';

export async function verifySettings({ evaluate, until, command, capture, reload }) {
  const account = '[aria-labelledby="account-title"]', operational = '[aria-labelledby="operational-title"]';
  const ready = "document.querySelector('#account-title') && document.querySelector('#operational-title') && !document.querySelector('.loading-state') && !document.querySelector('.error-state')";
  await evaluate("document.querySelector('nav a[href=\"/settings\"]').click()");
  await until("document.querySelector('#account-title') && !document.querySelector('.loading-state')");
  assert.ok(await evaluate("!document.querySelector('.error-state') && !!document.querySelector('#operational-title')"), 'Real settings/account GET failed');
  await reload(); await until(ready);
  assert.equal(await evaluate('location.pathname'), '/settings');

  // Only read responses are replaced; no test changes users or configuration in the database.
  const interception = await command('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const original=window.fetch;
    const s=window.__settings={role:'ADMIN',mode:'normal',accountMode:'normal',calls:[],userId:null};
    const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
    window.fetch=async(input,options={})=>{
      const path=new URL(input instanceof Request?input.url:String(input),location.href).pathname;
      const method=options.method??(input instanceof Request?input.method:'GET');
      if(path==='/api/v1/auth/browser/session'){
        const r=await original(input,options);if(!r.ok)return r;
        const data=await r.json();s.userId=data.user.id;data.user.role=s.role;return json(data);
      }
      if(path!=='/api/v1/auth/me'&&path!=='/api/v1/settings')return original(input,options);
      s.calls.push({path,method});
      if(method!=='GET')return json({},405);
      if(path==='/api/v1/auth/me'){
        if(s.accountMode==='error')return json({detail:'PRIVATE_PROBE'},503);
        return json({id:s.userId,name:'Conta de teste <script>isolada</script>',email:'fixture@example.invalid',role:s.role,is_active:true,password_hash:'PRIVATE_PROBE'});
      }
      if(s.role!=='ADMIN'||s.mode==='forbidden')return json({detail:'PRIVATE_PROBE'},403);
      if(s.mode==='error')return json({detail:'PRIVATE_PROBE'},503);
      if(s.mode==='invalid')return json({email_enabled:'true'});
      const value=s.mode==='disabled'?{email_enabled:false,telegram_enabled:false,alert_cooldown_seconds:null,alert_poll_interval_seconds:null,alert_test_cooldown_seconds:null}:
        {email_enabled:true,telegram_enabled:false,alert_cooldown_seconds:300,alert_poll_interval_seconds:10,alert_test_cooldown_seconds:0,SMTP_PASSWORD:'PRIVATE_PROBE'};
      if(s.mode==='delay')return new Promise(resolve=>{s.release=()=>resolve(json(value));});
      return json(value);
    };
  })()` });
  const click = text => evaluate(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(text)}).click()`);
  const panelText = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).textContent`);
  try {
    await reload(); await until(ready);
    assert.ok((await panelText(operational)).includes('0 s'));
    assert.ok((await panelText(account)).includes('Conta de teste <script>isolada</script>'));
    assert.ok(await evaluate("!document.body.textContent.includes('PRIVATE_PROBE') && !document.querySelector('#content input') && !document.querySelector('#content form')"));
    await capture('settings-desktop');
    await command('Emulation.setDeviceMetricsOverride', { width:390,height:844,deviceScaleFactor:1,mobile:true });
    await evaluate("document.querySelector('#account-title').scrollIntoView()");
    assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth')); await capture('settings-mobile');
    await evaluate("document.querySelector('#operational-title').scrollIntoView()"); await capture('settings-operational-mobile');
    await command('Emulation.setDeviceMetricsOverride', { width:1280,height:800,deviceScaleFactor:1,mobile:false });
    await evaluate("window.__settings.mode='disabled'"); await click('Atualizar parâmetros'); await until(ready);
    assert.equal(await evaluate(`Array.from(document.querySelectorAll('${operational} dd')).filter(n=>n.textContent==='Não aplicável com canais desabilitados').length`),3);
    for (const mode of ['error','invalid','forbidden']) {
      await evaluate(`window.__settings.mode=${JSON.stringify(mode)}`); await click('Atualizar parâmetros');
      await until(`document.querySelector('${operational} .error-state')`);
      assert.ok(await evaluate(`document.querySelector('${account} dl') && !document.querySelector('${operational} dl') && !document.body.textContent.includes('PRIVATE_PROBE')`));
      await evaluate("window.__settings.mode='normal'"); await click('Tentar novamente'); await until(ready);
    }
    await evaluate("window.__settings.accountMode='error'"); await click('Atualizar conta');
    await until(`document.querySelector('${account} .error-state')`);
    assert.ok(await evaluate(`document.querySelector('${operational} dl') && !document.body.textContent.includes('PRIVATE_PROBE')`));
    await evaluate("window.__settings.accountMode='normal'"); await click('Tentar novamente'); await until(ready);
    await evaluate("window.__settings.mode='delay'"); await click('Atualizar parâmetros'); await until('window.__settings.release');
    for (const role of ['OPERATOR','VIEWER']) {
      const count = await evaluate("window.__settings.calls.filter(c=>c.path==='/api/v1/settings').length");
      await evaluate(`window.__settings.role=${JSON.stringify(role)};window.dispatchEvent(new Event('focus'))`);
      await until(`!document.querySelector('#operational-title') && document.querySelector('${account} dl')?.textContent.includes('${role==='OPERATOR'?'Operador':'Visualizador'}')`);
      assert.equal(await evaluate("window.__settings.calls.filter(c=>c.path==='/api/v1/settings').length"),count);
      await evaluate('window.__settings.release()');
      assert.ok(await evaluate("!document.querySelector('#operational-title') && !!document.querySelector('nav a[href=\"/settings\"]')"));
    }
    await evaluate("window.__settings.mode='normal';window.__settings.role='ADMIN';window.dispatchEvent(new Event('focus'))"); await until(ready);
    assert.ok(await evaluate("window.__settings.calls.every(c=>c.method==='GET')"));
    await evaluate("document.querySelector('nav a[href=\"/session\"]').click()");
    await until("document.querySelector('h1')?.textContent==='Minha sessão'");
    assert.ok(await evaluate("document.querySelector('#content dl').textContent.includes('Administrador')"));
    console.log('PASS: settings/account real GET and F5; isolated zero/null, invalid/503/403, independent panels, sanitized content, roles and delayed response after permission loss, session reuse and mobile.');
  } catch (error) { await capture('settings-browser-failure').catch(()=>{}); throw error; }
  finally {
    await command('Page.removeScriptToEvaluateOnNewDocument',{identifier:interception.identifier});
    await command('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false});
    await reload(); await until("document.querySelector('nav a[href=\"/dashboard\"]')");
    await evaluate("document.querySelector('nav a[href=\"/dashboard\"]').click()"); await until("document.querySelectorAll('.as-of').length===3");
  }
}
