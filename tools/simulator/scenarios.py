"""Explicit synthetic fixtures and scenario execution; no physical detection logic."""

from dataclasses import dataclass
import json
import math
from pathlib import Path
import time
from typing import Callable
from uuid import UUID, uuid4

from client import ApiClient, ApiFailure
from configuration import Profile
from runner import Equipment, Journal, utc_now

# Producer conventions documented in docs/simulator.md, not backend inference rules.
EVENTS = {'RED_ONLY': ('COLOR_RED', 'WARNING'), 'SOUND_ONLY': ('ALARM_SOUND', 'WARNING'),
          'FAULT': ('FAULT_CONFIRMED', 'CRITICAL'), 'RECOVERY': ('FAULT_RECOVERED', 'INFO'),
          'DEVICE_OFFLINE': ('DEVICE_OFFLINE', 'WARNING'), 'RECONNECT': ('DEVICE_ONLINE', 'INFO')}
SAMPLES = {'NORMAL': 'BLUE_QUIET', 'RED_ONLY': 'RED_QUIET', 'SOUND_ONLY': 'BLUE_SOUND',
           'FAULT': 'RED_SOUND', 'ACKNOWLEDGE': 'RED_SOUND', 'RECOVERY': 'BLUE_QUIET',
           'RECONNECT': 'BLUE_QUIET', 'UNKNOWN': 'UNKNOWN'}
SAMPLE_MEANINGS = {'BLUE_QUIET': ('BLUE', False), 'RED_QUIET': ('RED', False),
                   'BLUE_SOUND': ('BLUE', True), 'RED_SOUND': ('RED', True), 'UNKNOWN': ('UNKNOWN', False)}
STATE_KEYS = {'operational_status', 'fault_active', 'availability', 'reason'}


@dataclass(frozen=True)
class Scenario:
    name: str
    samples: dict[str, list[dict]]
    steps: list[dict]

    @classmethod
    def load(cls, path: Path, profile: Profile) -> 'Scenario':
        try:
            data = json.loads(path.read_text(encoding='utf-8'))
            if (set(data) != {'schema_version', 'synthetic_only', 'initial_online', 'name', 'samples', 'steps'}
                    or type(data['schema_version']) is not int or data['schema_version'] != 1
                    or data['synthetic_only'] is not True or data['initial_online'] is not True
                    or not isinstance(data['name'], str) or not data['name'].strip()):
                raise ValueError()
            samples = data['samples']
            if not isinstance(samples, dict) or set(samples) != set(SAMPLE_MEANINGS):
                raise ValueError()
            for key, series in samples.items():
                if not isinstance(series, list) or not series:
                    raise ValueError()
                for sample in series:
                    validate_sample(sample, SAMPLE_MEANINGS[key])
            steps = data['steps']
            if not isinstance(steps, list) or not steps:
                raise ValueError()
            previous_slot = -1
            fault = False
            online = True
            for step in steps:
                if not isinstance(step, dict) or set(step) != {'at_reading_slot', 'scenario', 'expected'}:
                    raise ValueError()
                slot, name, expected = step['at_reading_slot'], step['scenario'], step['expected']
                if (type(slot) is not int or slot <= previous_slot
                        or slot * profile.reading_interval_seconds >= profile.duration_seconds
                        or name not in {*SAMPLES, 'DEVICE_OFFLINE'}):
                    raise ValueError()
                previous_slot = slot
                if name in ('ACKNOWLEDGE', 'RECOVERY') and not fault:
                    raise ValueError()  # Do not fabricate a recovery/ack without a preceding fault.
                if name == 'RECONNECT' and online or name == 'DEVICE_OFFLINE' and not online:
                    raise ValueError()
                if not online and name != 'RECONNECT':
                    raise ValueError()
                if name == 'FAULT':
                    fault = True
                elif name == 'RECOVERY':
                    fault = False
                elif name == 'DEVICE_OFFLINE':
                    online = False
                elif name == 'RECONNECT':
                    online = True
                if (not isinstance(expected, dict) or set(expected) != STATE_KEYS
                        or expected['operational_status'] not in (None, 'NORMAL', 'FAULT', 'OFFLINE')
                        or expected['fault_active'] is not None and type(expected['fault_active']) is not bool
                        or expected['availability'] not in ('ONLINE', 'OFFLINE')
                        or expected['reason'] not in ('INSUFFICIENT_EVIDENCE', 'ACTIVE_FAULT',
                                                     'RECOVERED_AND_ONLINE', 'ALL_ACTIVE_DEVICES_OFFLINE')):
                    raise ValueError()
            if steps[0]['at_reading_slot'] != 0 or steps[0]['scenario'] != 'NORMAL':
                raise ValueError()
            return cls(data['name'], samples, steps)
        except (OSError, ValueError, KeyError, TypeError, OverflowError):
            raise ValueError('invalid_synthetic_scenario') from None

    def description(self, profile: Profile) -> dict:
        return {'name': self.name, 'synthetic_only': True, 'initial_online': True,
                'samples': self.samples,
                'steps': [{**step, 'at_seconds': step['at_reading_slot'] * profile.reading_interval_seconds}
                          for step in self.steps]}


