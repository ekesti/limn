-- Qualified expressions, char literals, attributes, and based numbers
library ieee;
entity alu is
  generic (WIDTH : integer := 16#10#);
end entity alu;

architecture rtl of alu is
  constant MASK : integer := 16#FF_00#;
  constant BITS : integer := 2#1010_0101#;
  constant APOS : character := ''';
  signal q : std_logic := std_logic'('0');
begin
  /* VHDL-2008 block comment */
  process (clk) is
  begin
    if clk'event and clk = '1' then
      q <= std_logic'('Z');
    end if;
  end process;
end architecture rtl;
