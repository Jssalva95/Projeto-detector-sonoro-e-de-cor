"""Synthetic-script regressions using the real HTTP client and a deterministic clock."""

from contextlib import redirect_stdout
from copy import deepcopy
from dataclasses import replace
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
from uuid import UUID, uuid4

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from client import ApiClient, ApiFailure
from configuration import Administrator, Profile
import environment
from runner import Equipment, Journal
from scenarios import Scenario, run_scenario
import simulate

PROFILE_FILE = environment.HERE / 'profiles/initial.json'
SCENARIO_FILE = environment.HERE / 'profiles/reference-cycle.json'


class Clock:
    def __init__(self):
        self.now = 0.0

    def __call__(self):
        return self.now

    def sleep(self, duration):
        self.now += duration


class FixtureServer:
    """Small HTTP oracle. Real API/PostgreSQL verification is a separate smoke test."""
    def __init__(self, clock):
        self.clock = clock
        self.requests = []
        self.events = {}
        self.readings = {}
        self.state = {'registered_status': 'NORMAL', 'operational_status': None,
                      'fault_active': None, 'availability': 'ONLINE', 'reason': 'INSUFFICIENT_EVIDENCE'}

    def __call__(self, request):
        self.requests.append((self.clock(), request))
        path = request.url.path
        body = json.loads(request.content) if request.content else None
        if path.endswith('/login'):
            return httpx.Response(200, json={'access_token': 'test-access', 'refresh_token': 'test-refresh',
                                           'token_type': 'bearer', 'expires_in': 1800})
        if path.endswith('/me'):
            return httpx.Response(200, json={'role': 'ADMIN', 'is_active': True})
        if path.endswith('/heartbeat'):
            return httpx.Response(200, json={'id': 89, 'machine_id': 41, 'last_seen_at': '2026-12-02T00:00:00Z'})
        if path.endswith('/machine-status'):
            return httpx.Response(200, json={'items': [{'machine_id': 41, **self.state}]})
        if path.endswith('/acknowledge'):
            event_id = int(path.split('/')[-2])
            self.events[event_id].update(acknowledged=True, acknowledged_at='2026-12-02T00:00:20Z')
            return httpx.Response(200, json=self.events[event_id])
        if path == '/api/v1/events' and request.method == 'POST':
            result = {'id': 100 + len(self.events), **body}
            self.events[result['id']] = result
            kind = body['event_type']
            states = {
                'FAULT_CONFIRMED': ('FAULT', True, 'ONLINE', 'ACTIVE_FAULT'),
                'FAULT_RECOVERED': ('NORMAL', False, 'ONLINE', 'RECOVERED_AND_ONLINE'),
                'DEVICE_OFFLINE': ('OFFLINE', False, 'OFFLINE', 'ALL_ACTIVE_DEVICES_OFFLINE'),
            }
            if kind in states:
                values = states[kind]
                self.state.update(zip(('operational_status', 'fault_active', 'availability', 'reason'), values))
            elif kind == 'DEVICE_ONLINE' and self.state['availability'] == 'OFFLINE':
                self.state.update(operational_status='NORMAL', availability='ONLINE', reason='RECOVERED_AND_ONLINE')
            return httpx.Response(201, json=result)
        if path == '/api/v1/readings' and request.method == 'POST':
            result = {'id': 200 + len(self.readings), **body}
            self.readings[result['id']] = result
            return httpx.Response(201, json=result)
        if path.startswith('/api/v1/readings/'):
            return httpx.Response(200, json=self.readings[int(path.split('/')[-1])])
        if path.startswith('/api/v1/events/'):
            return httpx.Response(200, json=self.events[int(path.split('/')[-1])])
        raise AssertionError('Unexpected simulator request')


