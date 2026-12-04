-- Character literals, attributes, qualified expressions, and based numbers
package body Demo is
   Quote : constant Character := ''';
   Letter : constant Character := 'A';
   Mask : constant Integer := 16#FF_00#;
   Scaled : constant Float := 16#F.F#E+2;

   function Count (Arr : String) return Natural is
      S : constant String := String'("say ""hi""");
   begin
      if Arr(Arr'First) = Quote then
         return Arr'Length + S'Range'First;
      end if;
      return 0;
   end Count;
end Demo;
