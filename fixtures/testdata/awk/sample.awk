# AWK sample
BEGIN { total = 0 }
/^err/ && $2 > 10 { total += $2; print $1, total }
END { printf "sum=%d\n", total }
