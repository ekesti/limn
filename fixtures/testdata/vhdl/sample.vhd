-- VHDL sample
entity reg is
  port (clk : in std_logic; q : out std_logic);
end entity reg;
architecture rtl of reg is
begin
  if clk'event and clk = '1' then q <= '0'; end if;
end architecture rtl;
