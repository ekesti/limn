#!/usr/bin/env nu
# Nushell structured pipeline
def list-large [min_size: filesize = 4kb, --timeout: duration = 5sec] {
    let raw = r#'C:\Users\demo'#
    ls --all
    | where size > $min_size and type == "file"
    | each {|row| $"($row.name): ($row.size) (in ($timeout))" }
}
