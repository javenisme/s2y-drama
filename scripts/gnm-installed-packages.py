"""Audit every installed package version, including direct VCS installations."""
import importlib.metadata
import json
import re
import sys
packages = {}
for dist in importlib.metadata.distributions():
    name = re.sub(r'[-_.]+', '-', dist.metadata['Name']).lower()
    if name in packages and packages[name]['version'] != dist.version:
        raise ValueError('Ambiguous installed package version')
    direct = json.loads(dist.read_text('direct_url.json') or '{}')
    packages[name] = {'name': name, 'version': dist.version, **({'directSource': direct} if direct else {})}
if '--json' in sys.argv:
    print(json.dumps(list(sorted(packages.values(), key=lambda p: p['name'])), indent=2))
else:
    print('\n'.join(f"{p['name']}=={p['version']}" for p in sorted(packages.values(), key=lambda p: p['name'])))