def validate_sample(sample: dict, meaning: tuple[str, bool]) -> None:
    if (not isinstance(sample, dict)
            or set(sample) != {'color', 'red_value', 'green_value', 'blue_value', 'color_confidence',
                              'sound_detected', 'sound_amplitude', 'sound_duration_ms'}
            or sample['color'] != meaning[0] or sample['sound_detected'] is not meaning[1]):
        raise ValueError()
    for key, maximum in [('red_value', 2147483647), ('green_value', 2147483647),
                         ('blue_value', 2147483647), ('sound_duration_ms', 9223372036854775807)]:
        if type(sample[key]) is not int or not 0 <= sample[key] <= maximum:
            raise ValueError()
    for key in ('color_confidence', 'sound_amplitude'):
        if type(sample[key]) not in (int, float) or not math.isfinite(sample[key]):
            raise ValueError()
    if not 0 <= sample['color_confidence'] <= 1:
        raise ValueError()


def run_scenario(client: ApiClient, equipment: list[Equipment], profile: Profile,
                 scenario: Scenario, run_id: UUID, journal: Journal, *,
                 clock: Callable[[], float] = time.monotonic,
                 sleep: Callable[[float], None] = time.sleep) -> dict[str, int]:
    counts = {'reading_count': 0, 'event_count': 0, 'heartbeat_count': 0,
              'acknowledgment_count': 0, 'verified_step_count': 0}
    started = clock()
    next_read = next_heartbeat = 0.0
    step_index = -1
    boundary = profile.duration_seconds
    faults: dict[int, int] = {}
    machine_ids = sorted({item.machine_id for item in equipment})
    journal.write('scenario_run_started', scenario=scenario.name)

    def guard() -> None:
        # Never silently skip a semantic transition or emit old-phase data after its window.
        if clock() - started >= boundary:
            raise ApiFailure('scenario_schedule_overrun')

    def event(item: Equipment, event_type: str, severity: str, sample: dict | None) -> int:
        guard()
        payload = {'uuid': str(uuid4()), 'machine_id': item.machine_id, 'device_id': item.device_id,
                   'event_type': event_type, 'severity': severity, 'started_at': utc_now(),
                   'message': f'SIMULACAO run_id={run_id}; {event_type}; dados sinteticos'}
        if sample is not None:
            payload.update({key: sample[key] for key in ('color', 'sound_detected', 'sound_amplitude', 'sound_duration_ms')})
        journal.write('intent', operation='create_event', payload=payload)
        guard()
        event_id = client.create_event(payload)
        counts['event_count'] += 1
        journal.write('event_created', event_id=event_id, uuid=payload['uuid'],
                      machine_id=item.machine_id, device_id=item.device_id, event_type=event_type)
        return event_id

    while clock() - started < profile.duration_seconds:
        next_index = step_index + 1
        transition_at = (scenario.steps[next_index]['at_reading_slot'] * profile.reading_interval_seconds
                         if next_index < len(scenario.steps) else profile.duration_seconds)
        due = min(next_read, next_heartbeat, transition_at, profile.duration_seconds)
        elapsed = clock() - started
        if elapsed < due:
            sleep(due - elapsed)
            continue
        changed = elapsed >= transition_at and next_index < len(scenario.steps)
        if changed:
            step_index = next_index
            boundary = (scenario.steps[step_index + 1]['at_reading_slot'] * profile.reading_interval_seconds
                        if step_index + 1 < len(scenario.steps) else profile.duration_seconds)
            guard()
        step = scenario.steps[step_index]
        name = step['scenario']
        slot = int((clock() - started) // profile.reading_interval_seconds)
        sample = None if name == 'DEVICE_OFFLINE' else scenario.samples[SAMPLES[name]][slot % len(scenario.samples[SAMPLES[name]])]
        if changed:
            journal.write('step_started', step_index=step_index, scenario=name)
            for item in equipment:
                if step_index == 0:
                    event(item, 'DEVICE_ONLINE', 'INFO', None)
                if name in EVENTS:
                    event_id = event(item, *EVENTS[name], sample)
                    if name == 'FAULT':
                        faults[item.device_id] = event_id
                elif name == 'ACKNOWLEDGE':
                    guard()
                    event_id = faults[item.device_id]
                    journal.write('intent', operation='acknowledge', event_id=event_id)
                    guard()
                    client.acknowledge(event_id)
                    counts['acknowledgment_count'] += 1
                    journal.write('acknowledged', event_id=event_id)
        if clock() - started >= next_read:
            if sample is not None:
                for item in equipment:
                    guard()
                    payload = {**sample, 'uuid': str(uuid4()), 'machine_id': item.machine_id,
                               'device_id': item.device_id, 'timestamp': utc_now()}
                    journal.write('intent', operation='create_reading', payload=payload)
                    guard()
                    reading_id = client.create_reading(payload)
                    counts['reading_count'] += 1
                    journal.write('reading_created', reading_id=reading_id, uuid=payload['uuid'],
                                  machine_id=item.machine_id, device_id=item.device_id)
            else:
                journal.write('reading_suppressed', reason='scripted_offline')
            next_read = (int((clock() - started) // profile.reading_interval_seconds) + 1) * profile.reading_interval_seconds
        if clock() - started >= next_heartbeat:
            if name != 'DEVICE_OFFLINE':
                for item in equipment:
                    guard()
                    journal.write('intent', operation='heartbeat', machine_id=item.machine_id, device_id=item.device_id)
                    guard()
                    client.heartbeat({'device_uid': item.device_uid, 'serial_number': item.serial_number},
                                     device_id=item.device_id, machine_id=item.machine_id)
                    counts['heartbeat_count'] += 1
                    journal.write('heartbeat_ok', machine_id=item.machine_id, device_id=item.device_id)
            else:
                journal.write('heartbeat_suppressed', reason='scripted_offline')
            next_heartbeat = (int((clock() - started) // profile.heartbeat_interval_seconds) + 1) * profile.heartbeat_interval_seconds
        if changed:
            for machine_id in machine_ids:
                guard()
                state = client.machine_state(machine_id)
                observed = {key: state.get(key) for key in STATE_KEYS}
                # Keep only enumerated/boolean state in the journal, not arbitrary remote fields.
                if (not STATE_KEYS.issubset(state) or state.get('registered_status') != 'NORMAL'
                        or any(type(observed[key]) is not type(step['expected'][key]) for key in STATE_KEYS)
                        or observed != step['expected']):
                    journal.write('state_mismatch', step_index=step_index, machine_id=machine_id,
                                  expected=step['expected'])
                    raise ApiFailure('operational_state_mismatch')
                journal.write('state_verified', step_index=step_index, scenario=name,
                              machine_id=machine_id, state=observed)
            counts['verified_step_count'] += 1
    if counts['verified_step_count'] != len(scenario.steps):
        raise ApiFailure('scenario_incomplete')
    return counts
