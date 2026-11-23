import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useAuth } from '../auth/context';
import { Result } from '../dashboard/components';
import { useResource } from '../dashboard/useResource';
import { recipientsApi, supported } from './recipients';
import type { TestRequest } from './test-request';
import { AttemptDetail, AttemptFields } from './AttemptViews';

function ConfirmTest({ id, flow, cancel }: { id: number; flow: TestRequest; cancel: () => void }) {
  const { controller } = useAuth(), api = useMemo(() => recipientsApi(controller), [controller]);
  const load = useCallback((signal: AbortSignal) => api.detail(id, signal), [api, id]);
  const { state, refresh } = useResource(load), heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, [id]);
  return <section className="panel test-confirm"><h2 tabIndex={-1} ref={heading}>Confirmar teste de envio</h2>
    <Result state={state} retry={refresh}>{recipient => <>
      <p className="preserve-text">{recipient.name} · ID {recipient.id} · {recipient.channel}<br />{recipient.destination}</p>
      <p>Ao confirmar, o sistema poderá enviar uma mensagem real para este destinatário. O worker processa o pedido; a confirmação da API não significa envio concluído.</p>
      <p className="muted">Assunto de email: Machine Monitor — teste de envio. O teste não cria uma falha de máquina.</p>
      {recipient.is_active && supported(recipient.channel) ? <button onClick={() => { void flow.send(recipient.id); }}>Confirmar solicitação de teste</button>
        : <p role="alert">Destinatário inativo ou canal não suportado para testes.</p>}
    </>}</Result><button className="secondary" onClick={cancel}>Cancelar teste</button>
  </section>;
}
export function TestSend({ flow, selected, cancel }: { flow: TestRequest; selected: number | null; cancel: () => void }) {
  const state = useSyncExternalStore(flow.subscribe, flow.getSnapshot, flow.getSnapshot);
  const [, tick] = useState(0), [details, setDetails] = useState(false);
  const retryAt = state.marker?.retryAt ?? 0;
  useEffect(() => {
    if (retryAt <= Date.now()) return;
    const timer = setInterval(() => { tick(v => v+1); if (Date.now() >= retryAt) clearInterval(timer); }, 1000); return () => clearInterval(timer);
  }, [retryAt]);
  useEffect(() => { setDetails(false); }, [state.result?.id]);
  const seconds = Math.max(0, Math.ceil((retryAt-Date.now())/1000));
  return <>
    {(state.error || state.marker || state.result) && <section className="panel test-request" aria-label="Pedido de teste">
      <h2>Pedido de teste</h2>
      {state.error && <p role="alert">{state.error}</p>}
      {state.marker && <>
        <p>Destinatário ID {state.marker.recipientId} · referência <span className="preserve-text">{state.marker.uuid}</span></p>
        <p>{state.busy ? 'Aguardando resposta da API…' : state.marker.phase === 'uncertain' ? 'Pedido sem confirmação. Retomar reutiliza a mesma referência; pode registrar o envio original se ele ainda não foi recebido pelo servidor.' : 'Pedido recusado sem confirmação de criação. Você pode tentar a mesma referência após resolver a recusa.'}</p>
        {seconds > 0 && <p role="status">Aguarde {seconds} segundos, conforme o prazo informado pelo servidor.</p>}
        <div className="actions"><button disabled={state.busy || state.blocked || seconds > 0} onClick={() => { void flow.send(); }}>Retomar pedido original</button>
          {state.marker.phase === 'rejected' && <button className="secondary" disabled={state.busy || state.blocked} onClick={() => { flow.cancelRejected(); cancel(); }}>Encerrar pedido recusado</button>}</div>
      </>}
      {state.result && <><p role="status">Pedido registrado ou recuperado. Consulte o estado da tentativa para acompanhar o processamento.</p>
        {details ? <AttemptDetail kind="tests" id={state.result.id} /> : <><AttemptFields attempt={state.result} />
          <button className="secondary" onClick={() => setDetails(true)}>Consultar resultado do teste</button></>}
        {!state.marker && !state.blocked && <button className="secondary" onClick={() => { flow.prepare();cancel(); }}>Fechar resultado do pedido</button>}</>}
    </section>}
    {selected !== null && !state.marker && !state.result && !state.blocked && <ConfirmTest id={selected} flow={flow} cancel={cancel} />}
  </>;
}
