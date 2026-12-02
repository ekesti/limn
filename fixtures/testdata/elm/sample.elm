{- Elm {- nested -} comment -}
module Main exposing (greet)
type Msg = Reset
greet : String -> String
greet name = "hi " ++ name
