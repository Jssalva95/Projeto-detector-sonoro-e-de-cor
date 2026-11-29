import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, test, vi } from 'vitest';
import { App } from '../App';
import { AuthProvider } from '../auth/context';
import { AccountFields } from '../auth/AccountFields';
import type { Role, SessionUser } from '../auth/contracts';
import { SessionController } from '../auth/session';
import { createApiClient } from '../api/client';
import { decodeSettings, operationalSettings, ownAccount } from './api';

const user: SessionUser = { id: 1, name: 'Conta isolada', email: 'fixture@example.invalid', role: 'ADMIN', is_active: true };
const settings = { email_enabled: true, telegram_enabled: false, alert_cooldown_seconds: 300, alert_poll_interval_seconds: 10, alert_test_cooldown_seconds: 0 };
const disabled = { email_enabled: false, telegram_enabled: false, alert_cooldown_seconds: null, alert_poll_interval_seconds: null, alert_test_cooldown_seconds: null };
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

function fixture(role: Role = 'ADMIN') {
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => json(settings));
  const controller = new SessionController({
    restore: async () => ({ access_token: 'isolated', token_type: 'bearer', expires_in: 60, user: { ...user, role } }),
    login: async () => { throw new Error(); }, logout: async () => {},
  }, createApiClient('https://api.example.invalid', fetcher), {
    now: Date.now, exclusive: work => work(), logoutPending: () => false, setLogoutPending: () => {}, notify: () => {},
  });
  return { fetcher, controller };
}

test('settings allowlist preserves zero, fractions, disabled nulls and both channels', () => {
  expect(decodeSettings({ ...settings, SMTP_PASSWORD: 'private' })).toEqual(settings);
  expect(decodeSettings(disabled)).toEqual(disabled);
  expect(decodeSettings({ ...settings, email_enabled: false, telegram_enabled: true, alert_poll_interval_seconds: .5 }).alert_poll_interval_seconds).toBe(.5);
  expect(decodeSettings({ ...settings, telegram_enabled: true }).telegram_enabled).toBe(true);
});

test.each([
  { email_enabled: 'true' }, { telegram_enabled: undefined }, { alert_cooldown_seconds: -1 },
  { alert_cooldown_seconds: NaN }, { alert_cooldown_seconds: null }, { alert_poll_interval_seconds: 0 },
  { alert_poll_interval_seconds: Infinity }, { alert_test_cooldown_seconds: -1 },
  { alert_test_cooldown_seconds: undefined }, { alert_test_cooldown_seconds: '10' },
])('invalid settings are rejected without inventing defaults: %j', changes => {
  expect(() => decodeSettings({ ...settings, ...changes })).toThrow();
});

test('disabled channels require the null response produced by the backend', () => {
  expect(() => decodeSettings({ ...disabled, alert_cooldown_seconds: 0 })).toThrow();
});

test('settings and own-account queries use authenticated GET and strip extra private fields', async () => {
  const { controller, fetcher } = fixture(), signal = new AbortController().signal;
  expect(await operationalSettings(controller, signal)).toEqual(settings);
  fetcher.mockImplementation(async () => json({ ...user, password_hash: 'private' }));
  expect(await ownAccount(controller, 1, signal)).toEqual(user);
  expect(fetcher.mock.calls.map(call => String(call[0]))).toEqual(['https://api.example.invalid/api/v1/settings', 'https://api.example.invalid/api/v1/auth/me']);
  for (const [, options] of fetcher.mock.calls) {
    expect(options?.method ?? 'GET').toBe('GET'); expect(options?.body).toBeUndefined();
    expect(new Headers(options?.headers).get('Authorization')).toBe('Bearer isolated');
    expect(options?.cache).toBe('no-store');
  }
});

test.each([{ id: 2 }, { is_active: false }])('own-account rejects another identity or inactive account: %j', async changes => {
  const { controller, fetcher } = fixture();
  fetcher.mockImplementation(async () => json({ ...user, ...changes }));
  await expect(ownAccount(controller, 1, new AbortController().signal)).rejects.toMatchObject({ kind: 'invalid_response' });
});

test.each([403, 503])('settings errors %i are sanitized without a write or retry loop', async status => {
  const { controller, fetcher } = fixture();
  fetcher.mockImplementation(async () => json({ detail: 'private credentials' }, status));
  await expect(operationalSettings(controller, new AbortController().signal)).rejects.toMatchObject({ status });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test.each(['ADMIN', 'OPERATOR', 'VIEWER'] as const)('settings route is read-only and operational panel is ADMIN-only: %s', async role => {
  const { controller } = fixture(role); await controller.restore();
  const html = renderToStaticMarkup(<AuthProvider controller={controller}><MemoryRouter initialEntries={['/settings']}><App /></MemoryRouter></AuthProvider>);
  expect(html).toContain('Minha conta'); expect(html).toContain('href="/settings"');
  expect(html.includes('Parâmetros operacionais')).toBe(role === 'ADMIN');
  expect(html).not.toContain('<input'); expect(html).not.toContain('isolated');
});

test('shared account fields escape untrusted markup and preserve the session presentation', () => {
  const html = renderToStaticMarkup(<AccountFields user={{ ...user, name: '<script>private</script>' }} />);
  expect(html).not.toContain('<script>'); expect(html).toContain('Administrador'); expect(html).toContain(user.email);
});
