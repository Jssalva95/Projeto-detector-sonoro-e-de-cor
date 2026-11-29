import type { SessionController } from '../auth/session';
import { decodeUser } from '../auth/contracts';
import { record } from '../dashboard/contracts';
import { bool } from '../equipment/contracts';

export interface OperationalSettings {
  email_enabled: boolean;
  telegram_enabled: boolean;
  alert_cooldown_seconds: number | null;
  alert_poll_interval_seconds: number | null;
  alert_test_cooldown_seconds: number | null;
}

export function decodeSettings(value: unknown): OperationalSettings {
  const data = record(value);
  const email = bool(data.email_enabled), telegram = bool(data.telegram_enabled);
  const active = email || telegram;
  function interval(value: unknown, positive = false): number | null {
    if (!active && value === null) return null;
    if (!active || typeof value !== 'number' || !Number.isFinite(value) || (positive ? value <= 0 : value < 0)) {
      throw new Error('Invalid settings response');
    }
    return value;
  }
  return {
    email_enabled: email, telegram_enabled: telegram,
    alert_cooldown_seconds: interval(data.alert_cooldown_seconds),
    alert_poll_interval_seconds: interval(data.alert_poll_interval_seconds, true),
    alert_test_cooldown_seconds: interval(data.alert_test_cooldown_seconds),
  };
}

export function ownAccount(controller: SessionController, userId: number, signal: AbortSignal) {
  return controller.request('/api/v1/auth/me', value => {
    const user = decodeUser(value);
    if (user.id !== userId || !user.is_active) throw new Error('Invalid account response');
    return user;
  }, { signal });
}

export function operationalSettings(controller: SessionController, signal: AbortSignal) {
  return controller.request('/api/v1/settings', decodeSettings, { signal });
}
