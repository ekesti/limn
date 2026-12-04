%{
x = 'a'
%}
y = 2;

  %{  
  nested_outer = 1;
  %{
    nested_inner = 'b';
  %}
  %} not alone on line
  %}  
z = 3;

%{ trailing text makes this a single-line comment
a = 4;
b = 5; %{ not at line start
c = 6;
