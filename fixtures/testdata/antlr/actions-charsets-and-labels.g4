grammar Calc;

@lexer::members {
    // action comment
}

expr[int prec]
    : expr '*' expr # MulExpr
    | INT           # IntExpr
    ;

INT : [0-9]+ ;
WS  : [ \t\r\n]+ -> skip ;
STR : '\'' (~['\\\r\n] | '\\' .)* '\'' ;
