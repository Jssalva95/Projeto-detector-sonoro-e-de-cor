"""Explicit simulator inputs; no root .env, shell credentials or execution defaults."""

from dataclasses import dataclass, field
import json
import math
from pathlib import Path

import environment

API_URL = 'http://127.0.0.2:8001'
ADMIN_FILE = environment.HERE / '.env.admin'
ADMIN_KEYS = {'ADMIN_NAME', 'ADMIN_EMAIL', 'ADMIN_PASSWORD'}


@dataclass(frozen=True)
class Profile:
    schema_version: int
    profile: str
    simulation_only: bool
    machine_count: int
    devices_per_machine: int
    duration_seconds: float
    reading_interval_seconds: float
    heartbeat_interval_seconds: float
    http_timeout_seconds: float

    @classmethod
    def load(cls, path: Path) -> 'Profile':
        try:
            values = json.loads(path.read_text(encoding='utf-8'))
            if not isinstance(values, dict) or set(values) != set(cls.__dataclass_fields__):
                raise ValueError()
            if type(values['schema_version']) is not int or values['schema_version'] != 1:
                raise ValueError()
            if values['simulation_only'] is not True:
                raise ValueError()
            if not isinstance(values['profile'], str) or not values['profile'].strip():
                raise ValueError()
            for key in ('machine_count', 'devices_per_machine'):
                if type(values[key]) is not int or values[key] <= 0:
                    raise ValueError()
            for key in ('duration_seconds', 'reading_interval_seconds',
                        'heartbeat_interval_seconds', 'http_timeout_seconds'):
                value = values[key]
                if type(value) not in (int, float) or not math.isfinite(value) or value <= 0:
                    raise ValueError()
            return cls(**values)
        except (OSError, ValueError, TypeError, OverflowError):
            raise ValueError('invalid_profile') from None


@dataclass(frozen=True)
class Administrator:
    name: str = field(repr=False)
    email: str = field(repr=False)
    password: str = field(repr=False)

    @classmethod
    def load(cls) -> 'Administrator':
        # Deliberately literal KEY=value: no shell/Compose expansion of $ or #.
        try:
            values: dict[str, str] = {}
            for line in ADMIN_FILE.read_text(encoding='utf-8').splitlines():
                if not line.strip() or line.lstrip().startswith('#'):
                    continue
                key, separator, value = line.partition('=')
                key = key.strip()
                if not separator or key not in ADMIN_KEYS or key in values or not value.strip() or '\x00' in value:
                    raise ValueError()
                values[key] = value
            if set(values) != ADMIN_KEYS:
                raise ValueError()
            return cls(values['ADMIN_NAME'], values['ADMIN_EMAIL'], values['ADMIN_PASSWORD'])
        except (OSError, ValueError):
            raise ValueError('invalid_simulation_admin_file') from None


def isolated_configuration() -> dict:
    config = json.loads(environment.compose('config', '--format', 'json'))
    environment.validate_configuration(config)
    return config
