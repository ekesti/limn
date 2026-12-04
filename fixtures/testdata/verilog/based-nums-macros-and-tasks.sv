`timescale 1ns/1ps
`define WIDTH 32

module counter #(parameter int N = `WIDTH) (
    input  logic         clk,
    input  logic         rst_n,
    output logic [N-1:0] q
);
    localparam logic [7:0] INIT = 8'hA5;
    logic [3:0] mask = 4'b10_xz;
    logic signed [7:0] neg = 8'sd12;

    always_ff @(posedge clk or negedge rst_n) begin
        if (!rst_n) q <= '0;
        else        q <= q + 1;
    end

    initial $display("width=%0d bits=%0d", N, $clog2(N));
endmodule