class ScenarioValidationTests(unittest.TestCase):
    def test_invalid_script_is_rejected_before_execution(self):
        original = json.loads(SCENARIO_FILE.read_text(encoding='utf-8'))
        mutations = [
            lambda x: x.update(synthetic_only=False), lambda x: x.update(initial_online=False),
            lambda x: x.update(schema_version=True), lambda x: x.update(unexpected=True),
            lambda x: x.update(steps=[]), lambda x: x['steps'][1].update(at_reading_slot=0),
            lambda x: x['steps'][1].update(at_reading_slot=True),
            lambda x: x['steps'][1].update(at_reading_slot=12),
            lambda x: x['steps'][1].update(scenario='RECOVERY'),
            lambda x: x['steps'][1].update(scenario='ACKNOWLEDGE'),
            lambda x: x['steps'][1].update(scenario='RECONNECT'),
            lambda x: x['steps'][8].update(scenario='NORMAL'),
            lambda x: x['steps'][0].update(scenario='UNKNOWN'),
            lambda x: x['steps'][0]['expected'].update(fault_active=1),
            lambda x: x['steps'][0]['expected'].pop('reason'),
            lambda x: x['samples'].pop('RED_SOUND'),
            lambda x: x['samples'].update(BLUE_QUIET=[]),
            lambda x: x['samples']['BLUE_QUIET'][0].update(color='RED'),
            lambda x: x['samples']['BLUE_QUIET'][0].update(sound_detected=0),
            lambda x: x['samples']['BLUE_QUIET'][0].update(sound_amplitude=float('nan')),
            lambda x: x['samples']['BLUE_QUIET'][0].update(color_confidence=1.1),
            lambda x: x['samples']['BLUE_QUIET'][0].update(red_value=-1),
            lambda x: x['samples']['BLUE_QUIET'][0].update(red_value=2147483648),
            lambda x: x['samples']['BLUE_QUIET'][0].update(sound_duration_ms=True),
        ]
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'invalid.json'
            for index, mutate in enumerate(mutations):
                with self.subTest(case=index):
                    data = deepcopy(original)
                    mutate(data)
                    path.write_text(json.dumps(data), encoding='utf-8')
                    with self.assertRaisesRegex(ValueError, '^invalid_synthetic_scenario$'):
                        Scenario.load(path, Profile.load(PROFILE_FILE))

    def test_raw_amplitudes_and_large_rgb_are_not_normalized_or_capped_to_255(self):
        data = json.loads(SCENARIO_FILE.read_text(encoding='utf-8'))
        data['samples']['BLUE_QUIET'][0].update(sound_amplitude=-35, blue_value=4096)
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'data.json'
            path.write_text(json.dumps(data), encoding='utf-8')
            scenario = Scenario.load(path, Profile.load(PROFILE_FILE))
        self.assertEqual(scenario.samples['BLUE_QUIET'][0]['sound_amplitude'], -35)
        self.assertEqual(scenario.samples['BLUE_QUIET'][0]['blue_value'], 4096)

    def test_preview_is_explicit_without_network_or_files(self):
        output = io.StringIO()
        args = ['simulate.py', 'preview', '--profile', str(PROFILE_FILE),
                '--scenario-file', str(SCENARIO_FILE), '--machine-status', 'NORMAL']
        with patch.object(sys, 'argv', args), patch.object(simulate, 'isolated_configuration') as config, \
                patch.object(simulate, 'Journal') as journal, patch.object(simulate, 'ApiClient') as client, \
                redirect_stdout(output):
            self.assertEqual(simulate.main(), 0)
        config.assert_not_called()
        journal.assert_not_called()
        client.assert_not_called()
        data = json.loads(output.getvalue())
        self.assertTrue(data['writes_events'])
        self.assertFalse(data['starts_worker'])
        self.assertEqual(data['scenario_definition']['steps'][7]['at_seconds'], 35)
        self.assertEqual(data['scenario_definition']['steps'][8]['at_seconds'], 45)

    def test_short_profile_rejected_before_any_credentials_or_docker(self):
        with self.assertRaises(ValueError):
            Scenario.load(SCENARIO_FILE, replace(Profile.load(PROFILE_FILE), duration_seconds=50))


