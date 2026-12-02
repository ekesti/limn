# Elixir sample
defmodule Demo do
  @vsn 1
  def hi(name) when is_binary(name) do
    re = ~r/hello/i
    {:ok, "hi #{name}", re}
  end
end
