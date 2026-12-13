#!/bin/sh
# Connect this computer. Needs Node.js 18 or newer.
exec node "$(dirname "$0")/solina-bridge.mjs" "$@"