class ScenarioExecutionTests(unittest.TestCase):
    def execute_fixture(self, folder, *, handler=None, clock=None):
        clock = clock or Clock()
        server = FixtureServer(clock)
        transport = httpx.MockTransport(handler(server) if handler else server)
        profile = Profile.load(PROFILE_FILE)
        scenario = Scenario.load(SCENARIO_FILE, profile)
        with Journal(Path(folder), uuid4()) as journal, ApiClient('test-key', 10, transport=transport, clock=clock) as client:
            client.login(Administrator('fixture', 'test@example.invalid', 'test-password'))
            counts = run_scenario(client, [Equipment(41, 89, 'SIM-M', 'SIM-D')], profile,
                                  scenario, uuid4(), journal, clock=clock, sleep=clock.sleep)
        return counts, server, journal.path, clock

    def test_reference_counts_transitions_payloads_and_offline_suppression(self):
        with tempfile.TemporaryDirectory() as folder:
            counts, server, path, clock = self.execute_fixture(folder)
            records = [json.loads(line) for line in path.read_text(encoding='utf-8').splitlines()]
        self.assertEqual(counts, {'reading_count': 10, 'event_count': 7, 'heartbeat_count': 5,
                                  'acknowledgment_count': 1, 'verified_step_count': 10})
        self.assertEqual(clock.now, 60)
        self.assertEqual([e['event_type'] for e in server.events.values()],
                         ['DEVICE_ONLINE', 'COLOR_RED', 'ALARM_SOUND', 'FAULT_CONFIRMED',
                          'FAULT_RECOVERED', 'DEVICE_OFFLINE', 'DEVICE_ONLINE'])
        occurrences = list(server.events.values()) + list(server.readings.values())
        self.assertEqual(len({UUID(row['uuid']) for row in occurrences}), 17)
        self.assertTrue(all(row['machine_id'] == 41 and row['device_id'] == 89 for row in occurrences))
        self.assertEqual([t for t, req in server.requests if req.url.path.endswith('/heartbeat')], [0, 10, 20, 30, 50])
        self.assertFalse(any(35 <= t < 45 and req.url.path in ('/api/v1/readings', '/api/v1/devices/heartbeat')
                             for t, req in server.requests))
        self.assertEqual(sum(r['kind'] == 'reading_suppressed' for r in records), 2)
        self.assertEqual(sum(r['kind'] == 'heartbeat_suppressed' for r in records), 1)
        verified = [row for row in records if row['kind'] == 'state_verified']
        self.assertIsNone(verified[0]['state']['operational_status'])
        self.assertTrue(verified[4]['state']['fault_active'])  # Acknowledge is not recovery.
        self.assertEqual(verified[-1]['state']['operational_status'], 'NORMAL')  # UNKNOWN color is not status.
        for _, req in server.requests:
            if req.url.path in ('/api/v1/events', '/api/v1/readings', '/api/v1/devices/heartbeat'):
                self.assertEqual(req.headers['X-API-Key'], 'test-key')
                self.assertNotIn('Authorization', req.headers)
            elif req.url.path.endswith('/acknowledge'):
                self.assertEqual(req.content, b'')
                self.assertEqual(req.headers['Authorization'], 'Bearer test-access')
                self.assertNotIn('X-API-Key', req.headers)
        serialized = json.dumps(records)
        for private in ('test-access', 'test-refresh', 'test-password', 'test-key'):
            self.assertNotIn(private, serialized)

    def test_operational_mismatch_stops_without_silently_accepting_missing_fields(self):
        def handler(server):
            def respond(req):
                if req.url.path.endswith('/machine-status'):
                    return httpx.Response(200, json={'items': [{'machine_id': 41, 'registered_status': 'NORMAL'}]})
                return server(req)
            return respond

        with tempfile.TemporaryDirectory() as folder:
            with self.assertRaisesRegex(ApiFailure, 'operational_state_mismatch'):
                self.execute_fixture(folder, handler=handler)
            records = [json.loads(line) for line in next(Path(folder).glob('*.jsonl')).read_text().splitlines()]
            self.assertEqual(records[-1]['kind'], 'state_mismatch')

    def test_missed_transition_is_failure_not_catch_up_burst(self):
        clock = Clock()

        def handler(server):
            def respond(req):
                response = server(req)
                if req.url.path == '/api/v1/events':
                    clock.now += 6  # Longer than the initial 5 s phase.
                return response
            return respond

        with tempfile.TemporaryDirectory() as folder:
            with self.assertRaisesRegex(ApiFailure, 'scenario_schedule_overrun'):
                self.execute_fixture(folder, handler=handler, clock=clock)
            records = [json.loads(line) for line in next(Path(folder).glob('*.jsonl')).read_text().splitlines()]
            self.assertEqual(sum(row['kind'] == 'event_created' for row in records), 1)
            self.assertFalse(any(row['kind'] == 'reading_created' for row in records))

    def test_write_timeout_retains_original_uuid_payload_without_retry(self):
        calls = []

        def handler(server):
            def respond(req):
                if req.url.path == '/api/v1/readings':
                    calls.append(json.loads(req.content))
                    raise httpx.ReadTimeout('test-key', request=req)
                return server(req)
            return respond

        with tempfile.TemporaryDirectory() as folder:
            with self.assertRaises(ApiFailure) as error:
                self.execute_fixture(folder, handler=handler)
            self.assertTrue(error.exception.uncertain)
            records = [json.loads(line) for line in next(Path(folder).glob('*.jsonl')).read_text().splitlines()]
        self.assertEqual(len(calls), 1)
        self.assertEqual(records[-1]['operation'], 'create_reading')
        self.assertEqual(records[-1]['payload'], calls[0])

    def test_slow_disk_cannot_start_http_write_after_step_boundary(self):
        clock = Clock()
        original = Journal.write

        def slow_write(journal, kind, **values):
            original(journal, kind, **values)
            if kind == 'intent' and values.get('operation') == 'create_event':
                clock.now += 6

        with tempfile.TemporaryDirectory() as folder, patch.object(Journal, 'write', slow_write):
            with self.assertRaisesRegex(ApiFailure, 'scenario_schedule_overrun'):
                self.execute_fixture(folder, clock=clock)
            records = [json.loads(line) for line in next(Path(folder).glob('*.jsonl')).read_text().splitlines()]
        self.assertEqual(records[-1]['kind'], 'intent')
        self.assertFalse(any(row['kind'] == 'event_created' for row in records))

    def test_bad_uuid_in_success_is_not_accepted(self):
        def handler(server):
            def respond(req):
                if req.url.path == '/api/v1/events':
                    return httpx.Response(201, json={'id': 123, 'machine_id': 41, 'device_id': 89, 'uuid': str(uuid4())})
                return server(req)
            return respond

        with tempfile.TemporaryDirectory() as folder:
            with self.assertRaises(ApiFailure) as error:
                self.execute_fixture(folder, handler=handler)
        self.assertTrue(error.exception.uncertain)


if __name__ == '__main__':
    unittest.main()
