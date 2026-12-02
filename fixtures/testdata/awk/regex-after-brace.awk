BEGIN { FS="," } /^foo#bar/ { print $1 }
