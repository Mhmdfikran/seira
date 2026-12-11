// The stand-ins that the install flow tests run on their fake server: sudo, id and the bundled installer.
export const SUDO_STUB = `#!/bin/sh
[ "\${FAKE_SUDO:-none}" = tty ] && { echo "sudo: sorry, you must have a tty to run sudo" >&2; exit 1; }
if [ "$1" = "-S" ]; then mode=S; shift; shift; shift; else mode=n; shift; fi
if [ "$mode" = n ]; then
  [ "\${FAKE_SUDO:-none}" = nopass ] || { echo "sudo: a password is required" >&2; exit 1; }
  exec "$@"
fi
[ "\${FAKE_SUDO:-none}" = none ] && { echo "alice is not in the sudoers file." >&2; exit 1; }
IFS= read -r pass
[ "$pass" = "$FAKE_SUDO_PASSWORD" ] || { echo "Sorry, try again." >&2; exit 1; }
[ "$1" = "-v" ] && exit 0
exec "$@"
`;
export const ID_STUB = `#!/bin/sh
if [ "$1" = "-u" ]; then echo "\${FAKE_UID:-0}"; else exec /usr/bin/id "$@"; fi
`;
export const INSTALLER = `#!/bin/sh
echo "$*" >> "$BOX/runs.log"
mode=install; email=""
while [ $# -gt 0 ]; do
  case "$1" in --check) mode=check;; --account-email) shift; email="$1";; esac
  shift
done
if [ "$mode" = check ]; then
  echo "::seira check os ok Debian is supported"
  if [ -f "$BOX/disk-bad" ]; then echo "::seira check disk fix Free up 20 GB of disk space"; echo "::seira checks fix"; exit 1; fi
  echo "::seira check disk ok Plenty of disk space"
  if [ -f "$BOX/leak" ]; then echo "::seira check account ok $(cat "$BOX/leak")"; fi
  if [ -f "$BOX/docker-bad" ]; then echo "::seira check docker-install fix Docker is not installed"; echo "::seira checks fix"; exit 1; fi
  if [ -f "$BOX/untested" ]; then echo "::seira check os fix This server runs Rocky Linux 9"; echo "::seira check apparmor-install fix AppArmor's tools are missing"; echo "::seira checks fix"; exit 1; fi
  if [ -f "$BOX/docker-broken" ]; then echo "::seira check docker fix Docker is stopped"; echo "::seira checks fix"; exit 1; fi
  echo "::seira checks ok"
  exit 0
fi
echo "::seira step docker start"
echo "::seira step docker done"
echo "::seira step signin start"
tries=0
while :; do
  echo "::seira ask code $email"
  IFS= read -r line
  echo "$line" >> "$BOX/stdin.log"
  tries=$((tries + 1))
  [ "$line" = "code 00000000" ] && [ "$tries" -lt 3 ] || break
done
case "$line" in "code "[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]) ;; *) echo "::seira step signin fail The code was not accepted"; echo "::seira fail The code was not accepted"; exit 1;; esac
echo "::seira step signin done"
if [ -f "$BOX/image-fails" ]; then echo "::seira step image start"; echo "::seira step image fail Docker could not pull the image"; echo "::seira fail Docker could not pull the image"; exit 1; fi
if [ -f "$BOX/drop" ]; then sleep 1; fi
tunnel=c-0123456789abcdef0123456789abcdef.example.test
[ -f "$BOX/plain-host" ] && tunnel=abc.example.test
[ -f "$BOX/other-suffix" ] && tunnel=c-0123456789abcdef0123456789abcdef.other.test
echo "::seira address https://$tunnel"
echo "::seira step pair done"
if [ -f "$BOX/other-origin" ]; then echo "::seira pair https://c-fedcba9876543210fedcba9876543210.example.test/pair#code=PAIR-CODE-1"
else echo "::seira pair https://$tunnel/pair#code=PAIR-CODE-1"; fi
echo "::seira done"
`;
