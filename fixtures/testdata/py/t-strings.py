# Python 3.14 template strings (t-strings)
basic = t"hello {name}"
upper = T'value={count:04d} and {{literal}}'
raw_t = rt"path\n{folder}"
multi = t"""
first {a + b!r}
second
"""
