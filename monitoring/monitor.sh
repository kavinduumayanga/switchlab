#!/usr/bin/env bash
# SwitchLab sequential HTTP probe. Keep compatible with Bash 3.2.
set -u
export LC_ALL=C

usage() {
  cat <<'HELP'
Usage: bash monitoring/monitor.sh [options]
  --url URL         HTTP(S) endpoint (default http://localhost:8080/api/report)
  --interval SEC    Delay after each probe (default 0.5)
  --timeout SEC     Maximum request time (default 2)
  --no-color        Disable ANSI colors
  --help            Show this help
Times accept 0.001 to 86400 seconds with up to three decimal places.
Default probes measure report generation. Example: bash monitoring/monitor.sh --url http://localhost:8081/api/report
Press Ctrl+C to stop and print sampled availability.
HELP
}

invalid() { printf 'SwitchLab: %s\n' "$1" >&2; usage >&2; exit 2; }
valid_time() {
  local pattern='^([0-9]{1,5}([.][0-9]{1,3})?|[.][0-9]{1,3})$'
  [[ $1 =~ $pattern ]] && awk -v n="$1" 'BEGIN {exit !(n+0 >= .001 && n+0 <= 86400)}'
}
valid_url() {
  local pattern='^https?://([A-Za-z0-9_-]+([.][A-Za-z0-9_-]+)*|\[[0-9a-fA-F:]+\])(:([0-9]{1,5}))?([/?][^[:space:][:cntrl:]]*)?$'
  [[ $1 =~ $pattern ]] || return 1
  local port=${BASH_REMATCH[4]:-80}
  (( 10#$port >= 1 && 10#$port <= 65535 ))
}

url=http://localhost:8080/api/report
interval=0.5
timeout=2
color=1
while (( $# )); do
  case $1 in
    --help) usage; exit 0 ;;
    --no-color) color=0 ;;
    --url|--interval|--timeout)
      (( $# >= 2 )) || invalid "Missing value for $1"
      case $1 in
        --url) valid_url "$2" || invalid 'Invalid HTTP(S) URL'; url=$2 ;;
        --interval) valid_time "$2" || invalid 'Invalid interval'; interval=$2 ;;
        --timeout) valid_time "$2" || invalid 'Invalid timeout'; timeout=$2 ;;
      esac
      shift ;;
    *) invalid 'Unknown argument' ;;
  esac
  shift
done
command -v curl >/dev/null || { echo 'curl is required' >&2; exit 1; }

reset= grey= cyan= green= red= yellow= bold=
if (( color )) && [[ -t 1 && ${TERM:-} != dumb && -z ${NO_COLOR:-} ]]; then
  reset=$'\033[0m'; grey=$'\033[90m'; cyan=$'\033[96m'; green=$'\033[92m'
  red=$'\033[91m'; yellow=$'\033[93m'; bold=$'\033[1m'
fi

total=0; good=0; failed=0; timeouts=0; connections=0; errors=0
sum=0; minimum=0; maximum=0; changes=0
episodes=0; since=0; longest=0; observed=0
initial=; last=; last_env=; child=; stopping=0
started=$(date +%s)
work=$(mktemp -d "${TMPDIR:-/tmp}/switchlab.XXXXXXXX") || exit 1
trap 'rm -rf -- "$work"' EXIT

# Interrupt even a long timeout or sleep. Discard any unfinished probe.
stop() {
  stopping=1
  if [[ -n $child ]]; then kill -TERM "$child" 2>/dev/null || :; fi
}
trap stop INT TERM
wait_child() {
  child=$!
  if (( stopping )); then stop; fi
  wait "$child" 2>/dev/null
  result=$?
  if (( stopping )); then wait "$child" 2>/dev/null || :; fi
  child=
}

event() { printf '%s  %s%s%s\n' "$clock" "$1" "$2" "$reset"; }

# A proxy CONNECT or interim HTTP response can precede the actual response.
read_headers() {
  awk '
    {sub(/\r$/, "")}
    /^HTTP\// {v=e=""; next}
    {
      key=tolower(substr($0, 1, index($0, ":")))
      if (key=="x-app-version:" || key=="x-app-environment:") {
        sub(/^[^:]*:[ \t]*/, ""); sub(/[ \t]+$/, "")
        if ($0 !~ /^[A-Za-z0-9][A-Za-z0-9._-]*$/) next
        if (key=="x-app-version:") v=$0; else e=$0
      }
    }
    END {print (v != "" ? "v" v : "-"), (e != "" ? e : "-")}
  ' "$work/headers"
}

release() {
  if [[ $version != - ]]; then
    if [[ -n $last && $version != "$last" ]]; then
      changes=$((changes + 1))
      event "$yellow" "RELEASE CHANGE DETECTED: $last -> $version"
    fi
    initial=${initial:-$version}
    last=$version
  fi
  if [[ $environment != - ]]; then
    if [[ -n $last_env && $environment != "$last_env" ]]; then
      event "$yellow" "ENVIRONMENT CHANGE DETECTED: $last_env -> $environment"
    fi
    last_env=$environment
  fi
}

