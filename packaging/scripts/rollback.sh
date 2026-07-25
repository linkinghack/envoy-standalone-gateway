#!/bin/sh
set -eu
. "$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)/lib.sh"

backup_dir=${1:-}
if [ -z "$backup_dir" ]; then
	echo "usage: $0 <upgrade-snapshot-directory>" >&2
	exit 2
fi
require_root
install_layout
backup_root=$(readlink -f "$(root_path /var/backups/esgw)")
if [ -L "$backup_dir" ]; then
	echo "error: upgrade snapshot must not be a symlink: $backup_dir" >&2
	exit 1
fi
canonical_backup=$(readlink -f "$backup_dir" 2>/dev/null || true)
case "$canonical_backup" in
	"$backup_root"/upgrade-*) backup_dir=$canonical_backup ;;
	*) echo "error: upgrade snapshot must be under $backup_root: $backup_dir" >&2; exit 1 ;;
esac
if [ ! -x "$backup_dir/esgw" ] || [ ! -f "$backup_dir/state.tar" ] || [ ! -f "$backup_dir/manifest" ]; then
	echo "error: invalid upgrade snapshot: $backup_dir" >&2
	exit 1
fi
for entry in "$backup_dir/esgw" "$backup_dir/state.tar" "$backup_dir/manifest"; do
	if [ -L "$entry" ]; then
		echo "error: upgrade snapshot contains a symlink: $entry" >&2
		exit 1
	fi
done
tar -tf "$backup_dir/state.tar" | while IFS= read -r entry; do
	case "$entry" in
		etc/esgw | etc/esgw/* | var/lib/esgw | var/lib/esgw/* | usr/lib/systemd/system/esgw.service | usr/lib/tmpfiles.d/esgw.conf) ;;
		*) echo "error: unsafe path in upgrade snapshot: $entry" >&2; exit 1 ;;
	esac
done

installed=$(root_path /usr/local/bin/esgw)
stamp=$(date -u +%Y%m%d%H%M%S)
if [ -e "$installed" ]; then
	cp -p "$installed" "$installed.failed.$stamp"
fi
stop_for_consistent_state
archive_root=${destdir:-/}
rm -rf "$(root_path /etc/esgw)" "$(root_path /var/lib/esgw)"
rm -f "$(root_path /usr/lib/systemd/system/esgw.service)" "$(root_path /usr/lib/tmpfiles.d/esgw.conf)"
tar --numeric-owner -C "$archive_root" -xpf "$backup_dir/state.tar"
atomic_install "$backup_dir/esgw" "$installed" 0755
if [ -z "$destdir" ]; then
	chown -R esgw:esgw /var/lib/esgw /etc/esgw
	reload_and_restart
fi
echo "esgw rollback restored binary and persistent snapshot: $backup_dir"
