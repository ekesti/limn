s=${s//\"/\\\"}
if true; then
  printf '"%s"' "${s//\"/x}"
else
  echo ${s//\'/x} ${s//\`/x} ${s//\}/x} ${s:-$'it\'s'}
fi
