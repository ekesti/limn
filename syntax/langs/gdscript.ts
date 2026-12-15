import {
  codeLang,
  cs,
  esc,
  lit,
  p,
  rule,
  sigilIdent,
  strSpec,
} from "../dsl/index.ts";

const gdEsc = esc.backslash("hex2", "u4", "u8");
const gdStr = strSpec('"', "'").multiline().withTriple();

export default codeLang({
  name: "gdscript",
  aliases: ["gd"],
  group: "scripting",
  extensions: ["gd"],
  afterDot: "noSpace",
  rules: [
    lit(":=", "oper"),
    sigilIdent("@", { emit: "var" }),
    // $Node/Path and $../Sibling/Node shorthands (stops before `.member` property access).
    rule(
      p
        .seq(
          "$",
          p.repeat(p.choice("..", p.span(cs.identCont.union("/"), { min: 1 })), 1),
        )
        .emit("var"),
    ),
    rule(
      p.seq("%", p.char(cs.identStart), p.span(cs.identCont)).emit("var"),
      { prevNot: cs.identCont.union(")]}\"'") },
    ),
  ],
  words: {
    keywords:
      "if elif else for while match when break continue pass return class class_name extends is in as self super signal func static const enum var breakpoint preload await yield assert and or not trait namespace",
    types:
      "void bool int float String Vector2 Vector2i Rect2 Rect2i Vector3 Vector3i Transform2D Vector4 Vector4i Plane Quaternion AABB Basis Transform3D Projection Color StringName NodePath RID Object Callable Signal Dictionary Array PackedByteArray PackedInt32Array PackedInt64Array PackedFloat32Array PackedFloat64Array PackedStringArray PackedVector2Array PackedVector3Array PackedColorArray Variant Node Node2D Node3D Control Resource RefCounted CharacterBody2D CharacterBody3D RigidBody2D RigidBody3D Area2D Area3D Sprite2D Camera2D Camera3D SceneTree Tween Timer",
    constants: "true false null PI TAU INF NAN",
    typeAfter: "class class_name extends is as",
    typeParams: "[]",
    funcAfter: "func signal",
    paramTypes: "colon",
    varAfter: "var const",
    varTyped: true,
    typeAfterArrow: true,
    camelType: true,
  },
  comments: { line: "#" },
  strings: [
    gdStr.prefix("r").escape(esc.skip),
    strSpec('"', "'").multiline().prefix(["&", "^", "$", "%"]).escape(gdEsc),
    gdStr.escape(gdEsc),
  ],
});
