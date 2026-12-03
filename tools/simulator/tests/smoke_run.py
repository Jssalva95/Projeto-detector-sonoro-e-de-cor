"""Read-only verification of one completed 9.2 report against the isolated API/DB."""

import argparse
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from client import ApiClient, ApiFailure
from configuration import Administrator, Profile, isolated_configuration
import environment


def verify(path: Path) -> None:
    config = isolated_configuration()
    records = [json.loads(line) for line in path.read_text(encoding='utf-8').splitlines()]
    first, last = records[0], records[-1]
    if (first['scenario'] != 'HEARTBEAT_ONLY' or last['outcome'] != 'completed'
            or last['heartbeat_count'] < 1):
        raise ValueError('run_not_completed')
    machines = [row for row in records if row['kind'] == 'machine_created']
    devices = [row for row in records if row['kind'] == 'device_created']
    if len(machines) != last['machine_count'] or len(devices) != last['device_count']:
        raise ValueError('incomplete_equipment_mapping')
    admin = Administrator.load()
    timeout = Profile.load(environment.HERE / 'profiles/initial.json').http_timeout_seconds
    with ApiClient(config['services']['backend']['environment']['DEVICE_API_KEY'], timeout) as client:
        client.ready()
        client.login(admin)
        # Query only the IDs recorded by this run, never create or repair data here.
        for row in machines:
            data = client.get_machine(row['machine_id'])
            if data['serial_number'] != row['serial_number'] or data['block'] != 'SIMULACAO':
                raise ValueError('machine_mismatch')
        for row in devices:
            data = client.get_device(row['device_id'])
            if (data['device_uid'] != row['device_uid'] or data['machine_id'] != row['machine_id']
                    or not data['is_active'] or not data['last_seen_at']):
                raise ValueError('device_mismatch')
    # Use the existing ORM inside the validated Compose project. Only SELECTs.
    script = '''import json, sys
from sqlalchemy import select, func
from app.database.session import get_engine
from app.models import Base
mapping = json.load(sys.stdin)
with get_engine().connect() as connection:
    for name in ('sensor_readings', 'events', 'alerts', 'alert_recipients', 'alert_test_attempts'):
        table = Base.metadata.tables[name]
        assert connection.scalar(select(func.count()).select_from(table)) == 0
    for row in mapping:
        table = Base.metadata.tables['devices']
        device = connection.execute(select(table).where(table.c.id == row['device_id'])).mappings().one()
        assert device['machine_id'] == row['machine_id']
        assert device['device_uid'] == row['device_uid']
        assert device['last_seen_at'] is not None
print('simulation_persistence_ok; no_readings_events_recipients_or_alerts')
'''
    print(environment.compose('exec', '-T', 'backend', 'python', '-c', script,
                              input_text=json.dumps(devices)).strip())
    print(f"simulation_run_smoke_ok; machines={len(machines)}; devices={len(devices)}; heartbeats={last['heartbeat_count']}")


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--report', type=Path, required=True)
    args = parser.parse_args()
    try:
        verify(args.report)
    except (OSError, ValueError, KeyError, TypeError, IndexError, ApiFailure):
        print('simulation_run_smoke_failed; detalhes sensíveis omitidos.', file=sys.stderr)
        raise SystemExit(1) from None
