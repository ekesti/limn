export FIRN_SERVER=https://cache.so1ve.dev
export FIRN_ADMIN_TOKEN=<admin-token>

firn status
firn ls -q latchshot --owner so1ve
firn pr ls
firn pr rm so1ve latchshot 7
firn gc --dry-run
FOO=1 sudo firn gc && ./run.sh
for f in a b; do rm "$f"; done
