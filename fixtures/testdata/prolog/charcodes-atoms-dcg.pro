% Character codes, quoted atoms, and DCG rules
is_quote(0'") :- !.
is_apos(0'') :- !.
is_newline(0'\n) :- !.
is_digit(C) :- C >= 0'0, C =< 0'9.

/* Multi-line
   block comment */
atom_test('hello\'world', "double \"quoted\"").
sentence --> noun_phrase, verb_phrase.
check(X, _Unused) :- X \= 0, \+ fail.
