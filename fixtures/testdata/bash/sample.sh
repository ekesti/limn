#!/usr/bin/env bash
# TODO check
NAME="world"
if [ -n "$NAME" ]; then
  echo "hi ${NAME} $(pwd)" --flag
fi
