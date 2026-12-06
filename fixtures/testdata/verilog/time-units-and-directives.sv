`timescale 10ns / 100ps
`define W 8
`ifdef W
#10ns a = 1;
#1.5us b = `W;
#1s c = 100ps;
`else
#5fs a = 0;
`endif
