// ANTLR4 sample
grammar Expr;
@header { package expr; }
expr : expr '+' term #AddExpr
     | ID ;
ID : [a-zA-Z_]+ ;
WS : [ \t]+ -> skip ;
