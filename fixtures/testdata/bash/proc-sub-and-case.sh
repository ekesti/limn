diff <(sort a.txt) <(sort b.txt)
case "$1" in
  --help|-h) echo "help" ;;
  *) echo "other" ;;
esac
