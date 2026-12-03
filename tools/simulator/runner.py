"""Explicit provisioning, durable reports and finite simulator runs."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import subprocess
import time
from typing import Callable, TYPE_CHECKING
from uuid import UUID

from client import ApiClient, ApiFailure
from configuration import Administrator, Profile
import environment

if TYPE_CHECKING:
    from scenarios import Scenario


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def plan(profile: Profile, run_id: UUID, machine_status: str, scenario: Scenario | None = None) -> dict:
    if machine_status != 'NORMAL':
        raise ValueError('basic_run_requires_explicit_normal_administrative_status')
    result = {'schema_version': 1, 'run_id': str(run_id), 'scenario': 'HEARTBEAT_ONLY',
            'profile': asdict(profile), 'machine_status': machine_status,
            'identity_prefix': f'SIM-{run_id}',
            'creates': {'machines': profile.machine_count,
                        'devices': profile.machine_count * profile.devices_per_machine},
            'duration_scope': 'heartbeat scheduling after provisioning',
            'writes_readings': False, 'writes_events': False, 'starts_worker': False}
    if scenario is not None:
        result.update(scenario=scenario.name, scenario_definition=scenario.description(profile),
                      duration_scope='scenario scheduling after provisioning',
                      writes_readings=True, writes_events=True)
    return result


class Journal:
    """Append and flush intent before writes; preserve partial runs for inspection."""
    def __init__(self, directory: Path, run_id: UUID):
        directory.mkdir(parents=True, exist_ok=True)
        self.path = directory / f'run-{run_id}.jsonl'
        self._stream = self.path.open('x', encoding='utf-8', newline='\n')

    def __enter__(self) -> 'Journal':
        return self

    def __exit__(self, *_: object) -> None:
        self._stream.close()

    def write(self, kind: str, **values: object) -> None:
        self._stream.write(json.dumps({'kind': kind, 'at': utc_now(), **values}, ensure_ascii=True, allow_nan=False) + '\n')
        self._stream.flush()
        os.fsync(self._stream.fileno())


def revision() -> str:
    result = subprocess.run(['git', 'rev-parse', 'HEAD'], cwd=environment.ROOT,
                            capture_output=True, text=True, check=True)
    return result.stdout.strip()


def working_tree_dirty() -> bool:
    result = subprocess.run(['git', 'status', '--porcelain'], cwd=environment.ROOT,
                            capture_output=True, text=True, check=True)
    return bool(result.stdout.strip())


@dataclass(frozen=True)
class Equipment:
    machine_id: int
    device_id: int
    serial_number: str
    device_uid: str


def provision(client: ApiClient, profile: Profile, run_id: UUID, status: str,
              journal: Journal) -> list[Equipment]:
    equipment: list[Equipment] = []
    for machine_number in range(1, profile.machine_count + 1):
        serial = f'SIM-{run_id}-M{machine_number}'
        payload = {'serial_number': serial, 'name': f'SIMULACAO {run_id} M{machine_number}',
                   'block': 'SIMULACAO', 'corridor': 'SIMULACAO',
                   'description': f'SIMULACAO run_id={run_id}; sem hardware real', 'status': status}
        journal.write('intent', operation='create_machine', serial_number=serial)
        machine_id = client.create_machine(payload)
        journal.write('machine_created', serial_number=serial, machine_id=machine_id)
        for device_number in range(1, profile.devices_per_machine + 1):
            uid = f'{serial}-D{device_number}'
            journal.write('intent', operation='create_device', machine_id=machine_id, device_uid=uid)
            device_id = client.create_device({'machine_id': machine_id, 'device_uid': uid,
                                              'device_name': f'SIMULACAO {run_id} M{machine_number} D{device_number}',
                                              'is_active': True})
            item = Equipment(machine_id, device_id, serial, uid)
            equipment.append(item)
            journal.write('device_created', **asdict(item))
    return equipment


def heartbeat_run(client: ApiClient, equipment: list[Equipment], profile: Profile,
                  journal: Journal, *, clock: Callable[[], float] = time.monotonic,
                  sleep: Callable[[float], None] = time.sleep) -> int:
    started = clock()
    deadline = started + profile.duration_seconds
    next_send = started
    count = 0
    while clock() < deadline:
        now = clock()
        if now < next_send:
            sleep(min(next_send, deadline) - now)
            continue
        for item in equipment:
            if clock() >= deadline:
                break
            journal.write('intent', operation='heartbeat', **asdict(item))
            client.heartbeat({'device_uid': item.device_uid, 'serial_number': item.serial_number},
                             device_id=item.device_id, machine_id=item.machine_id)
            count += 1
            journal.write('heartbeat_ok', machine_id=item.machine_id, device_id=item.device_id)
        # Skip missed slots instead of catching up in bursts. All devices are sequential.
        elapsed_slots = int((clock() - started) // profile.heartbeat_interval_seconds)
        next_send = started + (elapsed_slots + 1) * profile.heartbeat_interval_seconds
    return count


def execute(client: ApiClient, admin: Administrator, profile: Profile, run_id: UUID, status: str,
            journal: Journal, scenario: Scenario | None = None) -> int:
    journal.write('run_started', **plan(profile, run_id, status, scenario), revision=revision(),
                  working_tree_dirty=working_tree_dirty())
    try:
        client.ready()
        client.login(admin)
        journal.write('authenticated_admin')
        equipment = provision(client, profile, run_id, status, journal)
        if scenario is None:
            journal.write('heartbeat_run_started')
            counts = {'heartbeat_count': heartbeat_run(client, equipment, profile, journal)}
        else:
            from scenarios import run_scenario
            counts = run_scenario(client, equipment, profile, scenario, run_id, journal)
        journal.write('run_finished', outcome='completed', **counts,
                      machine_count=profile.machine_count, device_count=len(equipment))
        return 0
    except ApiFailure as error:
        journal.write('run_finished', outcome='failed', error=error.code,
                      http_status=error.status, result_uncertain=error.uncertain)
        return 1
    except KeyboardInterrupt:
        journal.write('run_finished', outcome='interrupted', result_uncertain=True)
        return 130
