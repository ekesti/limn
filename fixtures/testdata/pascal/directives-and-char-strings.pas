{$MODE OBJFPC}
(*$IFDEF DEBUG*)
unit CharDemo;

interface

const
  DecCh = #1_23;
  HexCh = #$7_B;
  OctCh = #&123;
  BinCh = #%1_111011;
  Mask = $FF_00;

procedure Run;

implementation

{ Brace comment }
(* Paren-star comment *)
procedure Run;
var
  S: String;
begin
  S := 'it''s ' + #13#$0A;
end;

end.
(*$ENDIF*)
