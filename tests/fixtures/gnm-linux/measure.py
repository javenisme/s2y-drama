"""Linux CI only: distinguish largest waited-process RSS from cgroup cache peak."""
import json
from pathlib import Path
import resource
import subprocess
import sys
import time
began = time.monotonic()
result = subprocess.run(['/usr/local/bin/node', '--experimental-strip-types', str(Path(__file__).with_name('check.ts'))], check=False)
usage = resource.getrusage(resource.RUSAGE_CHILDREN)
print(json.dumps({'kind': 'gnm-process-resource-summary', 'childExitCode': result.returncode,
    'elapsedSeconds': time.monotonic()-began, 'waitedProcessMaxRssBytes': usage.ru_maxrss*1024,
    'userCpuSeconds': usage.ru_utime, 'systemCpuSeconds': usage.ru_stime,
    'scope': 'Linux largest waited process RSS, not aggregate cgroup or Railway billing'}), flush=True)
sys.exit(result.returncode)
