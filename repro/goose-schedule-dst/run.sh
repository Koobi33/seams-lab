set -e
cargo build -q
# DST starts 7 s from now in a synthetic POSIX zone (std = UTC+0, dst = UTC+1)
T=$(( $(date +%s) + 7 )); J=$(date -u -r $T +%j | sed 's/^0*//'); AT=$(date -u -r $T +%H:%M:%S); H=$(date -u +%H | sed 's/^0//')
export TZ="STD0DST-1,J$J/$AT,J365/23:59:59"; echo "TZ=$TZ"
./target/debug/dstprobe "*/2 * $H * * *" 13
echo "-- restarted after the switch"; ./target/debug/dstprobe "*/2 * $H * * *" 5
