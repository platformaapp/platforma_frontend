#!/usr/bin/env bash
# Run on the production host after confirming the smaller-MSS workaround.
set -euo pipefail
if (( EUID != 0 )); then echo 'Run as root.' >&2; exit 1; fi
external_interface=${1:-ens3}
segment_size=${2:-1360}
if [[ ! "$external_interface" =~ ^[a-zA-Z0-9_.:-]+$ ]] || [[ ! "$segment_size" =~ ^[0-9]{3,4}$ ]] || (( segment_size < 536 || segment_size > 1460 )); then
  echo 'Invalid interface or MSS (expected 536..1460)' >&2; exit 1
fi
command -v iptables >/dev/null
command -v systemctl >/dev/null
ip link show dev "$external_interface" >/dev/null
source_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
install -m 0755 "$source_dir/https-mss.sh" /usr/local/sbin/platforma-https-mss
cat > /etc/systemd/system/platforma-https-mss.service <<UNIT
[Unit]
Description=Platforma Docker HTTPS TCP MSS workaround
Wants=network-online.target
After=network-online.target docker.service ufw.service

[Service]
Environment=PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/local/sbin/platforma-https-mss apply $external_interface $segment_size
ExecStop=/usr/local/sbin/platforma-https-mss remove $external_interface $segment_size

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable platforma-https-mss.service
systemctl restart platforma-https-mss.service
/usr/local/sbin/platforma-https-mss status "$external_interface" "$segment_size"
echo 'IPv4 Docker HTTPS MSS workaround enabled. Rollback: systemctl disable --now platforma-https-mss.service'
