#!/bin/sh
set -eu

export PATH=/usr/sbin:/usr/bin:/sbin:/bin
export LC_ALL=C
export DEBIAN_FRONTEND=noninteractive
umask 077

[ "$(/usr/bin/id -u)" = 0 ] && [ "$#" = 3 ] || exit 65
version=$1
hash=$2
size=$3

version_format='(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)'
valid_version() {
  case "$1" in ''|*[!0-9.]*) return 1 ;; esac
  [ "${#1}" -le 50 ] && printf '%s\n' "$1" | /usr/bin/grep -Eq "^${version_format}$"
}
valid_version "$version" || exit 65
case "$hash" in *[!0-9a-f]*) exit 65 ;; esac
[ "${#hash}" = 64 ] || exit 65
case "$size" in ''|0*|*[!0-9]*) exit 65 ;; esac
[ "${#size}" -le 10 ] && [ "$size" -le 2147483647 ] || exit 65

# Nothing elevated opens a caller-controlled file. Only the authenticated
# process can write this bounded receipt, and apt reads the same verified file.
stage=$(/usr/bin/mktemp -d /tmp/openpe-debian-update.XXXXXXXXXX)
package="$stage/openpe.deb"
cleanup() {
  /usr/bin/rm -f -- "$package"
  /usr/bin/rmdir -- "$stage"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
/usr/bin/head -c "$((size + 1))" > "$package"
[ "$(/usr/bin/stat -c '%s' -- "$package")" = "$size" ] || exit 65
sum=$(/usr/bin/sha256sum -- "$package")
[ "${sum%% *}" = "$hash" ] || exit 65
metadata=$(/usr/bin/dpkg-deb --show --showformat='${Package} ${Architecture} ${Version}' "$package")
[ "$metadata" = "openpe amd64 $version" ] || exit 65

installed=$(/usr/bin/dpkg-query --show --showformat='${Status} ${Version}' openpe:amd64)
case "$installed" in 'install ok installed '*) current=${installed#'install ok installed '} ;; *) exit 65 ;; esac
valid_version "$current" && /usr/bin/dpkg --compare-versions "$current" lt "$version" || exit 65

/usr/bin/apt-get --assume-yes --no-download --only-upgrade --no-remove --no-install-recommends --no-install-suggests install -- "$package" < /dev/null
