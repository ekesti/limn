BEGIN {
    n = gsub(//, "-", s)
    word = @/[a-z]+/
    FS = @/:/
    split("a:b", parts, @/:/)
    print $1, $NF / 2
}
/^#/ { next }
