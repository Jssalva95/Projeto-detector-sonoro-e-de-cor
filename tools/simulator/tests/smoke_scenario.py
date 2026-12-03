"""Read-only API/PostgreSQL verification of a completed synthetic scenario report."""

import argparse
from datetime import datetime
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from client import ApiClient, ApiFailure
from configuration import Administrator, Profile, isolated_configuration
import environment
from scenarios import STATE_KEYS


def matches_payload(actual: dict, expected: dict) -> bool:
    for key, value in expected.items():
        if key in ('timestamp', 'started_at'):
            if key not in actual or datetime.fromisoformat(actual[key]) != datetime.fromisoformat(value):
                return False
        elif key not in actual or actual[key] != value:
            return False
    return True


def verify(path: Path) -> None:
    config = isolated_configuration()
    rows = [json.loads(line) for line in path.read_text(encoding='utf-8').splitlines()]
    first, last = rows[0], rows[-1]
    if first['scenario'] == 'HEARTBEAT_ONLY' or last['outcome'] != 'completed':
        raise ValueError('scenario_not_completed')
    definition = first['scenario_definition']
    machines = [row for row in rows if row['kind'] == 'machine_created']
    devices = [row for row in rows if row['kind'] == 'device_created']
    readings = [row for row in rows if row['kind'] == 'reading_created']
    events = [row for row in rows if row['kind'] == 'event_created']
    states = [row for row in rows if row['kind'] == 'state_verified']
    payloads = {row['payload']['uuid']: row['payload'] for row in rows
                if row['kind'] == 'intent' and row['operation'] in ('create_reading', 'create_event')}
    acknowledged = {row['event_id'] for row in rows if row['kind'] == 'acknowledged'}
    if (len(readings) != last['reading_count'] or len(events) != last['event_count']
            or len(acknowledged) != last['acknowledgment_count']
            or len(machines) != last['machine_count'] or len(devices) != last['device_count']
            or last['verified_step_count'] != len(definition['steps'])):
        raise ValueError('report_count_mismatch')
    for machine in machines:
        observed = [row for row in states if row['machine_id'] == machine['machine_id']]
        if [row['step_index'] for row in observed] != list(range(len(definition['steps']))):
            raise ValueError('missing_state_check')
        for record, step in zip(observed, definition['steps']):
            if record['state'] != step['expected'] or record['scenario'] != step['scenario']:
                raise ValueError('state_evidence_mismatch')
    timeout = Profile.load(environment.HERE / 'profiles/initial.json').http_timeout_seconds
    with ApiClient(config['services']['backend']['environment']['DEVICE_API_KEY'], timeout) as client:
        client.ready()
        client.login(Administrator.load())
        for machine in machines:
            data = client.get_machine(machine['machine_id'])
            if data['serial_number'] != machine['serial_number'] or data['status'] != 'NORMAL':
                raise ValueError('machine_mismatch')
            state = client.machine_state(machine['machine_id'])
            if {key: state[key] for key in STATE_KEYS} != definition['steps'][-1]['expected']:
                raise ValueError('final_state_mismatch')
        for device in devices:
            data = client.get_device(device['device_id'])
            if (data['machine_id'] != device['machine_id'] or data['device_uid'] != device['device_uid']
                    or not data['is_active'] or not data['last_seen_at']):
                raise ValueError('device_mismatch')
        for row in readings:
            if not matches_payload(client.get_reading(row['reading_id']), payloads[row['uuid']]):
                raise ValueError('reading_mismatch')
        for row in events:
            actual = client.get_event(row['event_id'])
            if (not matches_payload(actual, payloads[row['uuid']])
                    or actual['acknowledged'] != (row['event_id'] in acknowledged)):
                raise ValueError('event_mismatch')
    # Read only the run's equipment/occurrences; existing runs must remain intact.
    script = '''import json, sys
from sqlalchemy import select, func
from app.database.session import get_engine
from app.models import Base
data = json.load(sys.stdin)
with get_engine().connect() as connection:
    for name, records, key in [('sensor_readings', data['readings'], 'reading_id'), ('events', data['events'], 'event_id')]:
        table = Base.metadata.tables[name]
        stored = connection.execute(select(table).where(table.c.machine_id.in_(data['machine_ids']))).mappings().all()
        assert {row['id'] for row in stored} == {row[key] for row in records}
        assert {str(row['uuid']) for row in stored} == {row['uuid'] for row in records}
    for name in ('alert_recipients', 'alerts', 'alert_test_attempts'):
        assert connection.scalar(select(func.count()).select_from(Base.metadata.tables[name])) == 0
print('scenario_persistence_ok; no_recipients_alerts_or_test_attempts')
'''
    print(environment.compose('exec', '-T', 'backend', 'python', '-c', script,
                              input_text=json.dumps({'readings': readings, 'events': events,
                                                     'machine_ids': [row['machine_id'] for row in machines]})).strip())
    print(f"scenario_smoke_ok; readings={len(readings)}; events={len(events)}; acknowledgments={len(acknowledged)}; verified_steps={last['verified_step_count']}")


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--report', type=Path, required=True)
    args = parser.parse_args()
    try:
        verify(args.report)
    except (OSError, ValueError, KeyError, TypeError, IndexError, ApiFailure):
        print('scenario_smoke_failed; detalhes sensíveis omitidos.', file=sys.stderr)
        raise SystemExit(1) from None
