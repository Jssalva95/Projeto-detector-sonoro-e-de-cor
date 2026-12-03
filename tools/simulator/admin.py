"""Explicit dedicated ADMIN initialization and manual seed; never part of startup."""

import argparse
import json
import secrets
import sys
from uuid import uuid4

from configuration import ADMIN_FILE, Administrator, isolated_configuration
import environment


def initialize() -> None:
    values = {'ADMIN_NAME': 'SIMULACAO Admin',
              'ADMIN_EMAIL': f'simulation-{uuid4()}@example.invalid',
              'ADMIN_PASSWORD': secrets.token_hex(32)}
    with ADMIN_FILE.open('x', encoding='utf-8', newline='\n') as stream:
        for key, value in values.items():
            stream.write(f'{key}={value}\n')


def seed() -> None:
    isolated_configuration()
    admin = Administrator.load()
    # stdin is not exposed in command arguments or in Compose's persistent environment.
    script = ('import json, os, sys; from app.seed_admin import main; '
              'os.environ.update(json.load(sys.stdin)); raise SystemExit(main())')
    environment.compose('run', '--rm', '-T', '--no-deps', 'backend', 'python', '-c', script,
                        input_text=json.dumps({'ADMIN_NAME': admin.name, 'ADMIN_EMAIL': admin.email,
                                               'ADMIN_PASSWORD': admin.password}))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['init', 'seed'])
    args = parser.parse_args()
    try:
        if args.action == 'init':
            initialize()
        else:
            seed()
    except (OSError, ValueError, KeyError, TypeError):
        print('simulation_admin_failed: confira arquivo exclusivo, isolamento, banco ou usuário já existente; nada foi sobrescrito.', file=sys.stderr)
        return 1
    print('simulation_admin_' + args.action + '_ok')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
