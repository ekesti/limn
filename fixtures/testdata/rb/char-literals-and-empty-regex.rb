# Character literals vs ternary and empty regex
chars = [?a, ?\n, ?\s, ?", ?']
val = ok ? 'yes' : 'no'
empty = //
puts chars, val, empty
