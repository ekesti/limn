#!/usr/bin/env escript
-module(demo).

main(_Args) ->
    Block = """
        "quoted" text inside
        triple-quoted string
        """,
    Raw = ~B["raw" \path\],
    Esc = ~s"escaped \"quote\"\n",
    Angle = ~B<a < b>,
    Slash = ~/regex\/body/,
    Triple = ~"""
        sigil block
        """,
    {Block, Raw, Esc, Angle, Slash, Triple}.
