#!/usr/bin/env bash
# Use JDK 17 without changing the user's global JAVA_HOME.
set -euo pipefail
cd "$(dirname "$0")"
if [[ "$(uname -s)" == Darwin ]]; then
  JAVA_HOME=$(/usr/libexec/java_home -v 17 2>/dev/null) || {
    echo "JDK 17 is required. Install JDK 17 and retry." >&2
    exit 1
  }
  export JAVA_HOME
fi
if [[ -n "${JAVA_HOME:-}" ]]; then
  export PATH="$JAVA_HOME/bin:$PATH"
fi
java_version=$(java -version 2>&1 | head -n 1 || true)
case "$java_version" in
  *'"17.'* | *'"17"'*) ;;
  *) echo "JackYun Android requires JDK 17; detected: $java_version" >&2; exit 1 ;;
esac
echo "Building JackYun Android with $java_version"
if [[ $# -eq 0 ]]; then set -- :app:assembleDebug; fi
exec ./gradlew "$@"
