"""9.2 contracts with HTTPX MockTransport and real local journals; no network."""

from contextlib import redirect_stdout
from dataclasses import asdict
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
from uuid import uuid4

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import admin
from client import ApiClient, ApiFailure
import configuration
from configuration import Administrator, Profile
import environment
import runner
from runner import Equipment, Journal, execute, heartbeat_run, provision
import simulate


def profile() -> Profile:
    return Profile.load(environment.HERE / 'profiles/initial.json')


ADMIN = Administrator('Test fixture', 'test@example.invalid', 'fixture-secret-password')
TOKENS = {'access_token': 'fixture-access', 'refresh_token': 'fixture-refresh',
          'token_type': 'bearer', 'expires_in': 1800}


class Clock:
    def __init__(self):
        self.now = 0.0

    def __call__(self):
        return self.now

    def sleep(self, seconds):
        self.now += seconds


class ProfileTests(unittest.TestCase):
    def test_rejects_incomplete_invalid_and_nonfinite_profiles(self):
        original = asdict(profile())
        mutations = [lambda x: x.pop('http_timeout_seconds'),
                     lambda x: x.update(machine_count=True), lambda x: x.update(machine_count=0),
                     lambda x: x.update(devices_per_machine=1.1),
                     lambda x: x.update(simulation_only=False), lambda x: x.update(schema_version=True),
                     lambda x: x.update(profile=''), lambda x: x.update(password='private')]
        for key in ('duration_seconds', 'reading_interval_seconds',
                    'heartbeat_interval_seconds', 'http_timeout_seconds'):
            for value in (True, 0, -1, float('inf'), float('nan'), '10'):
                mutations.append(lambda x, k=key, v=value: x.update({k: v}))
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'profile.json'
            for index, mutate in enumerate(mutations):
                with self.subTest(case=index):
                    data = original.copy()
                    mutate(data)
                    path.write_text(json.dumps(data), encoding='utf-8')
                    with self.assertRaisesRegex(ValueError, '^invalid_profile$'):
                        Profile.load(path)

    def test_preview_does_not_use_docker_credentials_network_or_write_reports(self):
        output = io.StringIO()
        with patch.object(sys, 'argv', ['simulate.py', 'preview', '--profile',
                                       str(environment.HERE / 'profiles/initial.json'), '--machine-status', 'NORMAL']), \
                patch.object(simulate, 'isolated_configuration') as isolation, \
                patch.object(Administrator, 'load') as credentials, \
                patch.object(simulate, 'ApiClient') as client, \
                patch.object(simulate, 'Journal') as journal, redirect_stdout(output):
            self.assertEqual(simulate.main(), 0)
        for dependency in (isolation, credentials, client, journal):
            dependency.assert_not_called()
        data = json.loads(output.getvalue())
        self.assertEqual(data['creates'], {'machines': 1, 'devices': 1})
        self.assertEqual(data['scenario'], 'HEARTBEAT_ONLY')
        self.assertFalse(data['writes_events'])

    def test_invalid_isolation_prevents_credentials_or_http_run(self):
        with patch.object(sys, 'argv', ['simulate.py', 'run', '--profile',
                                       str(environment.HERE / 'profiles/initial.json'), '--machine-status', 'NORMAL']), \
                patch.object(simulate, 'isolated_configuration', side_effect=ValueError('private')), \
                patch.object(Administrator, 'load') as credentials, \
                patch.object(simulate, 'ApiClient') as client, \
                patch.object(sys, 'stderr', io.StringIO()) as errors:
            self.assertEqual(simulate.main(), 1)
        credentials.assert_not_called()
        client.assert_not_called()
        self.assertNotIn('private', errors.getvalue())


