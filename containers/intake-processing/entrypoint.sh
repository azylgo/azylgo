#!/bin/sh
set -eu

test -w /scratch
test ! -w /srv/intake-processor
umask 077
exec python3 -I -B /srv/intake-processor/server.py
