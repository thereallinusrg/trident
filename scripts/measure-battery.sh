#!/bin/sh
# Battery measurement for background mode (#30). Runs ON THE PHONE (busybox sh), detached, so no SSH session keeps
# the phone awake during the run:
#   scp scripts/measure-battery.sh defaultuser@jolla:/tmp/
#   ssh defaultuser@jolla 'nohup sh /tmp/measure-battery.sh A 120 >/dev/null 2>&1 &'
# Then unplug the charger and turn the screen off. Afterwards: ssh defaultuser@jolla cat /tmp/battery-A.csv
#
# Arguments: a run label (A: Trident quit, B: background mode idle, C: background mode, a message every 15 min) and
# the run length in minutes (default 120). Logs one CSV line per minute (fewer while the phone sleeps) to
# /tmp/battery-<label>.csv: time, battery level (%), charge (µAh, if the driver has it), status, and the CPU time
# (clock ticks, utime+stime) of harbour-trident and of its Node backend (empty when not running). The level moves in
# whole percent, too coarse for a 2-hour run (#132), and the Jolla's charge_counter is the same percent in µAh. The
# last column is the Jolla's MediaTek fuel gauge level in 0.01 % (it moves in 0.5 % steps), empty elsewhere.
set -eu

label="${1:?usage: measure-battery.sh <label> [minutes]}"
minutes="${2:-120}"
out="/tmp/battery-$label.csv"

battery=""
for dir in /sys/class/power_supply/*; do
    if [ "$(cat "$dir/type" 2>/dev/null)" = Battery ]; then
        battery="$dir"
        break
    fi
done
[ -n "$battery" ] || { echo "no battery in /sys/class/power_supply" >&2; exit 1; }

# utime+stime of the first process whose command line starts with $1 (not sailjail's or firejail's, whose arguments
# contain it too), from /proc/<pid>/stat (fields 14 and 15; field 2, the name, has no spaces for these processes).
cpu_ticks() {
    for stat in /proc/[0-9]*/stat; do
        dir="${stat%/stat}"
        if { tr '\0' ' ' <"$dir/cmdline"; } 2>/dev/null | grep -q -- "^$1"; then
            awk '{ print $14 + $15 }' "$stat" 2>/dev/null && return
        fi
    done
    echo ""
}

# The Jolla's driver has charge_counter, not charge_now.
charge() {
    cat "$battery/charge_now" 2>/dev/null || cat "$battery/charge_counter" 2>/dev/null || true
}

gauge_level() {
    cat /sys/class/power_supply/mt6720-gauge/capacity_level 2>/dev/null || true
}

echo "time,level,charge_uah,status,app_ticks,backend_ticks,gauge_level_x100" >"$out"
# The backend is node with a V8 flag first; scripts run with the same node by hand (probes, tests) are not.
# By the clock: with the screen off the phone suspends, and `sleep` doesn't count that time (a 2-hour run once took 9).
end=$(($(date +%s) + minutes * 60))
while :; do
    echo "$(date +%s),$(cat "$battery/capacity"),$(charge),$(cat "$battery/status"),$(cpu_ticks /usr/bin/harbour-trident),$(cpu_ticks "/usr/share/harbour-trident/node/bin/node --"),$(gauge_level)" >>"$out"
    [ "$(date +%s)" -lt "$end" ] || break
    sleep 60
done
