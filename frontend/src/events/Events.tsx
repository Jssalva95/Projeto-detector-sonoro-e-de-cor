import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth/context';
import { HistoryTab } from '../history/History';
import { localTime, localZone } from '../history/api';
import { eventsApi } from './api';
import { canAcknowledge, EventReview } from './review';
import { useLiveTarget } from '../realtime/context';
import type { UpdateTarget } from '../realtime/updates';

export function EventDetails({ id, close, changed }: { id: number; close: () => void; changed: () => void }) {
  const { controller, user } = useAuth();
  const review = useMemo(() => new EventReview(eventsApi(controller), id), [controller, id]);
  const state = useSyncExternalStore(review.subscribe, review.getSnapshot, review.getSnapshot);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); void review.refresh(); return review.cancel; }, [review]);
  const target = useMemo<UpdateTarget>(() => ({ refresh: review.refresh, subscribe: review.subscribe,
    status: () => { const s = review.getSnapshot(); return s.status === 'ready' && s.busy ? 'busy' : s.status; },
  }), [review]);
  useLiveTarget(target, { eventId: id });
  return <section className="panel event-detail" aria-labelledby="event-detail-title">
    <div className="section-heading"><h2 id="event-detail-title" tabIndex={-1} ref={heading}>Evento {id}</h2>
      <button className="secondary" onClick={close}>Fechar detalhes</button></div>
    {state.status === 'loading' ? <p role="status">Consultando evento…</p> : state.status === 'error' ? <>
      <p role="alert">{state.message}</p><button onClick={() => { void review.refresh(); }}>Consultar evento novamente</button>
    </> : <>
      <dl className="event-fields">
        <dt>Máquina / dispositivo</dt><dd><Link to={`/machines/${state.event.machine_id}`}>Máquina {state.event.machine_id}</Link> / Dispositivo {state.event.device_id}</dd>
        <dt>Tipo / severidade</dt><dd>{state.event.event_type} / {state.event.severity}</dd>
        <dt>Início / fim</dt><dd>{localTime(state.event.started_at)} / {localTime(state.event.ended_at)}</dd>
        <dt>Mensagem</dt><dd className="preserve-text">{state.event.message}</dd>
        <dt>Cor</dt><dd>{state.event.color ?? 'Não informada'}</dd>
        <dt>Som</dt><dd>{state.event.sound_detected === null ? 'Não informado' : state.event.sound_detected ? 'Detectado' : 'Não detectado'}</dd>
        <dt>Amplitude bruta / duração</dt><dd>{state.event.sound_amplitude ?? 'Não informada'} / {state.event.sound_duration_ms === null ? 'Não informada' : `${state.event.sound_duration_ms} ms`}</dd>
        <dt>UUID da ocorrência</dt><dd>{state.event.uuid}</dd>
        <dt>Registro criado em</dt><dd>{localTime(state.event.created_at)}</dd>
        <dt>Reconhecimento</dt><dd>{state.event.acknowledged ? `Reconhecido pelo usuário ${state.event.acknowledged_by}` : 'Não reconhecido'}
          {state.event.acknowledged && <span> · {localTime(state.event.acknowledged_at)}</span>}</dd>
      </dl>
      <p className="muted">Reconhecer registra ciência da ocorrência. Não encerra o evento nem altera o estado operacional da máquina. A amplitude é bruta, sem calibração em dB.</p>
      {state.confirmed && <p role="status">Reconhecimento confirmado pelo servidor. O primeiro responsável registrado é preservado.</p>}
      {state.failure && <p role="alert">{state.failure.message}</p>}
      <div className="actions">
        {canAcknowledge(user?.role) && !state.event.acknowledged && <button disabled={state.busy || state.failure?.uncertain}
          onClick={() => { void review.acknowledge(user?.role).then(updated => { if (updated) changed(); }); }}>
          {state.busy ? 'Reconhecendo…' : 'Reconhecer evento'}</button>}
        <button className="secondary" disabled={state.busy} onClick={() => { void review.refresh(); }}>Consultar evento novamente</button>
      </div>
      {!canAcknowledge(user?.role) && <p className="muted">Seu perfil permite somente consulta de eventos.</p>}
    </>}
  </section>;
}

export default function EventsPage() {
  const [selected, setSelected] = useState<number | null>(null), [revision, setRevision] = useState(0);
  const listHeading = useRef<HTMLHeadingElement>(null);
  return <div className="equipment-page"><div><h1>Eventos</h1>
    <p className="muted">Consulte ocorrências e registre seu reconhecimento. Horários em {localZone()}. O período aplicado é preservado nas atualizações.</p></div>
    {selected !== null && <EventDetails key={selected} id={selected} changed={() => setRevision(v => v + 1)} close={() => {
      setSelected(null); listHeading.current?.focus(); setRevision(v => v + 1);
    }} />}
    <section className="panel history-panel"><h2 ref={listHeading} tabIndex={-1}>Lista de eventos</h2>
      <HistoryTab tab="events" revision={revision} onSelect={setSelected} />
    </section>
  </div>;
}
