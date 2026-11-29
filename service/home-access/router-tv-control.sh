#!/bin/sh
# Forced-command helper for Asus router TV access control. Target file contains one MAC.
set -eu
PATH=/usr/sbin:/usr/bin:/sbin:/bin
TARGET_FILE=/jffs/.growth-island/tv-mac
case "${SSH_ORIGINAL_COMMAND:-}" in status|open|close) action=$SSH_ORIGINAL_COMMAND;; *) exit 64;; esac
[ -f "$TARGET_FILE" ] || exit 65
mac=$(cat "$TARGET_FILE" | tr 'a-f' 'A-F' | tr -d '\r\n')
printf '%s' "$mac" | grep -Eq '^([0-9A-F]{2}:){5}[0-9A-F]{2}$' || exit 65
mkdir /tmp/growth-island-tv-control.lock 2>/dev/null || exit 75
trap 'rmdir /tmp/growth-island-tv-control.lock 2>/dev/null || :' EXIT HUP INT TERM
macs=$(nvram get MULTIFILTER_MAC)
modes=$(nvram get MULTIFILTER_ENABLE)
global=$(nvram get MULTIFILTER_ALL)
case "$global" in 0|1) :;; *) exit 65;; esac
# Reject incomplete lists, invalid values, absent target and duplicate target.
entry=$(awk -v macs="$macs" -v modes="$modes" -v target="$mac" 'BEGIN {
 n=split(macs,a,">"); if(n!=split(modes,b,">"))exit 1;
 for(i=1;i<=n;i++){if(b[i]!~/^[012]$/)exit 1;if(toupper(a[i])==target){count++;idx=i}}
 if(count!=1)exit 1;
 for(i=1;i<=n;i++){
  open_out=open_out sprintf("%s%s",i==1?"":">",i==idx?"0":b[i]);
  close_out=close_out sprintf("%s%s",i==1?"":">",i==idx?"2":b[i]);
 }
 print b[idx] "|" open_out "|" close_out
}') || exit 65
mode=${entry%%|*}
rest=${entry#*|}
open_modes=${rest%%|*}
close_modes=${rest#*|}

has_drop_rule(){
 rules=$(iptables-save) || return 2
 if printf '%s\n' "$rules" | awk -v target="$mac" 'toupper($0) ~ ("--MAC-SOURCE " target) && $0 ~ /-j (DROP|REJECT)( |$)/ {found=1} END {exit !found}'; then
  return 0
 fi
 return 1
}

check_no_drop(){
 if has_drop_rule; then return 1; else rc=$?; [ "$rc" -eq 1 ]; fi
}

check_has_drop(){
 has_drop_rule
}

if [ "$action" = status ]; then
 if [ "$global" = 0 ] || [ "$mode" = 0 ]; then
  check_no_drop || exit 69
  printf 'open\n'; exit 0
 fi
 if [ "$mode" = 2 ]; then
  check_has_drop || exit 69
 fi
 printf 'blocked\n'; exit 0
fi

if [ "$action" = open ]; then
 if [ "$global" = 0 ] || [ "$mode" = 0 ]; then
  check_no_drop || exit 69
  printf 'open\n'; exit 0
 fi
 [ "$(nvram get MULTIFILTER_MAC)" = "$macs" ] || exit 75
 [ "$(nvram get MULTIFILTER_ENABLE)" = "$modes" ] || exit 75
 [ "$(nvram get MULTIFILTER_ALL)" = "$global" ] || exit 75
 nvram set "MULTIFILTER_ENABLE=$open_modes" >/dev/null
 nvram commit >/dev/null
 service restart_firewall >/dev/null
 [ "$(nvram get MULTIFILTER_ENABLE)" = "$open_modes" ] || exit 69
 check_no_drop || exit 69
 printf 'open\n'; exit 0
fi

# action = close: never mutate global MULTIFILTER_ALL; require global filter enabled.
[ "$global" = 1 ] || exit 69
if [ "$mode" = 2 ] && check_has_drop; then
 printf 'blocked\n'; exit 0
fi
[ "$(nvram get MULTIFILTER_MAC)" = "$macs" ] || exit 75
[ "$(nvram get MULTIFILTER_ENABLE)" = "$modes" ] || exit 75
[ "$(nvram get MULTIFILTER_ALL)" = "$global" ] || exit 75
nvram set "MULTIFILTER_ENABLE=$close_modes" >/dev/null
nvram commit >/dev/null
service restart_firewall >/dev/null
[ "$(nvram get MULTIFILTER_ENABLE)" = "$close_modes" ] || exit 69
check_has_drop || exit 69
printf 'blocked\n'
