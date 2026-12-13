#!/usr/bin/env python3
"""Repository-local validation uses the same portable toolchain lookup as startup."""
import sys
from start import environment, run

env = environment()
# Tests construct their own real roots; startup defaults would disable their fixture coverage.
if sys.argv[1] == 'test':
    env.pop('PROBE_ROOT', None)
commands = {
    'build': [['npm', 'run', 'build'], ['cargo', 'build', '--locked', '--workspace', '--features', 'dataprobe-desktop/custom-protocol']],
    'test': [['npm', 'test'], ['cargo', 'test', '--locked', '-p', 'dataprobe-core', '-p', 'dataprobe-server']],
    'lint': [['npm', 'exec', 'prettier', '--', '--check', 'packages', 'apps/web', 'apps/desktop/provider.ts', 'vite.config.ts'], ['cargo', 'clippy', '--locked', '--workspace', '--all-targets', '--', '-D', 'warnings']],
}
for command in commands[sys.argv[1]]:
    run(command, env)
