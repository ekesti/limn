-- Real comments vs Haskell symbol operators containing dashes
(-->) :: Int -> Int -> Int
a --> b = a + b -- trailing comment

x !-- y = x - y
z --! w = z * w
p #---# q = p + q
--- divider comment
--test without space
y = x' + 1
