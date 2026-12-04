{- Nested {- Elm -} block comment -}
module Demo exposing (Model, greet)

type alias Model =
    { name : String
    , quote : Char
    }

greet : Model -> String
greet model' =
    let
        ch = '\''
        banner = """Hello "Elm"!"""
    in
    banner ++ model'.name
