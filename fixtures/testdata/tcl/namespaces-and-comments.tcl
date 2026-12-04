# Line comment at start
namespace eval ::demo {
    variable color #ff0000
    proc greet {name} {
        set prefix $::demo::color ;# inline comment
        puts "${::demo::color}: $prefix -> $name"
    }
}
