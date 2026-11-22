import { ApiError } from '../api/errors';
import type { SessionController } from '../auth/session';
import { count, record, timestamp } from '../dashboard/contracts';
import { arrayOf, bool, changedFields, id, text } from '../equipment/contracts';
import { mutationError } from '../equipment/mutation';

export const channels = ['EMAIL', 'TELEGRAM', 'SMS', 'WHATSAPP'] as const;
export type Channel = typeof channels[number];
export type SupportedChannel = 'EMAIL' | 'TELEGRAM';
export interface RecipientData { name: string; channel: Channel; destination: string; is_active: boolean }
export interface Recipient extends RecipientData { id: number; created_at: string; updated_at: string }
export interface RecipientPage { total: number; limit: number; offset: number; items: Recipient[] }
export interface RecipientQuery { channel?: Channel; is_active?: boolean; offset: number }
export type RecipientWrite = Partial<Omit<RecipientData, 'channel'>> & { channel?: SupportedChannel };
export const supported = (value: Channel): value is SupportedChannel => value === 'EMAIL' || value === 'TELEGRAM';
const invalid = (): never => { throw new Error('Invalid recipient response'); };
export function decodeRecipient(value: unknown): Recipient {
  const d = record(value);
  if (!channels.some(channel => channel === d.channel)) return invalid();
  return { id: id(d.id), name: text(d.name), channel: d.channel as Channel, destination: text(d.destination),
    is_active: bool(d.is_active), created_at: timestamp(d.created_at), updated_at: timestamp(d.updated_at) };
}
export function decodeRecipientPage(value: unknown): RecipientPage {
  const d = record(value), total = count(d.total), limit = count(d.limit), offset = count(d.offset);
  const items = arrayOf(d.items, decodeRecipient);
  if (!limit || limit > 200 || items.length > limit || items.length > Math.max(0, total - offset)) return invalid();
  return { total, limit, offset, items };
}
/** Only changed fields are sent. Legacy channels may only be deactivated here. */
export function recipientPayload(fields: RecipientData, before?: Recipient): RecipientWrite {
  if (before && !supported(before.channel)) {
    if (fields.name !== before.name || fields.channel !== before.channel || fields.destination !== before.destination
      || fields.is_active || !before.is_active) throw new Error('Este canal permite somente desativar o destinatário.');
    return { is_active: false };
  }
  if (!supported(fields.channel)) throw new Error('Selecione EMAIL ou TELEGRAM.');
  if (!fields.name.trim() || /[\0\r\n]/.test(fields.name)) throw new Error('Informe um nome válido, sem quebras de linha.');
  if (!fields.destination.trim() || /[\0\r\n]/.test(fields.destination)) throw new Error('Informe um destino válido, sem quebras de linha.');
  const data = { name: fields.name, channel: fields.channel, destination: fields.destination, is_active: fields.is_active };
  const payload = before ? changedFields<RecipientData>(before, data) as RecipientWrite : data;
  if (!Object.keys(payload).length) throw new Error('Nenhuma alteração para salvar.');
  return payload;
}
export function recipientError(error: unknown): ReturnType<typeof mutationError> {
  if (error instanceof ApiError && error.status === 409) return { uncertain: false,
    message: 'Este destinatário possui tentativas registradas. Canal e destino não podem ser alterados. Você pode mudar nome ou atividade; para outro destino, cadastre um novo destinatário e desative o anterior.' };
  return mutationError(error);
}
export function recipientsApi(session: SessionController) {
  return {
    list: (query: RecipientQuery, signal: AbortSignal) => session.request('/api/v1/alert-recipients', decodeRecipientPage,
      { signal, query: { ...query, limit: 50 } }),
    detail: (recipientId: number, signal: AbortSignal) => session.request(`/api/v1/alert-recipients/${recipientId}`, decodeRecipient, { signal }),
    save: (recipientId: number | null, payload: RecipientWrite) => session.request(recipientId === null ? '/api/v1/alert-recipients' : `/api/v1/alert-recipients/${recipientId}`,
      decodeRecipient, { method: recipientId === null ? 'POST' : 'PATCH', body: { ...payload } }),
  };
}
export type RecipientsApi = ReturnType<typeof recipientsApi>;
