"""Phase 9.1 infrastructure only; no ingestion, seed or external delivery."""

import argparse
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
from urllib.parse import unquote, urlsplit

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PROJECT = 'machine-monitor-simulation'
ENV_FILE = HERE / '.env.simulation'


def initialize() -> None:
    """Exclusive creation: never rotate a password behind an existing volume."""
    template = (HERE / '.env.example').read_text(encoding='utf-8')
    password = secrets.token_hex(32)
    values = {
        'POSTGRES_PASSWORD': password,
        'DATABASE_URL': f'postgresql+psycopg://machine_monitor_sim:{password}@postgres:5432/machine_monitor_sim',
        'JWT_SECRET': secrets.token_hex(64),
        'DEVICE_API_KEY': secrets.token_hex(32),
    }
    for key, value in values.items():
        template = template.replace(f'{key}=\n', f'{key}={value}\n')
    with ENV_FILE.open('x', encoding='utf-8', newline='\n') as stream:
        stream.write(template)


def compose_environment() -> dict[str, str]:
    """Do not let the caller's Compose variables override the dedicated file."""
    texts = [(ROOT / 'docker-compose.yml').read_text(encoding='utf-8'),
             (HERE / 'compose.yaml').read_text(encoding='utf-8'),
             (HERE / '.env.example').read_text(encoding='utf-8')]
    names = set(re.findall(r'\$\{([A-Z][A-Z0-9_]*)', '\n'.join(texts)))
    names.update(re.findall(r'^([A-Z][A-Z0-9_]*)=', texts[-1], re.MULTILINE))
    return {key: value for key, value in os.environ.items()
            if key.upper() not in names and not key.upper().startswith('COMPOSE_')}


def compose(*arguments: str, input_text: str | None = None) -> str:
    result = subprocess.run(
        ['docker', 'compose', '--project-name', PROJECT, '--env-file', str(ENV_FILE),
         '-f', str(HERE / 'compose.yaml'), *arguments], cwd=ROOT,
        env=compose_environment(), input=input_text, capture_output=True, text=True, encoding='utf-8', errors='replace',
    )
    if result.returncode:
        # Compose errors and rendered configuration can contain credentials.
        raise ValueError('compose_operation_failed')
    return result.stdout


def validate_configuration(data: dict) -> None:
    """Fail closed if inheritance changes the isolation contract."""
    def require(condition: bool) -> None:
        if not condition:
            raise ValueError('simulation_isolation_invalid')

    require(data['name'] == PROJECT)
    services = data['services']
    require(set(services) == {'postgres', 'backend', 'frontend'})
    for service in services.values():
        require(set(service['networks']) == {'default'})
        require(not service.get('network_mode') and not service.get('container_name'))
    require(set(data['networks']) == {'default'})
    require(data['networks']['default']['name'] == PROJECT + '_default')
    require(not data['networks']['default'].get('external'))
    require(set(data['volumes']) == {'postgres_data'})
    volume = data['volumes']['postgres_data']
    require(volume['name'] == PROJECT + '_postgres_data' and not volume.get('external'))
    require(not volume.get('driver_opts'))
    postgres, backend, frontend = (services[key] for key in ('postgres', 'backend', 'frontend'))
    require(postgres['image'] == 'postgres:17' and not postgres.get('ports'))
    require(len(postgres['volumes']) == 1)
    mount = postgres['volumes'][0]
    require(mount['type'] == 'volume' and mount['source'] == 'postgres_data'
            and mount['target'] == '/var/lib/postgresql/data')
    for key, service, port in [('backend', backend, 8001), ('frontend', frontend, 5174)]:
        require(service['image'] == PROJECT + '-' + key and not service.get('volumes'))
        ports = service['ports']
        require(len(ports) == 1 and ports[0]['host_ip'] == '127.0.0.2'
                and str(ports[0]['published']) == str(port) and ports[0]['target'] == port)
    env, db, front = backend['environment'], postgres['environment'], frontend['environment']
    require(env['SIMULATION_ONLY'] == 'true')
    require(env['EMAIL_ENABLED'] == env['TELEGRAM_ENABLED'] == 'false')
    require(all(not value for key, value in env.items() if key.startswith('SMTP_') or key.startswith('TELEGRAM_') and key != 'TELEGRAM_ENABLED'))
    uri = urlsplit(env['DATABASE_URL'])
    require(uri.scheme == 'postgresql+psycopg' and uri.hostname == 'postgres' and uri.port == 5432)
    require(not uri.query and not uri.fragment)
    require(unquote(uri.username or '') == db['POSTGRES_USER'] == 'machine_monitor_sim')
    require(unquote(uri.password or '') == db['POSTGRES_PASSWORD'] and len(db['POSTGRES_PASSWORD']) >= 32)
    require(uri.path == '/' + db['POSTGRES_DB'] == '/machine_monitor_sim')
    require(len(env['JWT_SECRET']) >= 64 and len(env['DEVICE_API_KEY']) >= 32)
    origin = 'http://127.0.0.2:5174'
    require(json.loads(env['WS_ALLOWED_ORIGINS']) == json.loads(env['CORS_ALLOWED_ORIGINS']) == [origin])
    for config in (front, frontend['build']['args']):
        require(config['VITE_API_BASE_URL'] == 'http://127.0.0.2:8001')
        require(config['VITE_WS_URL'] == 'ws://127.0.0.2:8001/api/v1/ws/events')
        require(not any(key in config for key in ('JWT_SECRET', 'DEVICE_API_KEY', 'DATABASE_URL', 'POSTGRES_PASSWORD')))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['init', 'check', 'build', 'up', 'status', 'stop'])
    args = parser.parse_args()
    try:
        if args.action == 'init':
            initialize()
        else:
            validate_configuration(json.loads(compose('config', '--format', 'json')))
            if args.action == 'build':
                compose('build', 'backend', 'frontend')
            elif args.action == 'up':
                compose('up', '-d', '--wait', 'postgres')
                compose('run', '--rm', '-T', '--no-deps', 'backend', 'python', '-m', 'alembic', 'upgrade', 'head')
                compose('up', '-d', '--wait', 'backend', 'frontend')
            elif args.action == 'status':
                print(compose('ps').strip())
            elif args.action == 'stop':
                compose('stop')
    except (OSError, ValueError, KeyError, TypeError):
        print('simulation_environment_failed: confira Docker, arquivo local e contrato de isolamento; nenhum segredo foi exibido.', file=sys.stderr)
        return 1
    print('simulation_environment_' + args.action + '_ok')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
