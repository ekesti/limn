import { codeLang, cs, esc, lit, strSpec } from "../dsl/index.ts";

export default codeLang({
  name: "coq",
  aliases: ["rocq"],
  group: "functional",
  afterDot: "noSpace",
  words: {
    keywords:
      "Abort About Admitted All Arguments Axiom Axioms Check Class CoFixpoint CoInductive Compute Context Corollary Declare Defined Definition End Eval Example Existential Export Fact Fail Fixpoint From Function Goal Hint Import Inductive Infix Instance Lemma Let Local Ltac Match Module Notation Opaque Parameter Parameters Print Proof Property Qed Record Remark Require Reset Save Scheme Scope Search Section Structure SubClass Theorem Transparent Unset Variable Variables Variant as at by cofix else end exists fix for forall fun if in is let match of return struct then using where with apply assert auto clear destruct discriminate eapply elim exact generalize induction injection intro intros inversion lia omega pattern pose rewrite reflexivity ring simpl split subst symmetry trivial unfold",
    types: "Prop SProp Set Type nat bool list option string unit Z N positive",
    constants: "true false tt",
    cont: cs.identCont.union("'"),
    typeAfter: "Inductive CoInductive Record Structure Class Variant",
    funcAfter:
      "Definition Fixpoint CoFixpoint Lemma Theorem Corollary Example Remark Fact Property Axiom Parameter",
  },
  comments: { block: ["(*", "*)"], nested: true },
  strings: [strSpec('"').multiline().escape(esc.doubled)],
  rules: [
    lit([":=", "=>", "->", "<->", "<-", "/\\", "\\/", "<=", ">=", "<>"], "oper"),
  ],
});
