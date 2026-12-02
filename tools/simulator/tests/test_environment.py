"""Isolation regressions; no Docker mutations or network calls."""

from copy import deepcopy
from contextlib import redirect_stderr
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import environment as environment


def configuration():
    project = environment.PROJECT
    return {
        'name': project, 'networks': {'default': {'name': project + '_default'}},
        'volumes': {'postgres_data': {'name': project + '_postgres_data'}},
        'services': {
            'postgres': {'image': 'postgres:17', 'networks': {'default': None},
                         'volumes': [{'type': 'volume', 'source': 'postgres_data', 'target': '/var/lib/postgresql/data'}],
                         'environment': {'POSTGRES_DB': 'machine_monitor_sim', 'POSTGRES_USER': 'machine_monitor_sim', 'POSTGRES_PASSWORD': 'p' * 32}},
            'backend': {'image': project + '-backend', 'networks': {'default': None},
                        'ports': [{'host_ip': '127.0.0.2', 'published': '8001', 'target': 8001}],
                        'environment': {'SIMULATION_ONLY': 'true', 'EMAIL_ENABLED': 'false', 'TELEGRAM_ENABLED': 'false',
                                        'DATABASE_URL': 'postgresql+psycopg://machine_monitor_sim:' + 'p' * 32 + '@postgres:5432/machine_monitor_sim',
                                        'JWT_SECRET': 'j' * 64, 'DEVICE_API_KEY': 'k' * 32,
                                        'WS_ALLOWED_ORIGINS': '["http://127.0.0.2:5174"]', 'CORS_ALLOWED_ORIGINS': '["http://127.0.0.2:5174"]'}},
            'frontend': {'image': project + '-frontend', 'networks': {'default': None},
                         'ports': [{'host_ip': '127.0.0.2', 'published': '5174', 'target': 5174}],
                         'environment': {'VITE_API_BASE_URL': 'http://127.0.0.2:8001', 'VITE_WS_URL': 'ws://127.0.0.2:8001/api/v1/ws/events'},
                         'build': {'args': {'VITE_API_BASE_URL': 'http://127.0.0.2:8001', 'VITE_WS_URL': 'ws://127.0.0.2:8001/api/v1/ws/events'}}},
        },
    }


class IsolationTests(unittest.TestCase):
    def test_valid_isolation(self):
        environment.validate_configuration(configuration())

    def test_rejects_shared_resources_and_external_delivery(self):
        mutations = [
            lambda x: x.update(name='main-project'),
            lambda x: x['volumes']['postgres_data'].update(name='main_data'),
            lambda x: x['volumes']['postgres_data'].update(external=True),
            lambda x: x['volumes']['postgres_data'].update(driver_opts={'device': '/host/data'}),
            lambda x: x['networks']['default'].update(name='main_default'),
            lambda x: x['networks']['default'].update(external=True),
            lambda x: x['services'].update({'alert-worker': {}}),
            lambda x: x['services']['backend'].update(image='main-backend'),
            lambda x: x['services']['backend'].update(network_mode='host'),
            lambda x: x['services']['backend'].update(volumes=[{'source': '/host'}]),
            lambda x: x['services']['backend']['ports'][0].update(host_ip='127.0.0.1'),
            lambda x: x['services']['backend']['environment'].update(EMAIL_ENABLED='true'),
            lambda x: x['services']['backend']['environment'].update(SMTP_PASSWORD='private'),
            lambda x: x['services']['backend']['environment'].update(TELEGRAM_BOT_TOKEN='private'),
            lambda x: x['services']['backend']['environment'].update(DATABASE_URL='postgresql://user:private@main/db'),
            lambda x: x['services']['backend']['environment'].update(CORS_ALLOWED_ORIGINS='["http://localhost:5173"]'),
            lambda x: x['services']['frontend']['environment'].update(VITE_API_BASE_URL='http://localhost:8000'),
            lambda x: x['services']['frontend']['build']['args'].update(JWT_SECRET='private'),
        ]
        for index, mutate in enumerate(mutations):
            with self.subTest(case=index):
                data = deepcopy(configuration())
                mutate(data)
                with self.assertRaises(ValueError) as error:
                    environment.validate_configuration(data)
                self.assertEqual(str(error.exception), 'simulation_isolation_invalid')

    def test_shell_values_cannot_override_dedicated_configuration(self):
        with patch.dict(os.environ, {'DATABASE_URL': 'private', 'EMAIL_ENABLED': 'true',
                                     'COMPOSE_FILE': 'main.yml', 'COMPOSE_PROJECT_NAME': 'main',
                                     'VITE_API_BASE_URL': 'http://localhost:8000'}):
            result = environment.compose_environment()
        for name in ('DATABASE_URL', 'EMAIL_ENABLED', 'COMPOSE_FILE', 'COMPOSE_PROJECT_NAME', 'VITE_API_BASE_URL'):
            self.assertNotIn(name, result)

    def test_invalid_isolation_blocks_up_before_any_mutation(self):
        data = configuration()
        data['volumes']['postgres_data']['name'] = 'main_data'
        errors = io.StringIO()
        with patch.object(sys, 'argv', ['environment.py', 'up']), \
                patch.object(environment, 'compose', return_value=json.dumps(data)) as call, \
                redirect_stderr(errors):
            self.assertEqual(environment.main(), 1)
        call.assert_called_once_with('config', '--format', 'json')
        self.assertNotIn('main_data', errors.getvalue())

    def test_compose_failure_does_not_expose_raw_output(self):
        output = environment.subprocess.CompletedProcess([], 1, 'private stdout', 'private stderr')
        with patch.object(environment.subprocess, 'run', return_value=output):
            with self.assertRaises(ValueError) as error:
                environment.compose('config', '--format', 'json')
        self.assertEqual(str(error.exception), 'compose_operation_failed')

    def test_initialization_does_not_read_root_secrets_or_overwrite_local_file(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / '.env.simulation'
            with patch.object(environment, 'ENV_FILE', target):
                environment.initialize()
                first = target.read_text(encoding='utf-8')
                self.assertNotIn('POSTGRES_PASSWORD=\n', first)
                self.assertNotIn('JWT_SECRET=\n', first)
                self.assertNotIn('DEVICE_API_KEY=\n', first)
                with self.assertRaises(FileExistsError):
                    environment.initialize()
                self.assertEqual(first, target.read_text(encoding='utf-8'))

    def test_approved_profile_is_explicit_and_contains_no_credentials(self):
        profile = json.loads((environment.HERE / 'profiles/initial.json').read_text(encoding='utf-8'))
        self.assertEqual(profile['schema_version'], 1)
        self.assertTrue(profile['simulation_only'])
        for key in ('machine_count', 'devices_per_machine', 'duration_seconds', 'reading_interval_seconds', 'heartbeat_interval_seconds', 'http_timeout_seconds'):
            self.assertGreater(profile[key], 0)
        self.assertFalse({'password', 'token', 'machine_id', 'device_id'} & profile.keys())


if __name__ == '__main__':
    unittest.main()
