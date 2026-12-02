{- Haskell {- nested -} comment -}
module Demo where
data Box a = Box a deriving (Show)
id' :: a -> a
id' x = let c = 'a' in x
