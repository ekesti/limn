(* Coq (* nested *) comment *)
Require Import Arith.

Inductive tree (A : Type) : Type :=
  | Leaf : tree A
  | Node : A -> tree A -> tree A -> tree A.

Fixpoint size {A : Type} (t : tree A) : nat :=
  match t with
  | Leaf => 0
  | Node _ l r => 1 + size l + size r
  end.

Lemma add_zero_r : forall n : nat, n + 0 = n.
Proof.
  intros n. induction n as [| n' IH].
  - reflexivity.
  - simpl. rewrite IH. reflexivity.
Qed.
