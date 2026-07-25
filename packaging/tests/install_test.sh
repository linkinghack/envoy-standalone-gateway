#!/bin/sh
set -eu

root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
stage=$(mktemp -d)
fixture=$(mktemp -d)
cleanup() { rm -rf "$stage" "$fixture"; }
trap cleanup EXIT

file_mode() {
	if stat -c %a "$1" >/dev/null 2>&1; then
		stat -c %a "$1"
	else
		stat -f %Lp "$1"
	fi
}

printf '#!/bin/sh\necho first\n' >"$fixture/esgw-v1"
printf '#!/bin/sh\necho second\n' >"$fixture/esgw-v2"
chmod 0755 "$fixture/esgw-v1" "$fixture/esgw-v2"
printf '#!/bin/sh\nprintf "systemctl %%s\\n" "$*" >>"$LIFECYCLE_LOG"\n' >"$fixture/systemctl"
printf '#!/bin/sh\nprintf "tmpfiles %%s\\n" "$*" >>"$LIFECYCLE_LOG"\n' >"$fixture/systemd-tmpfiles"
chmod 0755 "$fixture/systemctl" "$fixture/systemd-tmpfiles"

for script in install.sh upgrade.sh rollback.sh uninstall.sh; do
	test -x "$root/packaging/scripts/$script" || {
		echo "packaging script is not executable: packaging/scripts/$script" >&2
		exit 1
	}
done

DESTDIR="$stage" "$root/packaging/scripts/install.sh" "$fixture/esgw-v1" >/dev/null
test -x "$stage/usr/local/bin/esgw"
test "$(file_mode "$stage/var/lib/esgw")" = 700
test "$(file_mode "$stage/var/backups/esgw")" = 700
test "$(file_mode "$stage/etc/esgw/esgw.yaml")" = 640
grep -q '^KillMode=process$' "$stage/usr/lib/systemd/system/esgw.service"
grep -q '^ProtectSystem=strict$' "$stage/usr/lib/systemd/system/esgw.service"

printf '\n# operator change\n' >>"$stage/etc/esgw/esgw.yaml"
mkdir -p "$stage/var/lib/esgw/certs/api" "$stage/var/lib/esgw/versions/000007/config"
printf 'old sqlite bytes\n' >"$stage/var/lib/esgw/esgw.db"
printf 'old private key\n' >"$stage/var/lib/esgw/certs/api/tls.key"
printf 'old version source\n' >"$stage/var/lib/esgw/versions/000007/config/gateway.yaml"
DESTDIR="$stage" "$root/packaging/scripts/install.sh" "$fixture/esgw-v1" >/dev/null
grep -q 'operator change' "$stage/etc/esgw/esgw.yaml"
upgrade_output=$(DESTDIR="$stage" "$root/packaging/scripts/upgrade.sh" "$fixture/esgw-v2")
grep -q 'operator change' "$stage/etc/esgw/esgw.yaml"
previous=$(find "$stage/usr/local/bin" -maxdepth 1 -name 'esgw.previous.*' -type f)
test -n "$previous"
grep -q 'first' "$previous"
grep -q 'second' "$stage/usr/local/bin/esgw"
backup_dir=$(printf '%s\n' "$upgrade_output" | sed -n 's/^esgw upgraded; rollback snapshot: //p')
test -d "$backup_dir"
test "$(file_mode "$backup_dir")" = 700
test "$(file_mode "$backup_dir/state.tar")" = 600
cp -R "$backup_dir" "$fixture/untrusted-snapshot"
if DESTDIR="$stage" "$root/packaging/scripts/rollback.sh" "$fixture/untrusted-snapshot" >"$fixture/unsafe.out" 2>&1; then
	echo "rollback accepted a snapshot outside the managed backup root" >&2
	exit 1
fi
grep -q 'must be under' "$fixture/unsafe.out" || {
	echo "rollback did not report the expected managed-root rejection" >&2
	cat "$fixture/unsafe.out" >&2
	exit 1
}
printf '# incompatible operator change\n' >"$stage/etc/esgw/esgw.yaml"
printf 'migrated sqlite bytes\n' >"$stage/var/lib/esgw/esgw.db"
printf 'rotated private key\n' >"$stage/var/lib/esgw/certs/api/tls.key"
printf 'new version source\n' >"$stage/var/lib/esgw/versions/000007/config/gateway.yaml"
DESTDIR="$stage" "$root/packaging/scripts/rollback.sh" "$backup_dir" >/dev/null
grep -q 'first' "$stage/usr/local/bin/esgw"
grep -q 'operator change' "$stage/etc/esgw/esgw.yaml"
grep -q 'old sqlite bytes' "$stage/var/lib/esgw/esgw.db"
grep -q 'old private key' "$stage/var/lib/esgw/certs/api/tls.key"
grep -q 'old version source' "$stage/var/lib/esgw/versions/000007/config/gateway.yaml"
failed=$(find "$stage/usr/local/bin" -maxdepth 1 -name 'esgw.failed.*' -type f)
test -n "$failed"
grep -q 'second' "$failed"

DESTDIR="$stage" "$root/packaging/scripts/uninstall.sh" >/dev/null
test ! -e "$stage/usr/local/bin/esgw"
test -e "$stage/etc/esgw/esgw.yaml"
test -d "$stage/var/lib/esgw"
DESTDIR="$stage" "$root/packaging/scripts/uninstall.sh" --purge >/dev/null
test ! -e "$stage/etc/esgw"
test ! -e "$stage/var/lib/esgw"

LIFECYCLE_LOG="$fixture/lifecycle.log"
export LIFECYCLE_LOG
(
	PATH="$fixture:$PATH"
	destdir=
	. "$root/packaging/scripts/lib.sh"
	reload_and_restart
)
grep -q '^systemctl daemon-reload$' "$LIFECYCLE_LOG"
grep -q '^systemctl enable esgw.service$' "$LIFECYCLE_LOG"
grep -q '^systemctl restart esgw.service$' "$LIFECYCLE_LOG"
echo "packaging install lifecycle: ok"
