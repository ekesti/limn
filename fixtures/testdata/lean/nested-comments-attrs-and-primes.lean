/-- Doc comment with /- nested comment -/ inside -/
@[simp]
theorem add_zero' (n : Nat) : n + 0 = n := by
  let ch : Char := '\n'
  let x' := n
  rfl
