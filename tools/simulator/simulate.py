"""Preview or execute bounded synthetic scenarios/heartbeats in isolation."""

import argparse
import json
from pathlib import Path
import subprocess
import sys
from uuid import uuid4

from client import ApiClient
from configuration import Administrator, Profile, isolated_configuration
import environment
from runner import Journal, execute, plan
from scenarios import Scenario


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['preview', 'run'])
    parser.add_argument('--profile', required=True, type=Path)
    parser.add_argument('--scenario-file', type=Path, help='Explicit synthetic script; omit for 9.2 heartbeat-only mode')
    parser.add_argument('--machine-status', required=True, choices=['NORMAL'],
                        help='Administrative field only; not evidence of operational NORMAL')
    args = parser.parse_args()
    try:
        profile = Profile.load(args.profile)
        scenario = Scenario.load(args.scenario_file, profile) if args.scenario_file else None
        run_id = uuid4()
        if args.action == 'preview':
            print(json.dumps(plan(profile, run_id, args.machine_status, scenario), indent=2))
            return 0  # No Docker, network, credentials or report files in preview.
        config = isolated_configuration()
        admin = Administrator.load()
        with Journal(environment.ROOT / '.tools/simulator', run_id) as journal:
            print('simulation_report=' + str(journal.path), flush=True)
            with ApiClient(config['services']['backend']['environment']['DEVICE_API_KEY'],
                           profile.http_timeout_seconds) as client:
                result = execute(client, admin, profile, run_id, args.machine_status, journal, scenario)
        print('simulation_run_ok' if result == 0 else 'simulation_run_failed; consulte o relatório sanitizado.')
        return result
    except (OSError, ValueError, KeyError, TypeError, OverflowError, subprocess.SubprocessError):
        print('simulation_failed: confira perfil, ADMIN local, isolamento e relatório; detalhes sensíveis omitidos.', file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print('simulation_interrupted; confira o relatório antes de executar novamente.', file=sys.stderr)
        return 130


if __name__ == '__main__':
    raise SystemExit(main())