class AdminTests(unittest.TestCase):
    def test_invalid_admin_file_and_isolation_fail_before_seed(self):
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / '.env.admin'
            for content in ('ADMIN_NAME=Only name\n',
                            'ADMIN_NAME=x\nADMIN_EMAIL=x\nADMIN_PASSWORD=private\nADMIN_PASSWORD=other\n'):
                target.write_text(content, encoding='utf-8')
                with patch.object(configuration, 'ADMIN_FILE', target):
                    with self.assertRaisesRegex(ValueError, '^invalid_simulation_admin_file$'):
                        Administrator.load()
        with patch.object(admin, 'isolated_configuration', side_effect=ValueError('invalid')), \
                patch.object(environment, 'compose') as call:
            with self.assertRaises(ValueError):
                admin.seed()
        call.assert_not_called()

    def test_exclusive_generation_and_literal_loading(self):
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / '.env.admin'
            with patch.object(admin, 'ADMIN_FILE', target), patch.object(configuration, 'ADMIN_FILE', target):
                admin.initialize()
                account = Administrator.load()
                first = target.read_text(encoding='utf-8')
                self.assertIn('SIMULACAO', account.name)
                self.assertTrue(account.email.endswith('@example.invalid'))
                self.assertGreaterEqual(len(account.password), 64)
                self.assertNotIn(account.password, repr(account))
                with self.assertRaises(FileExistsError):
                    admin.initialize()
                self.assertEqual(target.read_text(encoding='utf-8'), first)
                target.write_text('ADMIN_NAME=Example\nADMIN_EMAIL=test@example.invalid\nADMIN_PASSWORD=$literal#value=ok\n', encoding='utf-8')
                self.assertEqual(Administrator.load().password, '$literal#value=ok')

    def test_seed_validates_then_uses_existing_seed_with_stdin_secrets(self):
        order = []
        with patch.object(admin, 'isolated_configuration', side_effect=lambda: order.append('validated')), \
                patch.object(Administrator, 'load', return_value=ADMIN), \
                patch.object(environment, 'compose', side_effect=lambda *a, **kw: order.append('seed')) as call:
            admin.seed()
        self.assertEqual(order, ['validated', 'seed'])
        self.assertIn('app.seed_admin', call.call_args.args[-1])
        self.assertNotIn(ADMIN.password, repr(call.call_args.args))
        self.assertEqual(json.loads(call.call_args.kwargs['input_text'])['ADMIN_PASSWORD'], ADMIN.password)