close_episode() {
  duration=$((now - since))
  (( duration < 0 )) && duration=0
  observed=$((observed + duration))
  (( duration > longest )) && longest=$duration
  since=0
}

record() {
  total=$((total + 1))
  status=$code
  status_color=$red
  if (( result == 0 )) && [[ $code == 2[0-9][0-9] ]]; then
    status_color=$green
    good=$((good + 1))
    sum=$((sum + us))
    (( good == 1 || us < minimum )) && minimum=$us
    (( us > maximum )) && maximum=$us
    if (( since )); then
      close_episode
      event "$green" "SERVICE RECOVERED  |  observed failure period ~${duration}s"
    fi
    return
  fi

  failed=$((failed + 1))
  case $result in
    0) errors=$((errors + 1)) ;;
    28) status=TIMEOUT; timeouts=$((timeouts + 1)) ;;
    *)
      connections=$((connections + 1))
      case $result in
        5|6) status=DNS ;;
        7) status=CONNECT ;;
        *) status="CURL $result" ;;
      esac ;;
  esac
  if (( ! since )); then
    since=$now
    episodes=$((episodes + 1))
    event "$red" "OUTAGE DETECTED  |  episode $episodes"
  fi
}

summary() {
  local ongoing= availability='n/a' latency='n/a'
  now=$(date +%s)
  if (( since )); then
    close_episode
    ongoing="  (ongoing ~${duration}s)"
  fi
  if (( total )); then
    availability=$(awk -v g="$good" -v t="$total" 'BEGIN {printf "%.3f%%", 100*g/t}')
  fi
  if (( good )); then
    latency=$(awk -v s="$sum" -v n="$good" -v lo="$minimum" -v hi="$maximum" \
      'BEGIN {printf "%.2f / %.2f / %.2f ms", s/n/1000, lo/1000, hi/1000}')
  fi
  printf '\n%sSwitchLab  /  Probe summary%s\n' "$bold" "$reset"
  printf '  Monitoring duration       %ss\n' "$((now - started))"
  printf '  Total requests            %s\n  Successful requests       %s\n  Failed requests           %s\n' "$total" "$good" "$failed"
  printf '  Timeout / connection / HTTP errors   %s / %s / %s\n' "$timeouts" "$connections" "$errors"
  printf '  Request availability      %s\n' "$availability"
  printf '  Successful latency (avg / min / max)  %s\n' "$latency"
  printf '  Observed failure episodes %s%s\n' "$episodes" "$ongoing"
  printf '  Longest observed failure  ~%ss\n  Total observed failure    ~%ss\n' "$longest" "$observed"
  printf '  Initial / final release   %s / %s\n  Release changes           %s\n' "${initial:-unknown}" "${last:-unknown}" "$changes"
  if (( total && !failed )); then
    printf '%sZERO FAILED PROBES OBSERVED%s\n' "$green" "$reset"
  fi
  printf '%sSampled requests only. Failure periods are estimates, rounded to whole seconds.%s\n' "$grey" "$reset"
}

printf '\n%sSwitchLab%s  /  HTTP availability\n' "$cyan" "$reset"
printf '%sTarget    %s\nInterval  %ss    Timeout  %ss    Started  %s%s\n\n' "$grey" "$url" "$interval" "$timeout" "$(date '+%Y-%m-%d %H:%M:%S %Z')" "$reset"
printf '%s%-10s %-10s %-14s %-12s %10s%s\n' "$bold" TIME HTTP ENVIRONMENT VERSION LATENCY "$reset"
while (( !stopping )); do
  : > "$work/headers"
  curl -q -s -g --max-time "$timeout" -H 'Cache-Control: no-cache, no-store' \
    -H 'Pragma: no-cache' -D "$work/headers" -o /dev/null \
    -w '%{http_code} %{time_total}\n' -- "$url" > "$work/metrics" &
  wait_child
  (( stopping )) && break
  read -r code elapsed < "$work/metrics"
  code=${code:-000}
  read -r now clock < <(date '+%s %H:%M:%S') || break
  read -r version environment < <(read_headers) || break
  read -r us ms < <(awk -v t="${elapsed:-0}" 'BEGIN {printf "%.0f %.1f\n", t*1000000, t*1000}') || break
  release
  record
  case $environment in
    blue) tint=$cyan ;;
    green) tint=$green ;;
    red|faulty) tint=$red ;;
    *) tint=$grey ;;
  esac
  printf '%s%-10s%s %s%-10s%s %s%-14s %-12s%s %7s ms' "$grey" "$clock" "$reset" \
    "$status_color" "$status" "$reset" "$tint" "$environment" "$version" "$reset" "$ms"
  if (( result )); then
    printf '  %scurl %s / HTTP %s%s' "$grey" "$result" "$code" "$reset"
  fi
  if (( since )); then printf '  %s~%ss failing%s' "$red" "$((now - since))" "$reset"; fi
  printf '\n'
  (( stopping )) && break
  sleep "$interval" &
  wait_child
done
summary
