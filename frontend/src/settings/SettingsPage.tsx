import { useCallback } from 'react';
import { useAuth } from '../auth/context';
import { AccountFields } from '../auth/AccountFields';
import { Result } from '../dashboard/components';
import { useResource } from '../dashboard/useResource';
import { operationalSettings, ownAccount } from './api';

function Account({ userId }: { userId: number }) {
  const { controller } = useAuth();
  const load = useCallback((signal: AbortSignal) => ownAccount(controller, userId, signal), [controller, userId]);
  const { state, refresh } = useResource(load);
  return <section className="panel" aria-labelledby="account-title">
    <div className="section-heading"><h2 id="account-title">Minha conta</h2>
      <button className="secondary" disabled={state.status === 'loading'} onClick={() => { void refresh(); }}>Atualizar conta</button></div>
    <p className="muted">Informações da sua conta, disponíveis apenas para consulta.</p>
    <Result state={state} retry={refresh}>{user => <AccountFields user={user} />}</Result>
  </section>;
}

function seconds(value: number | null) {
  return value === null ? 'Não aplicável com canais desabilitados' : `${new Intl.NumberFormat('pt-BR', { maximumSignificantDigits: 21 }).format(value)} s`;
}

function OperationalPanel() {
  const { controller } = useAuth();
  const load = useCallback((signal: AbortSignal) => operationalSettings(controller, signal), [controller]);
  const { state, refresh } = useResource(load);
  return <section className="panel" aria-labelledby="operational-title">
    <div className="section-heading"><h2 id="operational-title">Parâmetros operacionais</h2>
      <button className="secondary" disabled={state.status === 'loading'} onClick={() => { void refresh(); }}>Atualizar parâmetros</button></div>
    <p className="muted">Configuração carregada pela API. Canais habilitados não confirmam conexão com o provedor nem entrega de mensagens.</p>
    <Result state={state} retry={refresh}>{data => <dl>
      <dt>Email</dt><dd>{data.email_enabled ? 'Habilitado' : 'Desabilitado'}</dd>
      <dt>Telegram</dt><dd>{data.telegram_enabled ? 'Habilitado' : 'Desabilitado'}</dd>
      <dt>Intervalo entre alertas</dt><dd>{seconds(data.alert_cooldown_seconds)}</dd>
      <dt>Consulta da fila de alertas</dt><dd>{seconds(data.alert_poll_interval_seconds)}</dd>
      <dt>Intervalo entre testes de envio</dt><dd>{seconds(data.alert_test_cooldown_seconds)}</dd>
    </dl>}</Result>
    <p className="muted">Valores em segundos. Um intervalo entre envios de 0 s indica ausência desse tempo de espera. Esta consulta não confirma que o worker esteja em execução ou tenha carregado os mesmos valores.</p>
  </section>;
}

export default function SettingsPage() {
  const { user } = useAuth();
  if (!user) return null;
  return <section className="equipment-page">
    <h1>Configurações</h1>
    <Account key={`${user.id}:${user.role}`} userId={user.id} />
    {user.role === 'ADMIN' && <OperationalPanel key={user.id} />}
  </section>;
}