class ClientTests(unittest.TestCase):
    def client(self, handler, clock=None):
        return ApiClient('fixture-device-key', 10, transport=httpx.MockTransport(handler), clock=clock or Clock())

    def test_login_refresh_and_credentials_are_scoped_to_each_operation(self):
        calls = []
        clock = Clock()

        def handler(request):
            calls.append(request)
            path = request.url.path
            self.assertEqual(request.url.host, '127.0.0.2')
            self.assertEqual(request.url.port, 8001)
            self.assertEqual(request.extensions['timeout']['read'], 10)
            if path.endswith('/login'):
                self.assertEqual(json.loads(request.content), {'email': ADMIN.email, 'password': ADMIN.password})
                self.assertNotIn('authorization', request.headers)
                return httpx.Response(200, json=TOKENS)
            if path.endswith('/me'):
                self.assertEqual(request.headers['authorization'], 'Bearer fixture-access')
                return httpx.Response(200, json={'role': 'ADMIN', 'is_active': True})
            if path.endswith('/refresh'):
                self.assertEqual(json.loads(request.content), {'refresh_token': 'fixture-refresh'})
                self.assertNotIn('authorization', request.headers)
                return httpx.Response(200, json={**TOKENS, 'access_token': 'new-access'})
            if path.endswith('/machines'):
                self.assertEqual(request.headers['authorization'], 'Bearer new-access')
                self.assertNotIn('x-api-key', request.headers)
                return httpx.Response(201, json={'id': 321})
            if path.endswith('/heartbeat'):
                self.assertNotIn('authorization', request.headers)
                self.assertEqual(request.headers['x-api-key'], 'fixture-device-key')
                return httpx.Response(200, json={'id': 654, 'machine_id': 321, 'last_seen_at': '2026-12-02T00:00:00Z'})
            self.fail('unexpected request')

        with self.client(handler, clock) as client:
            client.login(ADMIN)
            clock.now = 1800
            self.assertEqual(client.create_machine({'status': 'NORMAL'}), 321)
            client.heartbeat({'device_uid': 'SIM-d', 'serial_number': 'SIM-m'}, device_id=654, machine_id=321)
        self.assertEqual(len(calls), 5)
        self.assertEqual(client._access, '')
        self.assertEqual(client._refresh, '')

    def test_non_admin_inactive_and_malformed_login_rejected(self):
        for user in ({'role': 'VIEWER', 'is_active': True}, {'role': 'ADMIN', 'is_active': False}):
            with self.subTest(user=user), self.client(lambda req: httpx.Response(200, json=TOKENS if req.url.path.endswith('/login') else user)) as client:
                with self.assertRaisesRegex(ApiFailure, 'active_admin_required'):
                    client.login(ADMIN)
        for body in ({}, {**TOKENS, 'expires_in': True}, {**TOKENS, 'token_type': 'refresh'}):
            with self.subTest(body=body), self.client(lambda req: httpx.Response(200, json=body)) as client:
                with self.assertRaisesRegex(ApiFailure, 'invalid_authentication_response'):
                    client.login(ADMIN)

    def test_denied_refresh_does_not_attempt_create(self):
        calls = []
        clock = Clock()

        def handler(req):
            calls.append(req.url.path)
            if req.url.path.endswith('/login'):
                return httpx.Response(200, json=TOKENS)
            if req.url.path.endswith('/me'):
                return httpx.Response(200, json={'role': 'ADMIN', 'is_active': True})
            return httpx.Response(401, json={'detail': 'private refresh token'})

        with self.client(handler, clock) as client:
            client.login(ADMIN)
            clock.now = 1800
            with self.assertRaisesRegex(ApiFailure, '^authentication_rejected$'):
                client.create_machine({})
        self.assertEqual(calls[-1], '/api/v1/auth/refresh')
        self.assertEqual(len(calls), 3)

    def test_invalid_creation_ids_are_uncertain_and_never_used_as_internal_ids(self):
        for value in (True, 0, -1, '1', None, 9223372036854775808):
            def handler(req):
                if req.url.path.endswith('/login'):
                    return httpx.Response(200, json=TOKENS)
                if req.url.path.endswith('/me'):
                    return httpx.Response(200, json={'role': 'ADMIN', 'is_active': True})
                return httpx.Response(201, json={'id': value})

            with self.subTest(value=value), self.client(handler) as client:
                client.login(ADMIN)
                with self.assertRaises(ApiFailure) as error:
                    client.create_machine({})
                self.assertTrue(error.exception.uncertain)

    def test_unlogged_client_cannot_write_and_cross_machine_response_is_uncertain(self):
        calls = []

        def handler(req):
            calls.append(req)
            if req.url.path.endswith('/login'):
                return httpx.Response(200, json=TOKENS)
            if req.url.path.endswith('/me'):
                return httpx.Response(200, json={'role': 'ADMIN', 'is_active': True})
            return httpx.Response(201, json={'id': 8, 'machine_id': 99})

        with self.client(handler) as client:
            with self.assertRaisesRegex(ApiFailure, 'login_required'):
                client.create_machine({})
            self.assertEqual(calls, [])
            client.login(ADMIN)
            with self.assertRaises(ApiFailure) as error:
                client.create_device({'machine_id': 1})
            self.assertTrue(error.exception.uncertain)

    def test_get_equipment_uses_validated_internal_ids_and_access_only(self):
        calls = []

        def handler(req):
            calls.append(req)
            if req.url.path.endswith('/login'):
                return httpx.Response(200, json=TOKENS)
            if req.url.path.endswith('/me'):
                return httpx.Response(200, json={'role': 'ADMIN', 'is_active': True})
            self.assertEqual(req.method, 'GET')
            self.assertEqual(req.headers['Authorization'], 'Bearer fixture-access')
            self.assertNotIn('X-API-Key', req.headers)
            return httpx.Response(200, json={'id': int(req.url.path.rsplit('/', 1)[1])})

        with self.client(handler) as client:
            client.login(ADMIN)
            self.assertEqual(client.get_machine(123)['id'], 123)
            self.assertEqual(client.get_device(456)['id'], 456)
            with self.assertRaises(ApiFailure):
                client.get_machine('http://localhost:8000')
        self.assertEqual(len(calls), 4)

    def test_http_rejections_redirects_and_unavailable_server_are_not_retried(self):
        for status in (401, 403, 409, 422, 302, 500):
            calls = []

            def handler(req):
                calls.append(req)
                return httpx.Response(status, headers={'location': 'http://localhost:8000/private'},
                                      text='fixture-device-key fixture-access private')

            with self.subTest(status=status), self.client(handler) as client:
                with self.assertRaises(ApiFailure) as error:
                    client.heartbeat({}, device_id=1, machine_id=2)
                self.assertEqual(error.exception.status, status)
                self.assertEqual(error.exception.uncertain, status in (302, 500))
                self.assertNotIn('private', str(error.exception))
            self.assertEqual(len(calls), 1)

    def test_transport_and_bad_success_response_preserve_uncertainty_without_retry(self):
        for failure in ('timeout', 'transport', 'json', 'schema'):
            calls = []

            def handler(req):
                calls.append(req)
                if failure == 'timeout':
                    raise httpx.ReadTimeout('private', request=req)
                if failure == 'transport':
                    raise httpx.ConnectError('private', request=req)
                return httpx.Response(200, text='private') if failure == 'json' else httpx.Response(200, json={'id': True})

            with self.subTest(failure=failure), self.client(handler) as client:
                with self.assertRaises(ApiFailure) as error:
                    client.heartbeat({}, device_id=1, machine_id=2)
                self.assertTrue(error.exception.uncertain)
                self.assertNotIn('private', str(error.exception))
            self.assertEqual(len(calls), 1)


