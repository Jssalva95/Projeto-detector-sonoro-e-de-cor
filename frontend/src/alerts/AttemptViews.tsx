import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useAuth } from '../auth/context';
import { Result } from '../dashboard/components';
import { useResource } from '../dashboard/useResource';
import { localTime } from '../history/api';
import { channels, type Channel } from './recipients';
import { attemptsApi, attemptLabel, attemptStatuses, errorLabels, optionalId,
  type AlertAttempt, type TestAttempt, type AttemptKind, type AttemptQuery, type AttemptStatus } from './attempts';

export function AttemptFields({ attempt }: { attempt: AlertAttempt | TestAttempt }) {
  return <><dl className="event-fields">
    <dt>ID da tentativa / destinatário</dt><dd>{attempt.id} / {attempt.recipient_id}</dd>
    {'event_id' in attempt ? <><dt>Evento</dt><dd>{attempt.event_id}</dd></> : <><dt>UUID do teste</dt><dd>{attempt.uuid}</dd><dt>Solicitado pelo usuário</dt><dd>{attempt.requested_by}</dd></>}
    <dt>Canal / estado</dt><dd>{attempt.channel} / {attempt.status} — {attemptLabel(attempt)}</dd>
    <dt>Criado em</dt><dd>{localTime(attempt.created_at)}</dd><dt>Tentativa iniciada em</dt><dd>{localTime(attempt.attempt_started_at)}</dd>
    <dt>Aceito pelo provedor em</dt><dd>{localTime(attempt.sent_at)}</dd><dt>Falha</dt><dd>{attempt.error_message ? errorLabels[attempt.error_message] : 'Nenhuma falha registrada nesta resposta.'}</dd>
  </dl>
    <p className="muted">SENT significa aceitação pelo provedor, não recebimento na caixa de entrada. PENDING iniciado pode exigir verificação operacional; esta tela não reenvia nem reconcilia tentativas.</p>
  </>;
}
export function AttemptDetail({ kind, id, close }: { kind: AttemptKind; id: number; close?: () => void }) {
  const { controller } = useAuth(), api = useMemo(() => attemptsApi(controller), [controller]);
  const load = useCallback((signal: AbortSignal) => api.detail(kind, id, signal), [api, kind, id]);
  const { state, refresh } = useResource(load), heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, [kind, id]);
  return <section className="panel attempt-detail" aria-label={kind === 'alerts' ? 'Detalhes do alerta real' : 'Detalhes do teste'}>
    <h3 tabIndex={-1} ref={heading}>{kind === 'alerts' ? 'Alerta real' : 'Teste'} {id}</h3>
    <div className="actions"><button className="secondary" onClick={() => { void refresh(); }}>Atualizar tentativa</button>
      {close && <button className="secondary" onClick={close}>Fechar tentativa</button>}</div>
    <Result state={state} retry={refresh}>{attempt => <AttemptFields attempt={attempt} />}</Result>
  </section>;
}
export function AttemptsList({ kind }: { kind: AttemptKind }) {
  const { controller } = useAuth(), api = useMemo(() => attemptsApi(controller), [controller]);
  const [query, setQuery] = useState<AttemptQuery>({ offset: 0 });
  const [draft, setDraft] = useState({ recipient: '', event: '', machine: '', channel: '', status: '' });
  const [error, setError] = useState(''), [selected, setSelected] = useState<number | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const load = useCallback((signal: AbortSignal) => api.list(kind, query, signal), [api, kind, query]);
  const { state, refresh } = useResource(load);
  function filter(event: FormEvent) {
    event.preventDefault();
    try { setQuery({ offset: 0, recipient_id: optionalId(draft.recipient), status: draft.status ? draft.status as AttemptStatus : undefined,
      ...(kind === 'alerts' ? { event_id: optionalId(draft.event), machine_id: optionalId(draft.machine), channel: draft.channel ? draft.channel as Channel : undefined } : {}) });setError(''); }
    catch (error) { setError((error as Error).message); }
  }
  return <section className="panel attempts-list">
    <div className="section-heading"><h2 tabIndex={-1} ref={heading}>{kind === 'alerts' ? 'Tentativas de alertas reais' : 'Histórico de testes'}</h2>
      <button className="secondary" onClick={() => { void refresh(); }}>Atualizar tentativas</button></div>
    <p className="muted">Atualização manual. Alertas reais e testes têm históricos e IDs independentes.</p>
    <form className="period-filters" onSubmit={filter}>
      <label>ID do destinatário<input name="attempt-recipient" inputMode="numeric" value={draft.recipient} onChange={e => setDraft({ ...draft, recipient: e.target.value })} /></label>
      {kind === 'alerts' && <><label>ID do evento<input name="attempt-event" inputMode="numeric" value={draft.event} onChange={e => setDraft({ ...draft, event: e.target.value })} /></label>
        <label>ID histórico da máquina<input name="attempt-machine" inputMode="numeric" value={draft.machine} onChange={e => setDraft({ ...draft, machine: e.target.value })} /></label>
        <label>Canal<select name="attempt-channel" value={draft.channel} onChange={e => setDraft({ ...draft, channel: e.target.value })}><option value="">Todos</option>{channels.map(c => <option key={c}>{c}</option>)}</select></label></>}
      <label>Estado<select name="attempt-status" value={draft.status} onChange={e => setDraft({ ...draft, status: e.target.value })}><option value="">Todos</option>{attemptStatuses.map(s => <option key={s}>{s}</option>)}</select></label>
      <button type="submit">Aplicar filtros de tentativas</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {selected !== null && <AttemptDetail key={selected} kind={kind} id={selected} close={() => { setSelected(null);heading.current?.focus(); }} />}
    <Result state={state} retry={refresh}>{page => <>
      <p>{page.total} tentativa(s) com os filtros atuais.</p>
      {!page.items.length ? <p className="empty-state">Nenhuma tentativa nesta página.</p> : <div className="table-scroll" tabIndex={0} role="region" aria-label="Tentativas de envio">
        <table className="equipment-table"><thead><tr><th>ID / destinatário</th><th>Canal</th><th>Estado</th><th>Criado em</th><th>Ações</th></tr></thead>
          <tbody>{page.items.map(a => <tr key={a.id}><th scope="row">{a.id} / {a.recipient_id}</th><td>{a.channel}</td><td>{a.status}<small>{attemptLabel(a)}</small></td>
            <td>{localTime(a.created_at)}</td><td><button className="secondary" onClick={() => setSelected(a.id)}>Ver tentativa {a.id}</button></td></tr>)}</tbody></table></div>}
      <div className="pagination"><button className="secondary" disabled={!page.offset} onClick={() => setQuery({ ...query, offset: Math.max(0,page.offset-page.limit) })}>Anterior</button>
        <p>Página {Math.floor(page.offset/page.limit)+1} · até {page.limit} registros</p>
        <button className="secondary" disabled={page.total-page.offset<=page.limit} onClick={() => setQuery({ ...query, offset: page.offset+page.limit })}>Próxima</button></div>
    </>}</Result>
  </section>;
}
