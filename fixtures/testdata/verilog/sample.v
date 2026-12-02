// Verilog sample
`define WIDTH 8
module alu(input logic [7:0] a, output logic [7:0] y);
  always_comb y = a + 8'hFF;
  initial $display("y=%h", y);
endmodule
