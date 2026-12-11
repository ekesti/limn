{- PureScript {- nested -} comment -}
module Main where

import Prelude
import Effect (Effect)
import Data.Maybe (Maybe(..))

-- Type definition and record
newtype UserId = UserId Int

greet :: forall a. Show a => a -> String
greet x = """Hello,
world!""" <> " " <> show x

main :: Effect Unit
main = do
  let ch = 'a'
  let ok = true
  pure unit
