{$MODE OBJFPC}
program Demo;
{ brace comment }
var s: string;
begin
  s := 'it''s' + #10;
  if true then WriteLn(s, $FF);
end.