class RunnerTests(unittest.TestCase):
    def test_provision_uses_returned_ids_and_correct_heartbeat_identifiers(self):
        requests = []
        clock = Clock()

        def handler(req):
            requests.append(req)
            data = json.loads(req.content) if req.content else {}
            if req.url.path.endswith('/login'):
                return httpx.Response(200, json=TOKENS)
            if req.url.path.endswith('/me'):
                return httpx.Response(200, json={'role': 'ADMIN', 'is_active': True})
            if req.url.path.endswith('/machines'):
                self.assertEqual(data['block'], 'SIMULACAO')
                self.assertEqual(data['status'], 'NORMAL')
                self.assertTrue(data['serial_number'].startswith('SIM-'))
                return httpx.Response(201, json={'id': 1234})
            if req.url.path.endswith('/devices'):
                self.assertEqual(data['machine_id'], 1234)
                return httpx.Response(201, json={'id': 9876, 'machine_id': 1234})
            self.assertEqual(req.url.path, '/api/v1/devices/heartbeat')
            self.assertEqual(set(data), {'device_uid', 'serial_number'})
            self.assertEqual(data['device_uid'], data['serial_number'] + '-D1')
            return httpx.Response(200, json={'id': 9876, 'machine_id': 1234, 'last_seen_at': '2026-12-02T00:00:00Z'})

        with tempfile.TemporaryDirectory() as folder:
            with Journal(Path(folder), uuid4()) as journal, ApiClient('fixture-key', 10, transport=httpx.MockTransport(handler), clock=clock) as client:
                client.login(ADMIN)
                equipment = provision(client, profile(), uuid4(), 'NORMAL', journal)
                self.assertEqual(equipment[0].device_id, 9876)
                self.assertEqual(heartbeat_run(client, equipment, profile(), journal, clock=clock, sleep=clock.sleep), 6)
            self.assertEqual(clock.now, 60)
            text = journal.path.read_text(encoding='utf-8')
            self.assertNotIn('fixture-', text)
            records = [json.loads(line) for line in text.splitlines()]
            self.assertEqual(sum(row['kind'] == 'heartbeat_ok' for row in records), 6)
            self.assertFalse(any('/events' in str(req.url) or '/readings' in str(req.url) for req in requests))

    def test_slow_requests_skip_slots_and_deadline_prevents_next_device(self):
        clock = Clock()
        sent_at = []

        class SlowClient:
            def heartbeat(self, *args, **kwargs):
                sent_at.append(clock.now)
                clock.now += 25

        items = [Equipment(1, 2, 'SIM-m', 'SIM-d')]
        with tempfile.TemporaryDirectory() as folder, Journal(Path(folder), uuid4()) as journal:
            self.assertEqual(heartbeat_run(SlowClient(), items, profile(), journal, clock=clock, sleep=clock.sleep), 2)
        self.assertEqual(sent_at, [0, 30])
        self.assertEqual(clock.now, 60)
        clock.now = 0
        sent_at.clear()
        with tempfile.TemporaryDirectory() as folder, Journal(Path(folder), uuid4()) as journal:
            self.assertEqual(heartbeat_run(SlowClient(), items * 4, profile(), journal, clock=clock, sleep=clock.sleep), 3)
        self.assertEqual(sent_at, [0, 25, 50])  # Last in-flight request ends at 75; fourth is not sent.

    def test_interrupted_or_failed_run_retains_partial_equipment_and_intent(self):
        for failure in ('timeout', 'interrupt'):
            def handler(req):
                if req.url.path == '/ready':
                    return httpx.Response(200, json={'status': 'ok'})
                if req.url.path.endswith('/login'):
                    return httpx.Response(200, json=TOKENS)
                if req.url.path.endswith('/me'):
                    return httpx.Response(200, json={'role': 'ADMIN', 'is_active': True})
                if req.url.path.endswith('/machines'):
                    return httpx.Response(201, json={'id': 77})
                if failure == 'interrupt':
                    raise KeyboardInterrupt()
                raise httpx.ReadTimeout('fixture-secret-password', request=req)

            with self.subTest(failure=failure), tempfile.TemporaryDirectory() as folder:
                with Journal(Path(folder), uuid4()) as journal, ApiClient('fixture-key', 10, transport=httpx.MockTransport(handler)) as client, \
                        patch.object(runner, 'revision', return_value='test'), patch.object(runner, 'working_tree_dirty', return_value=True):
                    self.assertEqual(execute(client, ADMIN, profile(), uuid4(), 'NORMAL', journal), 130 if failure == 'interrupt' else 1)
                text = journal.path.read_text(encoding='utf-8')
                records = [json.loads(line) for line in text.splitlines()]
                self.assertTrue(any(row.get('machine_id') == 77 and row['kind'] == 'machine_created' for row in records))
                self.assertEqual(records[-2]['operation'], 'create_device')
                self.assertTrue(records[-1]['result_uncertain'])
                self.assertNotIn(ADMIN.password, text)

    def test_report_is_exclusive_and_flush_failure_prevents_http_mutation(self):
        run_id = uuid4()
        with tempfile.TemporaryDirectory() as folder:
            with Journal(Path(folder), run_id) as journal:
                with self.assertRaises(FileExistsError):
                    Journal(Path(folder), run_id)
                with patch.object(journal, 'write', side_effect=OSError('disk full')), \
                        patch.object(ApiClient, 'create_machine') as create:
                    with ApiClient('fixture-key', 10) as client:
                        with self.assertRaises(OSError):
                            provision(client, profile(), run_id, 'NORMAL', journal)
                create.assert_not_called()


if __name__ == '__main__':
    unittest.main()
