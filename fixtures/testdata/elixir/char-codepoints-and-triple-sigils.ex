defmodule SigilDemo do
  @doc """
  Triple-quoted sigils and character codepoints.
  """
  def run(x) do
    chars = [?a, ?\n, ?\u{1f600}, ?", ?']
    ok? = true
    block = ~S"""
      raw "quotes" and #{not_interp}
      """
    words = ~w(alpha beta)a
    {chars, ok?, block, words, x}
  end
end
