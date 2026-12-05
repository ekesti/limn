#!/usr/bin/env fish
# Fish shell function
function greet --description 'Print greeting'
    set -l name $argv[1]
    if test -z "$name"
        set name 'world\'s best'
    end
    for i in (seq 1 3)
        echo "Hello, $name (#$i)!" | string upper
    end
    echo hello-world 2> /dev/null
    echo 'C:\new\path'
end
