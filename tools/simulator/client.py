"""Simulator HTTP boundary: fixed isolated origin, no redirects or write retries."""

import math
import time
from typing import Callable

import httpx

from configuration import API_URL, Administrator


class ApiFailure(Exception):
    def __init__(self, code: str, *, status: int | None = None, uncertain: bool = False):
        super().__init__(code)
        self.code = code
        self.status = status
        self.uncertain = uncertain


def identifier(value: object) -> int:
    if type(value) is not int or not 0 < value <= 9223372036854775807:
        raise ApiFailure('invalid_response')
    return value


class ApiClient:
    def __init__(self, api_key: str, timeout: float, *, transport: httpx.BaseTransport | None = None,
                 clock: Callable[[], float] = time.monotonic):
        if not api_key.strip() or not math.isfinite(timeout) or timeout <= 0:
            raise ValueError('invalid_client_configuration')
        self._key = api_key
        self._access = ''
        self._refresh = ''
        self._expires_at = 0.0
        self._clock = clock
        self._http = httpx.Client(base_url=API_URL, timeout=timeout, trust_env=False,
                                  follow_redirects=False, transport=transport)

    def __enter__(self) -> 'ApiClient':
        return self

    def __exit__(self, *_: object) -> None:
        self._access = self._refresh = ''
        self._http.close()

    def _request(self, method: str, path: str, expected: int, *, payload: dict | None = None,
                 headers: dict[str, str] | None = None, mutation: bool = False) -> dict:
        try:
            response = self._http.request(method, path, json=payload, headers=headers)
        except httpx.TimeoutException:
            raise ApiFailure('http_timeout', uncertain=mutation) from None
        except httpx.RequestError:
            raise ApiFailure('http_transport_error', uncertain=mutation) from None
        if response.status_code != expected:
            # Never reproduce remote bodies, URLs or exception text containing secrets.
            status = response.status_code
            code = {401: 'authentication_rejected', 403: 'permission_denied',
                    409: 'conflict', 422: 'payload_rejected'}.get(status, 'unexpected_http_status')
            raise ApiFailure(code, status=status,
                             uncertain=mutation and status not in (400, 401, 403, 404, 409, 422))
        try:
            result = response.json()
            if not isinstance(result, dict):
                raise ValueError()
            return result
        except ValueError:
            raise ApiFailure('invalid_response', status=response.status_code, uncertain=mutation) from None

    def ready(self) -> None:
        self._request('GET', '/ready', 200)

    def _tokens(self, result: dict, requested_at: float, *, login: bool) -> None:
        access, expiry = result.get('access_token'), result.get('expires_in')
        refresh = result.get('refresh_token') if login else self._refresh
        if (not isinstance(access, str) or not access or not isinstance(refresh, str) or not refresh
                or result.get('token_type') != 'bearer' or type(expiry) is not int or expiry <= 0):
            raise ApiFailure('invalid_authentication_response')
        self._access, self._refresh = access, refresh
        self._expires_at = requested_at + expiry

    def login(self, admin: Administrator) -> None:
        self._access = self._refresh = ''
        started = self._clock()
        result = self._request('POST', '/api/v1/auth/login', 200,
                               payload={'email': admin.email, 'password': admin.password})
        self._tokens(result, started, login=True)
        user = self._request('GET', '/api/v1/auth/me', 200,
                             headers={'Authorization': 'Bearer ' + self._access})
        if user.get('role') != 'ADMIN' or user.get('is_active') is not True:
            self._access = self._refresh = ''
            raise ApiFailure('active_admin_required')

    def _authorization(self) -> dict[str, str]:
        if not self._access:
            raise ApiFailure('login_required')
        if self._clock() >= self._expires_at:
            started = self._clock()
            result = self._request('POST', '/api/v1/auth/refresh', 200,
                                   payload={'refresh_token': self._refresh})
            self._tokens(result, started, login=False)
        return {'Authorization': 'Bearer ' + self._access}

    def create_machine(self, payload: dict) -> int:
        result = self._request('POST', '/api/v1/machines', 201, payload=payload,
                               headers=self._authorization(), mutation=True)
        try:
            return identifier(result.get('id'))
        except ApiFailure:
            raise ApiFailure('invalid_response', uncertain=True) from None

    def get_machine(self, machine_id: int) -> dict:
        return self._request('GET', f'/api/v1/machines/{identifier(machine_id)}', 200,
                             headers=self._authorization())

    def get_device(self, device_id: int) -> dict:
        return self._request('GET', f'/api/v1/devices/{identifier(device_id)}', 200,
                             headers=self._authorization())

    def create_device(self, payload: dict) -> int:
        result = self._request('POST', '/api/v1/devices', 201, payload=payload,
                               headers=self._authorization(), mutation=True)
        try:
            device_id = identifier(result.get('id'))
            if identifier(result.get('machine_id')) != payload['machine_id']:
                raise ApiFailure('invalid_response')
            return device_id
        except ApiFailure:
            raise ApiFailure('invalid_response', uncertain=True) from None

    def heartbeat(self, payload: dict, *, device_id: int, machine_id: int) -> None:
        result = self._request('POST', '/api/v1/devices/heartbeat', 200, payload=payload,
                               headers={'X-API-Key': self._key}, mutation=True)
        if (type(result.get('id')) is not int or type(result.get('machine_id')) is not int
                or result.get('id') != device_id or result.get('machine_id') != machine_id
                or not result.get('last_seen_at')):
            raise ApiFailure('invalid_response', uncertain=True)

    def _create_occurrence(self, resource: str, payload: dict) -> int:
        result = self._request('POST', f'/api/v1/{resource}', 201, payload=payload,
                               headers={'X-API-Key': self._key}, mutation=True)
        try:
            occurrence_id = identifier(result.get('id'))
            if (result.get('uuid') != payload['uuid']
                    or identifier(result.get('machine_id')) != payload['machine_id']
                    or identifier(result.get('device_id')) != payload['device_id']):
                raise ApiFailure('invalid_response')
            return occurrence_id
        except ApiFailure:
            raise ApiFailure('invalid_response', uncertain=True) from None

    def create_reading(self, payload: dict) -> int:
        return self._create_occurrence('readings', payload)

    def create_event(self, payload: dict) -> int:
        # 9.3 only creates fresh UUIDs. Replays (HTTP 200) belong to the 9.4 tests.
        return self._create_occurrence('events', payload)

    def get_reading(self, reading_id: int) -> dict:
        return self._request('GET', f'/api/v1/readings/{identifier(reading_id)}', 200,
                             headers=self._authorization())

    def get_event(self, event_id: int) -> dict:
        return self._request('GET', f'/api/v1/events/{identifier(event_id)}', 200,
                             headers=self._authorization())

    def acknowledge(self, event_id: int) -> None:
        result = self._request('POST', f'/api/v1/events/{identifier(event_id)}/acknowledge', 200,
                               headers=self._authorization(), mutation=True)
        if (type(result.get('id')) is not int or result['id'] != event_id
                or result.get('acknowledged') is not True or not result.get('acknowledged_at')):
            raise ApiFailure('invalid_response', uncertain=True)

    def machine_state(self, machine_id: int) -> dict:
        result = self._request('GET', f'/api/v1/dashboard/machine-status?machine_id={identifier(machine_id)}',
                               200, headers=self._authorization())
        items = result.get('items')
        if not isinstance(items, list) or len(items) != 1 or not isinstance(items[0], dict):
            raise ApiFailure('invalid_operational_response')
        if type(items[0].get('machine_id')) is not int or items[0]['machine_id'] != machine_id:
            raise ApiFailure('invalid_operational_response')
        return items[0]
