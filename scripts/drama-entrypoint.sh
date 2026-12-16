#!/bin/sh
set -eu
# Railway mounts its persistent volume after the image is built.
mkdir -p /data
chown node:node /data
exec gosu node "$@"
