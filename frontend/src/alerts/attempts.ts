import type { SessionController } from '../auth/session';
import { count, record, timestamp } from '../dashboard/contracts';
import { arrayOf, id, invalid, nullable, routeId } from '../equipment/contracts';
import { enumValue } from '../history/contracts';
import { channels, type Channel } from './recipients';

export const attemptStatuses = ['PENDING', 'SENT', 'FAILED'] as const;
export type AttemptStatus = typeof attemptStatuses[number];
export type AttemptKind = 'alerts' | 'tests';
export interface Attempt { id: number; recipient_id: number; channel: Channel; status: AttemptStatus; created_at: string;
  attempt_started_at: string | null; sent_at: string | null; error_message: string | null }
export interface AlertAttempt extends Attempt { event_id: number }
export interface TestAttempt extends Attempt { uuid: string; requested_by: number }
export interface AttemptPage { total: number; limit: number; offset: number; items: (AlertAttempt | TestAttempt)[] }
export interface AttemptQuery { recipient_id?: number; event_id?: number; machine_id?: number; channel?: Channel; status?: AttemptStatus; offset: number }
export const errorLabels: Record<string, string> = {
  invalid_message: 'Mensagem inválida.', invalid_destination: 'Destino inválido.', invalid_email_input: 'Dados de email inválidos.',
  telegram_rejected: 'Telegram recusou o envio.', email_rejected: 'Servidor de email recusou o envio.',
  delivery_unconfirmed: 'Não foi possível confirmar a entrega. Não reenvie automaticamente.',
  email_connection_failed: 'Falha de conexão com o servidor de email.', email_tls_failed: 'Falha na conexão segura de email.',
  email_protocol_failed: 'Falha no protocolo de email.', email_auth_rejected: 'Autenticação de email recusada.',
  email_app_password_required: 'O servidor exige senha de aplicativo.', email_auth_unavailable: 'Autenticação de email indisponível.',
  email_auth_connection_failed: 'Conexão encerrada durante a autenticação de email.', requester_inactive: 'Solicitante inativo.',
  requester_not_admin: 'Solicitante sem perfil ADMIN.', recipient_inactive: 'Destinatário inativo.', recipient_identity_changed: 'Identidade do destinatário alterada.',
};
export function uuid(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) return invalid();
  return value.toLowerCase();
}
function base(value: unknown): Attempt {
  const d = record(value);
  const error = d.error_message === null ? null : typeof d.error_message === 'string'
    ? Object.hasOwn(errorLabels, d.error_message) ? d.error_message : 'delivery_unconfirmed' : invalid();
  return { id: id(d.id), recipient_id: id(d.recipient_id), channel: enumValue(d.channel, channels), status: enumValue(d.status, attemptStatuses),
    created_at: timestamp(d.created_at), attempt_started_at: nullable(d.attempt_started_at, timestamp), sent_at: nullable(d.sent_at, timestamp), error_message: error };
}
export function decodeAlert(value: unknown): AlertAttempt { const d = record(value); return { ...base(d), event_id: id(d.event_id) }; }
export function decodeTest(value: unknown): TestAttempt {
  const d = record(value), result = base(d);
  if (result.channel !== 'EMAIL' && result.channel !== 'TELEGRAM') return invalid();
  return { ...result, uuid: uuid(d.uuid), requested_by: id(d.requested_by) };
}
export function decodeAttemptPage(value: unknown, kind: AttemptKind): AttemptPage {
  const d = record(value), total = count(d.total), limit = count(d.limit), offset = count(d.offset);
  const items = arrayOf<AlertAttempt | TestAttempt>(d.items, kind === 'alerts' ? decodeAlert : decodeTest);
  if (!limit || limit > 200 || items.length > limit || items.length > Math.max(0, total - offset)) return invalid();
  return { total, limit, offset, items };
}
export function optionalId(value: string): number | undefined {
  if (value === '') return undefined;
  const result = routeId(value); if (!result) throw new Error('Informe IDs internos inteiros positivos válidos.'); return result;
}
export function attemptLabel(value: Attempt): string {
  if (value.status === 'SENT') return 'Aceito pelo provedor';
  if (value.status === 'FAILED') return 'Falha registrada';
  return value.attempt_started_at ? 'Iniciado; resultado ainda não confirmado' : 'Aguardando processamento';
}
export function attemptsApi(session: SessionController) {
  const path = (kind: AttemptKind) => kind === 'alerts' ? '/api/v1/alerts' : '/api/v1/alert-tests';
  return {
    list: (kind: AttemptKind, query: AttemptQuery, signal: AbortSignal) => session.request(path(kind), value => decodeAttemptPage(value, kind),
      { signal, query: { recipient_id: query.recipient_id, status: query.status, offset: query.offset, limit: 50,
        ...(kind === 'alerts' ? { event_id: query.event_id, machine_id: query.machine_id, channel: query.channel } : {}) } }),
    detail: (kind: AttemptKind, identifier: number, signal: AbortSignal) => session.request(path(kind) + '/' + identifier, value => {
      const result = kind === 'alerts' ? decodeAlert(value) : decodeTest(value); if (result.id !== identifier) return invalid(); return result;
    }, { signal }),
    createTest: (recipientId: number, identifier: string, userId: number) => session.request(`/api/v1/alert-recipients/${recipientId}/test`, value => {
      const result = decodeTest(value);
      if (result.uuid !== uuid(identifier) || result.recipient_id !== recipientId || result.requested_by !== userId) return invalid();
      return result;
    }, { method: 'POST', body: { uuid: identifier } }),
  };
}
export type AttemptsApi = ReturnType<typeof attemptsApi>;
