#!/bin/sh
set -eu
. "$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)/lib.sh"

binary=${1:-"$repo_root/bin/esgw"}
if [ ! -x "$binary" ]; then
	echo "error: esgw binary is not executable: $binary" >&2
	exit 1
fi
require_root
ensure_account
install_layout
installed=$(root_path /usr/local/bin/esgw)
if [ ! -x "$installed" ]; then
	echo "error: esgw is not installed: $installed" >&2
	exit 1
fi
stamp=$(date -u +%Y%m%d%H%M%S)
backup_dir=$(root_path "/var/backups/esgw/upgrade-${stamp}-$$")
install -d -m 0700 "$backup_dir"

service_stopped=false
snapshot_ready=false
restart_after_failure() {
	status=$?
	trap - EXIT
	if [ "$status" -ne 0 ] && $snapshot_ready; then
		echo "esgw upgrade failed; restoring rollback snapshot: $backup_dir" >&2
		if ! DESTDIR="$destdir" "$repo_root/packaging/scripts/rollback.sh" "$backup_dir" >&2; then
			echo "error: automatic rollback failed; snapshot retained at $backup_dir" >&2
		fi
	elif [ "$status" -ne 0 ] && $service_stopped && [ -z "$destdir" ]; then
		systemctl start esgw.service >/dev/null 2>&1 || true
	fi
	exit "$status"
}
trap restart_after_failure EXIT
stop_for_consistent_state
if [ -z "$destdir" ]; then
	service_stopped=true
fi

cp -p "$installed" "$backup_dir/esgw"
previous="$installed.previous.$stamp"
cp -p "$installed" "$previous"
archive_root=${destdir:-/}
set -- etc/esgw var/lib/esgw
[ ! -e "$archive_root/usr/lib/systemd/system/esgw.service" ] || set -- "$@" usr/lib/systemd/system/esgw.service
[ ! -e "$archive_root/usr/lib/tmpfiles.d/esgw.conf" ] || set -- "$@" usr/lib/tmpfiles.d/esgw.conf
tar --numeric-owner -C "$archive_root" -cpf "$backup_dir/state.tar" "$@"
chmod 0600 "$backup_dir/state.tar"
{
	printf 'created_at=%s\n' "$stamp"
	printf 'binary=%s\n' "$installed"
	printf 'state_archive=state.tar\n'
} >"$backup_dir/manifest"
chmod 0600 "$backup_dir/manifest"
snapshot_ready=true

atomic_install "$binary" "$installed" 0755
install_support_files
reload_and_restart
if [ -z "$destdir" ]; then
	health_url=${ESGW_UPGRADE_HEALTH_URL:-http://127.0.0.1:8080/readyz}
	ready=false
	attempt=0
	while [ "$attempt" -lt 30 ]; do
		if "$installed" healthcheck --url "$health_url" --timeout 2s >/dev/null 2>&1; then
			ready=true
			break
		fi
		attempt=$((attempt + 1))
		sleep 1
	done
	if ! $ready; then
		echo "error: upgraded esgw did not become ready at $health_url" >&2
		exit 1
	fi
fi
service_stopped=false
snapshot_ready=false
trap - EXIT
echo "esgw upgraded; rollback snapshot: $backup_dir"
