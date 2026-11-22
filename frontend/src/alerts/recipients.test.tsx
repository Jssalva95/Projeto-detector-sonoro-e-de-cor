import { expect, test, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../App';
import { AuthProvider } from '../auth/context';
import { SessionController } from '../auth/session';
import { createApiClient } from '../api/client';
import { ApiError } from '../api/errors';
import { decodeRecipient, decodeRecipientPage, recipientPayload, recipientError, recipientsApi, type Recipient } from './recipients';

const time = '2026-11-22T16:00:00Z';
const row: Recipient = { id: 1, name: 'Fixture', channel: 'EMAIL', destination: 'fixture@example.invalid', is_active: false, created_at: time, updated_at: time };
const page = { total: 1, limit: 50, offset: 0, items: [row] };
function fixture(role: 'ADMIN' | 'OPERATOR' | 'VIEWER' = 'ADMIN') {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(row), { headers: { 'Content-Type': 'application/json' } }));
  const session = new SessionController({ restore: async () => ({ access_token: 'isolated-access', token_type: 'bearer', expires_in: 60,
    user: { id: 1, name: 'Fixture', email: 'fixture@example.invalid', role, is_active: true } }), login: async () => { throw new Error(); }, logout: async () => {} },
  createApiClient('https://api.example.invalid', fetcher), { now: Date.now, exclusive: work => work(), logoutPending: () => false, setLogoutPending: () => {}, notify: () => {} });
  return { session, fetcher, api: recipientsApi(session) };
}
test.each(['EMAIL','TELEGRAM','SMS','WHATSAPP'])('reads supported and legacy channel %s without discarding inactive records', channel => {
  expect(decodeRecipient({ ...row, channel }).channel).toBe(channel);
  expect(decodeRecipient(row).is_active).toBe(false);
});
test.each([{ id: 0 }, { id: Number.MAX_SAFE_INTEGER + 1 }, { channel: 'OTHER' }, { is_active: 'false' }, { destination: null }, { created_at: 'bad' }])('rejects malformed recipient %j', change => {
  expect(() => decodeRecipient({ ...row, ...change })).toThrow();
});
test('page preserves total beyond last offset and rejects impossible/duplicate data', () => {
  expect(decodeRecipientPage({ total: 1, limit: 50, offset: 50, items: [] }).total).toBe(1);
  for (const change of [{ total: -1 }, { total: 0 }, { limit: 0 }, { limit: 201 }, { offset: -1 }, { items: [row, row] }, { items: null }]) {
    expect(() => decodeRecipientPage({ ...page, ...change })).toThrow();
  }
});
test('decoder only exposes documented fields and never trusts arbitrary payload fields', () => {
  expect(decodeRecipient({ ...row, token: 'private', password: 'private' })).toEqual(row);
});
test('creation and changed-only PATCH preserve false without sending IDs or timestamps', () => {
  const fields = { name: row.name, channel: row.channel, destination: row.destination, is_active: row.is_active };
  expect(recipientPayload(fields)).toEqual(fields);
  expect(recipientPayload(row)).toEqual(fields);
  expect(recipientPayload({ ...fields, name: 'New' }, row)).toEqual({ name: 'New' });
  expect(recipientPayload(fields, { ...row, is_active: true })).toEqual({ is_active: false });
  expect(() => recipientPayload(fields, row)).toThrow('Nenhuma alteração');
});
test.each(['SMS','WHATSAPP'] as const)('legacy %s can only be deactivated', channel => {
  const legacy = { ...row, channel, is_active: true };
  expect(recipientPayload({ ...legacy, is_active: false }, legacy)).toEqual({ is_active: false });
  expect(() => recipientPayload(legacy)).toThrow();
  expect(() => recipientPayload(legacy, { ...legacy, is_active: false })).toThrow();
  expect(() => recipientPayload({ ...legacy, is_active: false, destination: 'other' }, legacy)).toThrow();
});
test('form rejects blank and control characters without rewriting destination', () => {
  for (const name of ['', '  ', 'a\nb', 'a\rb', 'a\0b']) expect(() => recipientPayload({ ...row, name })).toThrow();
  for (const destination of ['', '  ', 'a\nb']) expect(() => recipientPayload({ ...row, destination })).toThrow();
});
test('conflict explains immutable identity, while uncertain failures block another write', () => {
  expect(recipientError(new ApiError('http','Conflict',409))).toMatchObject({ uncertain: false, message: expect.stringContaining('Canal e destino') });
  for (const error of [new ApiError('network','Network'),new ApiError('invalid_response','Invalid'),new ApiError('http','Unavailable',503)]) expect(recipientError(error).uncertain).toBe(true);
  expect(recipientError(new ApiError('http','Forbidden',403)).uncertain).toBe(false);
});
test.each(['ADMIN','OPERATOR','VIEWER'] as const)('route and navigation require ADMIN: %s', async role => {
  const { session, fetcher } = fixture(role); await session.restore();
  const html = renderToStaticMarkup(<AuthProvider controller={session}><MemoryRouter initialEntries={['/alerts']}><App /></MemoryRouter></AuthProvider>);
  expect(html.includes('Novo destinatário')).toBe(role === 'ADMIN');
  expect(html.includes('href="/alerts"')).toBe(role === 'ADMIN');
  expect(html.includes('Acesso restrito')).toBe(role !== 'ADMIN');
  expect(fetcher).not.toHaveBeenCalled();
});
test('list uses documented filters, including false, and exact pagination envelope', async () => {
  const f = fixture(); f.fetcher.mockResolvedValueOnce(new Response(JSON.stringify(page), { headers: { 'Content-Type': 'application/json' } }));
  const result = await f.api.list({ channel: 'EMAIL', is_active: false, offset: 50 }, new AbortController().signal);
  expect(result).toEqual(page);
  const url = new URL(String(f.fetcher.mock.calls[0][0]));
  expect(url.pathname).toBe('/api/v1/alert-recipients');
  expect(Object.fromEntries(url.searchParams)).toEqual({ channel: 'EMAIL', is_active: 'false', offset: '50', limit: '50' });
});
test('writes use only POST/PATCH and never retry automatically after network uncertainty', async () => {
  const f = fixture(); await f.api.save(1, { is_active: false });
  expect(f.fetcher.mock.calls[0][1]?.method).toBe('PATCH');
  expect(JSON.parse(String(f.fetcher.mock.calls[0][1]?.body))).toEqual({ is_active: false });
  f.fetcher.mockRejectedValueOnce(new TypeError('isolated network failure'));
  await expect(f.api.save(null, { name: 'New', channel: 'EMAIL', destination: row.destination, is_active: true })).rejects.toBeInstanceOf(ApiError);
  expect(f.fetcher).toHaveBeenCalledTimes(2); expect(f.fetcher.mock.calls[1][1]?.method).toBe('POST');
});
