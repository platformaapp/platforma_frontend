#!/usr/bin/env bash
# Docker HTTPS MSS workaround. Does not open ports or change the INPUT policy.
set -euo pipefail
operation=${1:-}
external_interface=${2:-ens3}
segment_size=${3:-1360}
chain=PLATFORMA_HTTPS_MSS
iptables_bin=${IPTABLES_BIN:-iptables}
if [[ ! "$external_interface" =~ ^[a-zA-Z0-9_.:-]+$ ]] || [[ ! "$segment_size" =~ ^[0-9]{3,4}$ ]] || (( segment_size < 536 || segment_size > 1460 )); then
  echo 'Invalid interface or MSS (expected 536..1460)' >&2
  exit 1
fi
ipt() { "$iptables_bin" -w 10 -t mangle "$@"; }
case "$operation" in
  apply)
    if ! ipt -S "$chain" >/dev/null 2>&1; then ipt -N "$chain"; fi
    # Only flush our own chain; retain UFW, Docker and all unrelated rules.
    ipt -F "$chain"
    ipt -A "$chain" -i "$external_interface" -p tcp --dport 443 --tcp-flags SYN,RST SYN -j TCPMSS --set-mss "$segment_size"
    ipt -A "$chain" -o "$external_interface" -p tcp --sport 443 --tcp-flags SYN,RST SYN -j TCPMSS --set-mss "$segment_size"
    if ! ipt -C FORWARD -j "$chain" >/dev/null 2>&1; then ipt -I FORWARD 1 -j "$chain"; fi
    ;;
  remove)
    while ipt -C FORWARD -j "$chain" >/dev/null 2>&1; do ipt -D FORWARD -j "$chain"; done
    if ipt -S "$chain" >/dev/null 2>&1; then ipt -F "$chain"; ipt -X "$chain"; fi
    ;;
  status)
    ipt -S "$chain"
    ipt -C FORWARD -j "$chain"
    ;;
  *) echo "Usage: $0 apply|remove|status [interface] [MSS]" >&2; exit 1 ;;
esac
