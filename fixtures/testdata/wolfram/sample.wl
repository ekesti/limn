(* Wolfram (* nested *) comment *)
BeginPackage["Demo`"];

square[x_Integer] := Module[{y = x^2}, y + 1];
sumAll[xs__] := Plus @@ {xs};

vals = Table[square[k], {k, 1, 5}];
scaled = (#1 * 2 &) /@ vals;
rule = x_ /; x > 10 :> x - 1;
result = scaled /. rule;
ok = True && (Pi > 3);
label = "done\n";

EndPackage[];
