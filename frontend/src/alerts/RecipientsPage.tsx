import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { useAuth } from '../auth/context';
import { Result } from '../dashboard/components';
import { useResource } from '../dashboard/useResource';
import { useMutation } from '../equipment/mutation';
import { localTime } from '../history/api';
import { AttemptsList } from './AttemptViews';
import { TestSend } from './TestSend';
import { attemptsApi } from './attempts';
import { TestRequest, requestStore } from './test-request';
import { channels, recipientError, recipientPayload, recipientsApi, supported,
  type Channel, type Recipient, type RecipientData, type RecipientQuery, type RecipientsApi } from './recipients';

function RecipientForm({ recipient, api, close, saved }: { recipient?: Recipient; api: RecipientsApi; close: () => void; saved: () => void }) {
  const [fields, setFields] = useState<RecipientData>(() => recipient ? { name: recipient.name, channel: recipient.channel,
    destination: recipient.destination, is_active: recipient.is_active } : { name: '', channel: 'EMAIL', destination: '', is_active: true });
  const [validation, setValidation] = useState(''), mutation = useMutation(recipientError);
  const heading = useRef<HTMLHeadingElement>(null), legacy = !!recipient && !supported(recipient.channel);
  useEffect(() => { heading.current?.focus(); }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    let payload;
    try { payload = recipientPayload(fields, recipient); } catch (error) { setValidation((error as Error).message); return; }
    setValidation('');
    await mutation.run(() => api.save(recipient?.id ?? null, payload), saved);
  }
  return <section className="panel editor" aria-labelledby="recipient-editor-title">
    <h2 id="recipient-editor-title" tabIndex={-1} ref={heading}>{recipient ? `Editar destinatário ${recipient.id}` : 'Novo destinatário'}</h2>
    <p className="muted">Destinatários com tentativas registradas mantêm canal e destino. Para outra identidade, cadastre um novo destinatário e desative o anterior.</p>
    {legacy && <p className="notice">Canal legado: disponível somente para consulta e desativação.</p>}
    <form onSubmit={submit}><fieldset disabled={mutation.busy || !!mutation.failure?.uncertain}>
      <div className="form-grid">
        <label>Nome<input name="recipient-name" required disabled={legacy} value={fields.name} onChange={e => setFields({ ...fields, name: e.target.value })} /></label>
        <label>Canal<select name="recipient-channel" disabled={legacy} value={fields.channel} onChange={e => setFields({ ...fields, channel: e.target.value as Channel })}>
          {legacy && <option value={fields.channel}>{fields.channel} (legado)</option>}<option value="EMAIL">Email</option><option value="TELEGRAM">Telegram</option>
        </select></label>
        <label>Destino<input name="recipient-destination" required disabled={legacy} autoComplete="off" spellCheck={false} value={fields.destination}
          aria-describedby="recipient-destination-help" onChange={e => setFields({ ...fields, destination: e.target.value })} /></label>
        <label className="check-label"><input name="recipient-active" type="checkbox" disabled={legacy && !recipient?.is_active}
          checked={fields.is_active} onChange={e => setFields({ ...fields, is_active: e.target.checked })} />Ativo</label>
      </div>
      <p id="recipient-destination-help" className="muted">{fields.channel === 'EMAIL' ? 'Endereço de email simples, sem nome de exibição.' : fields.channel === 'TELEGRAM' ? 'Chat ID numérico ou identificador @nome. O servidor valida o formato.' : 'Este canal não pode ser criado ou reativado nesta interface.'}</p>
      <p className="muted">Ativar permite receber alertas conforme as regras do sistema. Desativar não cancela um envio já reservado.</p>
      {(!legacy || recipient?.is_active) && <button type="submit">{mutation.busy ? 'Salvando…' : 'Salvar destinatário'}</button>}
    </fieldset>
      {(validation || mutation.failure) && <p role="alert">{validation || mutation.failure?.message}</p>}
      <button type="button" className="secondary" disabled={mutation.busy} onClick={close}>Fechar formulário</button>
    </form>
  </section>;
}
function RecipientEditor({ id, api, close, saved }: { id: number; api: RecipientsApi; close: () => void; saved: () => void }) {
  const load = useCallback((signal: AbortSignal) => api.detail(id, signal), [api, id]);
  const { state, refresh } = useResource(load);
  return <><Result state={state} retry={refresh}>{recipient => <RecipientForm recipient={recipient} api={api} close={close} saved={saved} />}</Result>
    {state.status !== 'ready' && <button className="secondary" onClick={close}>Fechar formulário</button>}</>;
}
/** Guard before mounting resources; the server independently enforces ADMIN on every request. */
export default function RecipientsPage() {
  const { user } = useAuth();
  if (user?.role !== 'ADMIN') return <section className="panel"><h1>Acesso restrito</h1><p>A administração de alertas está disponível somente para administradores.</p></section>;
  return <AlertWorkspace key={user.id} userId={user.id} />;
}
function AlertWorkspace({ userId }: { userId: number }) {
  const { controller } = useAuth();
  const flow = useMemo(() => new TestRequest(requestStore(userId), (recipientId, uuid) => attemptsApi(controller).createTest(recipientId, uuid, userId)), [controller, userId]);
  const request = useSyncExternalStore(flow.subscribe, flow.getSnapshot, flow.getSnapshot);
  const [tab, setTab] = useState<'recipients' | 'alerts' | 'tests'>('recipients'), [selected, setSelected] = useState<number | null>(null);
  return <div className="equipment-page">
    <nav className="actions alert-sections" aria-label="Seções de alertas">
      {([['recipients','Destinatários'],['alerts','Alertas reais'],['tests','Testes de envio']] as const).map(([key,label]) =>
        <button key={key} className={tab === key ? '' : 'secondary'} aria-pressed={tab === key} onClick={() => setTab(key)}>{label}</button>)}
    </nav>
    <TestSend flow={flow} selected={selected} cancel={() => setSelected(null)} />
    {tab === 'recipients' ? <Recipients testDisabled={request.busy || request.blocked || request.marker !== null || selected !== null && !request.result}
      onTest={id => { flow.prepare();setSelected(id); }} /> : <><h1>{tab === 'alerts' ? 'Alertas reais' : 'Testes de envio'}</h1><AttemptsList key={tab} kind={tab} /></>}
  </div>;
}
function Recipients({ onTest, testDisabled }: { onTest: (id: number) => void; testDisabled: boolean }) {
  const { controller } = useAuth(), api = useMemo(() => recipientsApi(controller), [controller]);
  const [query, setQuery] = useState<RecipientQuery>({ offset: 0 }), [editor, setEditor] = useState<number | 'new' | null>(null);
  const [message, setMessage] = useState(''); const title = useRef<HTMLHeadingElement>(null);
  const load = useCallback((signal: AbortSignal) => api.list(query, signal), [api, query]);
  const { state, refresh } = useResource(load);
  const finish = (saved: boolean) => { setEditor(null); setMessage(saved ? 'Destinatário salvo. Lista consultada novamente com os filtros atuais.' : 'Formulário fechado. Confira a lista atualizada antes de repetir uma operação com resultado incerto.'); void refresh(); title.current?.focus(); };
  return <div className="equipment-page recipients-page">
    <div className="section-heading"><div><h1>Alertas</h1><p className="muted">Administre os destinatários de email e Telegram. Alterações são confirmadas pelo servidor.</p></div>
      <button disabled={editor !== null} onClick={() => { setMessage(''); setEditor('new'); }}>Novo destinatário</button></div>
    {message && <p role="status">{message}</p>}
    {editor === 'new' ? <RecipientForm api={api} close={() => finish(false)} saved={() => finish(true)} />
      : editor !== null && <RecipientEditor key={editor} id={editor} api={api} close={() => finish(false)} saved={() => finish(true)} />}
    <section className="panel" aria-labelledby="recipients-title"><div className="section-heading"><h2 id="recipients-title" tabIndex={-1} ref={title}>Destinatários</h2>
      <button className="secondary" onClick={() => { void refresh(); }}>Atualizar destinatários</button></div>
      <div className="period-filters">
        <label>Canal<select name="recipient-filter-channel" value={query.channel ?? ''} onChange={e => setQuery({ ...query, channel: (e.target.value || undefined) as Channel | undefined, offset: 0 })}>
          <option value="">Todos</option>{channels.map(channel => <option key={channel} value={channel}>{channel}</option>)}</select></label>
        <label>Atividade<select name="recipient-filter-active" value={query.is_active === undefined ? '' : String(query.is_active)}
          onChange={e => setQuery({ ...query, is_active: e.target.value === '' ? undefined : e.target.value === 'true', offset: 0 })}>
          <option value="">Todos</option><option value="true">Ativos</option><option value="false">Inativos</option></select></label>
      </div>
      <Result state={state} retry={refresh}>{page => <>
        <p>{page.total} destinatário(s) com os filtros atuais.</p>
        {!page.items.length ? <p className="empty-state">Nenhum destinatário nesta página.</p> : <div className="table-scroll" tabIndex={0} role="region" aria-label="Destinatários de alertas">
          <table className="equipment-table"><thead><tr><th>Nome / ID</th><th>Canal / destino</th><th>Atividade</th><th>Atualizado em</th><th>Ações</th></tr></thead>
            <tbody>{page.items.map(recipient => <tr key={recipient.id}><th scope="row" className="preserve-text">{recipient.name}<small>ID {recipient.id}</small></th>
              <td className="preserve-text">{recipient.channel}{!supported(recipient.channel) && ' (legado)'}<small>{recipient.destination}</small></td>
              <td>{recipient.is_active ? 'Ativo' : 'Inativo'}</td><td>{localTime(recipient.updated_at)}</td>
              <td><div className="actions"><button className="secondary" disabled={editor !== null} onClick={() => { setMessage(''); setEditor(recipient.id); }}>Gerenciar destinatário {recipient.id}</button>
                {recipient.is_active && supported(recipient.channel) && <button className="secondary" disabled={editor !== null || testDisabled} onClick={() => onTest(recipient.id)}>Solicitar teste {recipient.id}</button>}
              </div></td></tr>)}</tbody>
          </table></div>}
        <div className="pagination"><button className="secondary" disabled={page.offset === 0} onClick={() => setQuery({ ...query, offset: Math.max(0, page.offset - page.limit) })}>Anterior</button>
          <p>Página {Math.floor(page.offset / page.limit) + 1} · até {page.limit} registros por página</p>
          <button className="secondary" disabled={page.total - page.offset <= page.limit} onClick={() => setQuery({ ...query, offset: page.offset + page.limit })}>Próxima</button></div>
      </>}</Result>
    </section>
  </div>;
}
