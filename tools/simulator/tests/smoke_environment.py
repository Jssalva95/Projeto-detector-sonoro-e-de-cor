"""Read-only checks against the approved simulation deployment; no seed or login."""

import argparse
import json
from pathlib import Path
import sys
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import environment as environment


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--expect-empty', action='store_true', help='Only for the 9.1 bootstrap before generating any domain data')
    args = parser.parse_args()
    environment.validate_configuration(json.loads(environment.compose('config', '--format', 'json')))
    profile = json.loads((environment.HERE / 'profiles/initial.json').read_text(encoding='utf-8'))
    opener = build_opener(ProxyHandler({}))

    def request(url, expected, method='GET', headers=None):
        try:
            response = opener.open(Request(url, method=method, headers=headers or {}), timeout=profile['http_timeout_seconds'])
        except HTTPError as error:
            response = error
        with response:
            if response.code != expected:
                raise ValueError('unexpected_http_status')
            return response.headers

    for path in ('/health', '/ready', '/docs'):
        request('http://127.0.0.2:8001' + path, 200)
    request('http://127.0.0.2:5174', 200)
    for path in ('/api/v1/auth/me', '/api/v1/settings'):
        request('http://127.0.0.2:8001' + path, 401)
    session = 'http://127.0.0.2:8001/api/v1/auth/browser/session'
    headers = {'Origin': 'http://127.0.0.2:5174', 'X-CSRF-Protection': '1'}
    request(session, 401, 'POST', headers)  # Allowed loopback; no session exists.
    request(session, 403, 'POST', {'Origin': headers['Origin']})
    request(session, 403, 'POST', {**headers, 'Origin': 'http://localhost:5173'})
    preflight = request(session, 200, 'OPTIONS', {'Origin': headers['Origin'],
                        'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'x-csrf-protection'})
    if preflight.get('Access-Control-Allow-Origin') != headers['Origin']:
        raise ValueError('unexpected_cors_origin')
    environment.compose('exec', '-T', 'backend', 'python', '-m', 'alembic', 'check')
    print(environment.compose('exec', '-T', 'backend', 'python', '-m', 'alembic', 'current').strip())
    if args.expect_empty:
        environment.compose('exec', '-T', 'backend', 'python', '-c',
                            'from app.models import Base; from app.database.session import get_engine; '
                            'from sqlalchemy import select, func; '
                            'connection = get_engine().connect(); '
                            'assert all(connection.scalar(select(func.count()).select_from(table)) == 0 for table in Base.metadata.sorted_tables); '
                            'connection.close()')
    print('simulation_smoke_ok' + ('; domain_tables_empty' if args.expect_empty else ''))


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError):
        print('simulation_smoke_failed; detalhes omitidos para proteger a configuração local.', file=sys.stderr)
        raise SystemExit(1) from None
