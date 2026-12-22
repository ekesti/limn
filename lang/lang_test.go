package lang_test

import (
	"strings"
	"testing"

	"ekesti.dev/limn"
	"ekesti.dev/limn/lang"
)

var languageSamples = map[string]string{
	"asm":           ".global _start\n_start:\n  mov rax, 0x10 ; imm\n  ret\n",
	"astro":         "---\nconst name: string = 'limn'\n---\n<Layout client:load>{name}</Layout>\n",
	"bash":          "#!/usr/bin/env bash\n# TODO check\nNAME=\"world\"\nif [ -n \"$NAME\" ]; then\n  echo \"hi ${NAME} $(pwd)\" --flag\nfi\n",
	"c":             "#include <stdio.h>\n/* comment */\nint main(void) { printf(\"hi\\n\"); return 0; }\n",
	"cpp":           "#include <vector>\nconst char* s = R\"raw(hello)raw\";\nstd::vector<int> v{1, 2};\n",
	"cs":            "#region Test\nusing System;\nclass App { static void Main() => Console.WriteLine(\"ok\"); }\n",
	"css":           "/* styles */\n@media (min-width: 600px) { .btn#ok { color: #ff00aa; width: 10px !important; } }\n",
	"dart":          "@override\nWidget build(BuildContext ctx) { /* /* nested */ */ var s = 'a=$x ${1 + 2}'; return Text(s); }\n",
	"diff":          "diff --git a/x.go b/x.go\n--- a/x.go\n+++ b/x.go\n@@ -1,2 +1,2 @@\n-old\n+new\n",
	"docker":        "FROM golang:1.24 AS build\nWORKDIR /src\nRUN echo \"hi\" && go build ./...\n",
	"go":            "package main\n// TODO: check\nfunc add(a, b int) int { s := `raw\\n`; return a + b + len(s) }\n",
	"graphql":       "# query\nquery GetUser($id: ID!) { user(id: $id) { ...Fields name } }\n",
	"html":          "<!DOCTYPE html>\n<html><!-- TODO --><style>.a{color:#fff}</style><script>const x = 1</script></html>\n",
	"http":          "POST /api/items HTTP/1.1\nContent-Type: application/json\n\n{\"ok\": true, \"n\": 1}",
	"ini":           "; config\n[server]\nhost = localhost\nport = 8080\nenabled = true\n",
	"java":          "@Override\npublic class Main { String s = \"\"\"\nhello\n\"\"\"; int n = 42; }\n",
	"js":            "const re = /abc\\d+/gi; const x = a / b / c; const s = `hi ${1 + 2}`;\n",
	"json":          "{\n  // jsonc\n  \"name\": \"limn\\n\",\n  \"count\": 42,\n  \"ok\": true\n}\n",
	"jsx":           "const el = <Button onClick={() => fn(1)} label=\"go\">{items.length}</Button>;\n",
	"kt":            "/* /* nested */ */\n@JvmStatic fun hi(n: Int): String = \"val=${n + 1}\"\n",
	"lua":           "--[[ multi ]]\nlocal s = [=[raw]=]\nfunction add(a, b) return a + b end\n",
	"make":          ".PHONY: test\ntest:\n\t@echo $(VAR) && go test ./...\n",
	"md":            "# Title\n> quote\n**bold** *em* `code` [link](https://example.com)\n```go\npackage main\n```\n",
	"nix":           "{ pkgs ? import <nixpkgs> {} }:\npkgs.mkDerivation { pname = \"limn\"; src = ./.; body = ''${pkgs.hello}''; }\n",
	"php":           "<?php\n$name = \"limn\";\necho \"hello {$name}\\n\";\n",
	"plain":         "just plain text\nwith multiple lines\n",
	"py":            "@dec\ndef greet(name: str) -> str:\n    return f\"hi {name.upper()} {{ok}}\"\n",
	"regex":         "^(?:foo|[a-z0-9_]+)\\d{1,3}$",
	"rb":            "=begin\ndoc\n=end\ndef empty?; \"#{@x}\"; :ok; end\n",
	"rs":            "#[derive(Debug)]\nfn f<'a>(s: &'a str) -> usize { /* /* nest */ */ let r = r#\"raw\"#; println!(\"{}\", r); 0..10; 1 }\n",
	"scss":          "// sass\n$fg: #112233;\n.card { color: $fg; &:hover { padding: 8px; } }\n",
	"sql":           "-- query\nSELECT id, name FROM users WHERE active = TRUE AND age >= 18;\n",
	"svelte":        "<script lang=\"ts\">let n: number = 1</script>\n{#if n > 0}<button on:click={inc}>{n}</button>{/if}\n",
	"swift":         "@MainActor struct User { let s = \"hi \\(1 + 2)\"; func run() {} }\n",
	"toml":          "# manifest\n[package]\nname = \"limn\"\nport = 8080\nenabled = true\n",
	"ts":            "interface User { readonly id: string }\nconst u: User = { id: `u-${1}` };\n",
	"tsx":           "interface P { n: number }\nconst View = ({ n }: P) => <Panel count={n + 1} />;\n",
	"vue":           "<template><div v-if=\"ok\" @click=\"fn\">{{ msg }}</div></template>\n<script setup lang=\"ts\">const msg: string = 'hi'</script>\n<style lang=\"scss\">$c: #fff; .a { color: $c; }</style>\n",
	"xml":           "<?xml version=\"1.0\"?>\n<root attr=\"1\"><![CDATA[raw]]>&amp;</root>\n",
	"yaml":          "---\nname: limn # TODO\nitems:\n  - true\n  - 42\n",
	"zig":           "const std = @import(\"std\");\npub fn main() void { const s = \\\\multiline\n; _ = s; }\n",
	"bat":           "@echo off\nREM build\nset NAME=limn\necho \"%NAME%\" %%i\ngoto :eof\n",
	"cmake":         "# build\ncmake_minimum_required(VERSION 3.20)\nproject(limn)\nset(SRC \"main.c\")\ntarget_link_libraries(app PRIVATE ${SRC})\n",
	"gleam":         "// greet\npub fn hi(name: String) -> Option(String) { let _ = @deprecated\n  Some(name) }\n",
	"glsl":          "#version 450\n// shader\nuniform vec3 uColor;\nvoid main() { gl_FragColor = vec4(uColor, 1.0); }\n",
	"groovy":        "@CompileStatic\ndef hi(String name) { return \"hi ${name}\" }\n",
	"hcl":           "# infra\nresource \"aws_s3_bucket\" \"b\" { bucket = \"limn-${var.env}\" count = 1 }\n",
	"log":           "2026-11-29T15:30:00Z ERROR failed host=127.0.0.1:8080 latency=12ms url=https://example.com \"timeout\"\n",
	"mermaid":       "flowchart LR\n  %% flow\n  A[\"Start\"] -->|go| B[Done]\n",
	"nginx":         "# proxy\nserver { listen 80; server_name example.com; location / { proxy_pass http://127.0.0.1$request_uri; } }\n",
	"powershell":    "<# doc #>\n$name = \"limn\"\nif ($name -eq 'limn') { Get-ChildItem -Path \"./$name\" }\n",
	"prisma":        "// schema\nmodel User { id Int @id name String }\n",
	"proto":         "// msg\nsyntax = \"proto3\";\nmessage User { string name = 1; bool ok = 2; }\n",
	"r":             "# stats\nf <- function(x) { if (TRUE) return(c(1, 2)) }\n",
	"scala":         "/* /* nested */ */\n@main def run(): Unit = println(s\"n=${1 + 2}\")\n",
	"solidity":      "// token\ncontract Vault { uint256 public total = 1 ether; function ok() public pure returns (bool) { return true; } }\n",
	"tex":           "% intro\n\\section{Title}\n\\textbf{hi} $x^2 + \\alpha = 1$\n",
	"typst":         "= Heading\n#let x = 10pt\n#set text(size: 12pt)\n$alpha + 1$\n",
	"wgsl":          "@fragment fn fs_main() -> @location(0) vec4f { return vec4f(1.0); }\n",
	"ada":           "-- hello\nprocedure Main is\n  N : Integer := 42;\nbegin\n  Put_Line(\"hi\");\nend Main;\n",
	"antlr":         "grammar Expr;\n// rule\nexpr : INT ('+' INT)* ;\nINT : [0-9]+ ;\n",
	"awk":           "BEGIN { total = 0 }\n/ok/ { total += $2 }\nEND { print total }\n",
	"clojure":       "; sum\n(defn add [a b]\n  (let [k :ok]\n    (+ a b 1)))\n",
	"elixir":        "# mod\ndefmodule App do\n  @doc \"hi\"\n  def run(x), do: {:ok, \"#{x}\"}\nend\n",
	"elm":           "-- greet\nmodule Main exposing (greet)\ngreet : String -> String\ngreet name = \"hi \" ++ name\n",
	"erlang":        "% mod\n-module(app).\n-export([run/1]).\nrun(X) -> {ok, X + 1}.\n",
	"fortran":       "! sum\nprogram main\n  integer :: n = 42\n  print *, 'hi', n\nend program main\n",
	"fsharp":        "// greet\nlet add (x: int) y = x + y\ntype Result = Ok of int | Error of string\n",
	"haskell":       "-- fib\nmodule Main where\nfib :: Int -> Int\nfib 0 = 1\nfib n = n * fib (n - 1)\n",
	"julia":         "# stats\nfunction norm(x::Vector{Float64})\n    return sqrt(sum(x .^ 2))\nend\n",
	"lean":          "-- proof\ntheorem add_zero (n : Nat) : n + 0 = n := by\n  simp\n",
	"lineform":      "// diagram\n@title \"Flow\"\n@variant technical\nrow gap=2 {\n  api: box \"API\" color=cyan accent\n  db: store \"DB\"\n}\napi#e -> db#w \"query\"\n",
	"lisp":          "; fact\n(defun fact (n)\n  (if (<= n 1) 1 (* n (fact (- n 1)))))\n",
	"matlab":        "% vec\nfunction y = scale(x)\n  y = x' * 2.5;\nend\n",
	"ocaml":         "(* sum *)\nlet rec sum = function\n  | [] -> 0\n  | x :: xs -> x + sum xs\n",
	"pascal":        "{ demo }\nprogram Hello;\nvar n: Integer;\nbegin\n  n := 42;\n  WriteLn('hi');\nend.\n",
	"perl":          "#!/usr/bin/env perl\nuse strict;\nmy $name = \"limn\";\nprint \"hi $name\\n\" if $name =~ /^l/i;\n",
	"prolog":        "% family\nparent(tom, bob).\nancestor(X, Y) :- parent(X, Y).\n",
	"rst":           "Title\n=====\n\n.. code-block:: py\n\n   x = 1\n\nSee :func:`run` and **bold**.\n",
	"scheme":        "; square\n(define (square x)\n  (* x x))\n(display (square 7))\n",
	"sparql":        "# query\nPREFIX foaf: <http://xmlns.com/foaf/0.1/>\nSELECT ?name WHERE { ?s foaf:name ?name } LIMIT 10\n",
	"tcl":           "# greet\nproc greet {name} {\n    puts \"hi $name\"\n}\ngreet limn\n",
	"thrift":        "// schema\nstruct User {\n  1: required i64 id,\n  2: optional string name,\n}\n",
	"vb":            "' demo\nPublic Function Add(a As Integer, b As Integer) As Integer\n  Return a + b\nEnd Function\n",
	"verilog":       "// counter\nmodule cnt(input logic clk, output logic [7:0] q);\n  always_ff @(posedge clk) q <= q + 8'd1;\nendmodule\n",
	"vhdl":          "-- reg\nentity reg is\n  port (clk : in std_logic; q : out std_logic);\nend entity reg;\n",
	"arkts":         "@Entry\n@Component\nstruct App { @State n: number = 1; build() {} }\n",
	"dts":           "/dts-v1/;\n/ { compatible = \"acme,dev\"; reg = <0x10 0x20>; };\n",
	"fish":          "# fish\nfunction hi\n  set -l x 'a\\'b'\n  echo (string upper $x)\nend\n",
	"gdscript":      "@export var speed: float = 10.0\nfunc _ready() -> void:\n\tvar n := $Sprite2D\n",
	"jai":           "#import \"Basic\";\nmain :: () { x := 42; print(\"%\\n\", x); }\n",
	"liquid":        "{% assign x = user.name | upcase %}<p>{{ x }}</p>\n",
	"nu":            "def hi [n: int = 1] { ls --all | where size > 4kb }\n",
	"nunjucks":      "{# hi #}{% if ok %}<p>{{ name | escape }}</p>{% endif %}\n",
	"objc":          "#import <Foundation/Foundation.h>\n@interface Foo : NSObject\n@end\n",
	"objcpp":        "#import <Foundation/Foundation.h>\n#include <vector>\nauto s = @\"hi\";\n",
	"sass":          "$c: #fff\n=box\n  color: $c\n.a\n  +box\n",
	"svg":           "<svg><style>.a { fill: red; }</style><script>const x = 1;</script></svg>\n",
	"dotenv":        "BIN=$HOME/bin:${PATH}\nGREETING=\"hi $USER\"\nLITERAL='hi $USER'\n",
	"gitignore":     "# build\n/target/\n*.log\n!keep.log\ndocs/**/*.md\n\\#literal\nfile[0-9].txt\n",
	"wxml":          "<view wx:if=\"{{ok}}\"><text>{{msg}}</text></view>\n",
	"apache":        "# proxy\n<VirtualHost *:443>\n  ServerName example.com\n  RewriteRule ^/old /new [L,R=301]\n</VirtualHost>\n",
	"asciidoc":      "= Guide\n:version: 1.0\n[source,rust]\n----\nfn main() {}\n----\nNOTE: Read *carefully*.\n",
	"caddy":         "# site\nexample.com {\n  @api path /api/*\n  reverse_proxy @api localhost:8080\n}\n",
	"codeowners":    "# owners\n[Core]\n/src/**/*.go @org/core alice@example.com\n",
	"cue":           "package cfg\n#Server: { host: string | *\"localhost\", port: int & >=1 }\n",
	"gitattributes": "# attrs\n*.go text eol=lf diff=go\n*.png binary\n",
	"handlebars":    "{{!-- greeting --}}\n{{#if user}}<p>{{user.name}}</p>{{else}}<p>Guest</p>{{/if}}\n",
	"hlsl":          "#include \"common.hlsli\"\n[numthreads(8, 8, 1)]\nvoid CSMain(uint3 id : SV_DispatchThreadID) { float4 c = float4(1.0f); }\n",
	"jinja":         "{# greet #}\n{% if user %}<p>{{ user.name | upper }}</p>{% endif %}\n",
	"jq":            "# filter\ndef active: select(.enabled == true);\n.items | map(active | .name)\n",
	"just":          "# build\nset shell := [\"bash\", \"-eu\"]\n[private]\nbuild target=\"release\":\n    echo \"building {{target}}\"\n",
	"kdl":           "// config\nserver host=\"localhost\" port=8080 {\n  tls #true\n}\n",
	"llvm":          "; ir\ndefine i32 @add(i32 %a, i32 %b) {\nentry:\n  %sum = add nsw i32 %a, %b\n  ret i32 %sum\n}\n",
	"mdx":           "---\ntitle: Demo\n---\nimport { Callout } from './ui'\n# Hello\n<Callout type=\"info\">Value: {1 + 2}</Callout>\n",
	"nim":           "#[ doc ]#\nproc add*(a, b: int): int = a + b\nlet x = 0'u32\n",
	"odin":          "package main\nadd :: proc(a, b: int) -> int { return a + b }\n",
	"vim":           "\" config\nset number expandtab\nlet g:ok = v:true\nnnoremap <Leader>w :w<CR>\n",
	"wat":           "(; add ;)\n(module (func $add (param $a i32) (param $b i32) (result i32) (i32.add (local.get $a) (local.get $b))))\n",
	"cangjie":       "/* nested /* c */ */\n@OverflowWrapping\npublic func add(a: Int64, b: Int64): Int64 { return a + b }\nmain(): Int64 { let n = 0b1010; println(\"sum = ${add(1, 2)}\"); return 0 }\n",
	"moonbit":       "///|\npub fn main {\n  let mut n = 0b1010\n  println(\"hi \\{n}\")\n}\n",
	"vala":          "[GtkTemplate (ui = \"/org/example/window.ui\")]\npublic class AppWindow : Gtk.ApplicationWindow {\n    public async void greet (string name) {\n        var text = @\"Hello, $name ($(name.length))\";\n    }\n}\n",
	"meson":         "project('demo', 'vala', version : '0.1.0')\nforeach name : ['app', 'cli']\n  message(f'building @name@')\nendforeach\n",
	"asl":           "DefinitionBlock (\"\", \"SSDT\", 2, \"DEMO\", \"TEST\", 0x1) {\n  External (\\_SB.PCI0, DeviceObj)\n  Scope (\\_SB) { Method (INIT, 0, Serialized) { Return (Zero) } }\n}\n",
	"angular":       "@let label = user()?.name ?? 'Guest';\n@if (user(); as u) {\n  <p [title]=\"u.name\" (click)=\"select(u)\">{{ u.name }}</p>\n} @else {\n  <p>none</p>\n}\n",
	"abap":          "REPORT z_demo.\nDATA lv_name TYPE string VALUE 'limn'.\nWRITE |Hello { lv_name }|.\n",
	"ahk":           "; hotkey\n#Requires AutoHotkey v2.0\n^!s:: {\n    MsgBox(\"hi `n\" . A_ScriptDir)\n}\n",
	"apex":          "@AuraEnabled\npublic with sharing class Demo {\n    public static List<Account> list() { return [SELECT Id, Name FROM Account LIMIT 5]; }\n}\n",
	"applescript":   "-- greet\ntell application \"Finder\"\n    set msg to \"hello\"\n    return msg\nend tell\n",
	"beancount":     "; ledger\n2026-01-15 open Assets:Bank:Checking USD\n2026-01-16 * \"Coffee\" #food\n  Expenses:Food  4.50 USD\n  Assets:Bank:Checking\n",
	"bibtex":        "% ref\n@article{knuth1984,\n  author = {Donald E. Knuth},\n  title = \"Literate Programming\",\n  year = 1984\n}\n",
	"bicep":         "// infra\n@description('Env')\nparam env string = 'prod'\nresource stg 'Microsoft.Storage/storageAccounts@2023-01-01' = {\n  name: 'stg${env}'\n}\n",
	"blade":         "{{-- card --}}\n@if($user)\n  <p class=\"name\">{{ $user->name }}</p>\n@endif\n",
	"c3":            "module demo;\nfn int add(int a, int b) { $if $defined(DEBUG): return a + b; $endif return a + b; }\n",
	"cairo":         "#[starknet::contract]\nmod Vault {\n    fn add(a: felt252, b: felt252) -> felt252 { a + b }\n}\n",
	"cobol":         "       IDENTIFICATION DIVISION.\n       PROGRAM-ID. HELLO.\n       PROCEDURE DIVISION.\n           DISPLAY \"HELLO\".\n           STOP RUN.\n",
	"codeql":        "import python\nfrom Function f\nwhere f.getName() = \"main\"\nselect f, \"entry\"\n",
	"coffee":        "# greet\nclass User\n  constructor: (@name) ->\n  hi: => \"Hello #{@name}\"\n",
	"coq":           "(* proof *)\nTheorem add_0_r : forall n : nat, n + 0 = n.\nProof. intros n. induction n; simpl; auto. Qed.\n",
	"crystal":       "# greet\nstruct User\n  def greet(name : String) : String\n    \"hi #{name}\"\n  end\nend\n",
	"csv":           "id,name,active,score\n1,\"Alice, A.\",true,98.5\n",
	"cypher":        "// graph\nMATCH (u:User {name: $name})-[:FOLLOWS]->(f:User)\nRETURN f.name LIMIT 10\n",
	"d":             "/+ doc +/\n@safe pure int add(int a, int b) { return a + b; }\n",
	"erb":           "<%# greet %><% if user %><p><%= user.name %></p><% end %>\n",
	"gdshader":      "shader_type canvas_item;\nuniform vec4 tint : source_color = vec4(1.0);\nvoid fragment() { COLOR *= tint; }\n",
	"gherkin":       "@smoke\nFeature: Login\n  Scenario: Valid user\n    Given a user \"alice\"\n    When she logs in\n    Then she sees \"Welcome\"\n",
	"git-commit":    "feat(core): add parser\n\nSigned-off-by: Alice <alice@example.com>\n# Changes to be committed:\n#\tmodified:   main.go\n",
	"git-rebase":    "# rebase\npick a1b2c3d feat: init\nfixup -C deadbeef fix typo\n",
	"gn":            "# build\nexecutable(\"app\") {\n  sources = [ \"main.cc\" ]\n  defines = [ \"VERSION=\\\"${ver}\\\"\" ]\n}\n",
	"hack":          "<?hh\n<<__EntryPoint>>\nfunction main(): void { $x = vec[1, 2]; echo \"n={$x[0]}\"; }\n",
	"haml":          "!!! 5\n%section.card#main\n  %h1= user.name\n  %p Hello #{user.role}\n",
	"haxe":          "package app;\nclass Main {\n  static function main() { var s = 'hi $name'; trace(s); }\n}\n",
	"hurl":          "# check\nGET https://example.com/api/{{id}}\nAuthorization: Bearer tok\nHTTP 200\n[Asserts]\njsonpath \"$.ok\" == true\n",
	"jsonnet":       "// cfg\nlocal env = 'prod';\n{ name: 'app-' + env, replicas: 3, enabled: true }\n",
	"kusto":         "// query\nStormEvents\n| where StartTime > ago(7d) and State == \"TEXAS\"\n| summarize count() by EventType\n",
	"luau":          "-- typed\ntype User = { name: string }\nlocal function greet(u: User): string return `hi {u.name}` end\n",
	"mojo":          "# fast\nstruct Vec2:\n    var x: Float64\nfn add(a: Int, b: Int) -> Int:\n    return a + b\n",
	"move":          "module 0x1::coin {\n    public struct Coin has store { value: u64 }\n    public fun value(c: &Coin): u64 { c.value }\n}\n",
	"openscad":      "// box\n$fn = 64;\nmodule box(w = 10) { translate([0, 0, 1]) cube([w, w, 2]); }\nbox(20);\n",
	"org":           "#+TITLE: Notes\n* TODO Write docs :work:\n#+BEGIN_SRC go\npackage main\n#+END_SRC\n",
	"pkl":           "// cfg\nmodule app.Config\nport: Int = 8080\nurl = \"http://localhost:\\(port)\"\n",
	"po":            "#: src/app.c:12\nmsgid \"Hello, %s!\"\nmsgstr \"你好，%s！\"\n",
	"pug":           "doctype html\nsection.card#main\n  if user\n    h1(title=user.name) Hello #{user.name}\n",
	"puppet":        "# pkg\nclass app (String $ver = '1.0') {\n  package { 'nginx': ensure => \"${ver}\" }\n}\n",
	"purescript":    "-- greet\nmodule Main where\ngreet :: String -> String\ngreet name = \"hi \" <> name\n",
	"qml":           "import QtQuick 2.15\nRectangle {\n    id: root\n    property int count: 1\n    width: 200\n}\n",
	"raku":          "# greet\nclass User { has Str $.name; method hi() { \"hi $!name\" } }\n",
	"razor":         "@page \"/users\"\n@* list *@\n@if (users.Any()) { <p @onclick=\"Select\">@users.Count</p> }\n@code { private int n = 1; }\n",
	"ron":           "// cfg\n#![enable(implicit_some)]\nConfig(host: \"localhost\", port: 8080, tls: Some(true))\n",
	"shaderlab":     "Shader \"Custom/Lit\" {\n  Properties { _Color (\"Tint\", Color) = (1,1,1,1) }\n  SubShader { Pass { HLSLPROGRAM\nfloat4 frag() : SV_Target { return 1.0; }\nENDHLSL } }\n}\n",
	"smithy":        "$version: \"2.0\"\nnamespace example.weather\n@readonly\noperation GetWeather { input := { city: String } }\n",
	"ssh-config":    "# bastion\nHost prod-*\n  HostName 10.0.0.1\n  User deploy\n  Port 2222\n  ForwardAgent yes\n",
	"stylus":        "// style\n$fg = #fff\n.card\n  color $fg\n  padding 8px\n",
	"surrealql":     "-- query\nSELECT name, age FROM user WHERE active = true AND created > $since LIMIT 10;\n",
	"templ":         "package views\ntempl Hello(name string) {\n\t<div class=\"hi\">Hello, { name }</div>\n}\n",
	"tsv":           "id\tname\tactive\tscore\n1\tAlice\ttrue\t98.5\n",
	"turtle":        "@prefix ex: <http://example.org/> .\nex:alice a ex:Person ; ex:name \"Alice\"@en .\n",
	"twig":          "{# greet #}{% if user %}<p>{{ user.name | upper }}</p>{% endif %}\n",
	"typespec":      "import \"@typespec/http\";\n@route(\"/users\")\nmodel User { id: string; active: boolean; }\n",
	"v":             "module main\n@[inline]\npub fn greet(name string) string { return 'hi ${name}' }\n",
	"vyper":         "# @version ^0.4.0\nowner: public(address)\n@deploy\ndef __init__():\n    self.owner = msg.sender\n",
	"wikitext":      "<!-- intro -->\n== Overview ==\nSee [[Main Page|Home]] and {{Cite|year=2026}}.\n",
	"wit":           "package acme:demo@1.0.0;\ninterface greet {\n  hello: func(name: string) -> string;\n}\n",
	"wolfram":       "(* square *)\nf[x_] := Module[{y = x^2}, If[y > 0, y, 0]]\n",
}

func assertValidPartition(t *testing.T, langName, src string, toks []limn.Token) {
	t.Helper()
	if len(src) == 0 {
		if len(toks) != 0 {
			t.Fatalf("%s: expected 0 tokens for empty input, got %d", langName, len(toks))
		}
		return
	}
	var prevEnd uint32
	for i, tok := range toks {
		if tok.Start >= tok.End {
			t.Fatalf("%s: invalid empty/reversed token[%d]=%+v", langName, i, tok)
		}
		if tok.Start != prevEnd {
			t.Fatalf("%s: gap/overlap at token[%d]: prevEnd=%d start=%d", langName, i, prevEnd, tok.Start)
		}
		if int(tok.End) > len(src) {
			t.Fatalf("%s: token[%d].End=%d > len(src)=%d", langName, i, tok.End, len(src))
		}
		if i > 0 && toks[i-1].Kind == tok.Kind {
			t.Fatalf("%s: uncoalesced adjacent same-kind tokens at %d: %+v, %+v", langName, i, toks[i-1], tok)
		}
		prevEnd = tok.End
	}
	if int(prevEnd) != len(src) {
		t.Fatalf("%s: incomplete coverage: lastEnd=%d, len(src)=%d", langName, prevEnd, len(src))
	}
}

func TestAllLanguagesCoverageAndInvariants(t *testing.T) {
	reg := lang.All()
	names := reg.Names()
	if len(names) == 0 {
		t.Fatal("Names() returned empty list")
	}
	if len(names) != len(languageSamples) {
		t.Fatalf("len(Names()) = %d, len(languageSamples) = %d", len(names), len(languageSamples))
	}

	adversarial := []string{
		"",
		"x",
		"\"unclosed string",
		"'unclosed",
		"`unclosed ${nested",
		"/* unclosed /* nested",
		"'''unclosed",
		`r#"unclosed`,
		"// 中文注释\nconst x = \"你好世界\" + 1\n",
		"\xff\xfe\xfd\x80\x81",
		strings.Repeat("${", 40) + "1" + strings.Repeat("}", 40),
	}

	for _, name := range names {
		sample, ok := languageSamples[name]
		if !ok {
			t.Fatalf("missing test sample for language %q", name)
		}
		toks := reg.Tokenize(sample, name)
		assertValidPartition(t, name, sample, toks)

		if name != "plain" {
			hasSemantic := false
			for _, tok := range toks {
				if tok.Kind != limn.Plain {
					hasSemantic = true
					break
				}
			}
			if !hasSemantic {
				t.Errorf("%s: expected at least one non-Plain token", name)
			}
		}

		for _, adv := range adversarial {
			advToks := reg.Tokenize(adv, name)
			assertValidPartition(t, name, adv, advToks)
		}
	}

	// Verify common aliases resolve.
	for alias, canon := range map[string]string{
		"golang": "go", "javascript": "js", "typescript": "ts", "python": "py",
		"rust": "rs", "yml": "yaml", "markdown": "md", "sh": "bash",
		"dockerfile": "docker", "makefile": "make", "patch": "diff", "txt": "plain",
		"protobuf": "proto", "terraform": "hcl", "latex": "tex", "typ": "typst",
		"ps1": "powershell", "cmd": "bat", "nasm": "asm", "logs": "log",
	} {
		g := reg.Lookup(alias)
		if g == nil || g.Name() != canon {
			t.Errorf("Lookup(%q) = %v, want %q", alias, g, canon)
		}
	}
}

func TestCodeEdgeCases(t *testing.T) {
	reg := lang.All()

	// 1. JS regex vs division.
	jsSrc := `const x = a / b / c; return /re\d+/gi;`
	jsKinds := map[string]limn.TokenKind{}
	divSlashes := 0
	regexDelims := 0
	for _, tok := range reg.Tokenize(jsSrc, "js") {
		txt := tok.Text(jsSrc)
		if txt == "/" {
			switch tok.Kind {
			case limn.Operator:
				divSlashes++
			case limn.Punctuation:
				regexDelims++
			}
			continue
		}
		if tok.Kind != limn.Plain {
			jsKinds[txt] = tok.Kind
		}
	}
	if divSlashes != 2 || regexDelims != 2 {
		t.Errorf("JS '/' counts: div=%d, regex=%d; want 2, 2", divSlashes, regexDelims)
	}
	if jsKinds["re"] != limn.String || jsKinds[`\d`] != limn.Escape || jsKinds["+"] != limn.Operator || jsKinds["gi"] != limn.Keyword {
		t.Errorf("JS regex tokens unexpected: %+v", jsKinds)
	}

	// 2. Rust lifetime vs char vs raw string vs range.
	rsSrc := `fn f<'a>(s: &'a str) { for i in 0..10 { let c = 'x'; let r = r#"hi"#; } }`
	rsKinds := map[string]limn.TokenKind{}
	for _, tok := range reg.Tokenize(rsSrc, "rs") {
		if tok.Kind != limn.Plain {
			rsKinds[tok.Text(rsSrc)] = tok.Kind
		}
	}
	if rsKinds["'a"] != limn.Type {
		t.Errorf("Rust lifetime 'a = %v, want Type", rsKinds["'a"])
	}
	if rsKinds["'x'"] != limn.String {
		t.Errorf("Rust char 'x' = %v, want String", rsKinds["'x'"])
	}
	if rsKinds[`r#"hi"#`] != limn.String {
		t.Errorf("Rust raw string = %v, want String", rsKinds[`r#"hi"#`])
	}
	if rsKinds["0"] != limn.Number || rsKinds["10"] != limn.Number || rsKinds[".."] != limn.Punctuation {
		t.Errorf("Rust range 0..10 unexpected: 0=%v ..=%v 10=%v", rsKinds["0"], rsKinds[".."], rsKinds["10"])
	}

	// 3. Dot member access avoids keyword mis-highlighting and emits Property.
	dotSrc := `obj.type = req.delete()`
	dotKinds := map[string]limn.TokenKind{}
	for _, tok := range reg.Tokenize(dotSrc, "js") {
		if tok.Kind != limn.Plain {
			dotKinds[tok.Text(dotSrc)] = tok.Kind
		}
	}
	if dotKinds["type"] != limn.Property {
		t.Errorf("obj.type -> %v, want Property", dotKinds["type"])
	}
	if dotKinds["delete"] != limn.Func {
		t.Errorf("req.delete() -> %v, want Func", dotKinds["delete"])
	}

	// 4. UTF-8 byte offsets with multibyte characters.
	utf8Src := "// 你好\nconst x = 1"
	utf8Toks := reg.Tokenize(utf8Src, "js")
	for _, tok := range utf8Toks {
		if tok.Text(utf8Src) == "const" {
			if tok.Start != 10 || tok.End != 15 {
				t.Errorf("const span = [%d,%d), want [10,15)", tok.Start, tok.End)
			}
		}
	}

	// 5. Comments stay intact without splitting TODO/BUG markers.
	todoSrc := "// TODO: fix BUG here\n"
	todoToks := reg.Tokenize(todoSrc, "go")
	if len(todoToks) != 2 || todoToks[0].Kind != limn.Comment || todoToks[0].Text(todoSrc) != "// TODO: fix BUG here" {
		t.Errorf("go comment tokens = %+v, want single Comment span", todoToks)
	}

	// 6. JS/TS arrow functions, optional chaining calls, Option B Plain keys/props, and syntactic types.
	kindAtOffset := func(langName, src string, start, end int) limn.TokenKind {
		t.Helper()
		for _, tok := range reg.Tokenize(src, langName) {
			if int(tok.Start) <= start && int(tok.End) >= end {
				return tok.Kind
			}
		}
		t.Fatalf("%s %q: no token covering [%d,%d) %q", langName, src, start, end, src[start:end])
		return limn.Plain
	}
	assertSpan := func(langName, src, needle string, want limn.TokenKind) {
		t.Helper()
		idx := strings.Index(src, needle)
		if idx < 0 {
			t.Fatalf("%s %q: needle %q not found", langName, src, needle)
		}
		if got := kindAtOffset(langName, src, idx, idx+len(needle)); got != want {
			t.Errorf("%s %q -> %q got %v, want %v", langName, src, needle, got, want)
		}
	}

	arrowSrc := `const format = (x) => obj.return + obj.default;`
	assertSpan("js", arrowSrc, "format", limn.Func)
	assertSpan("js", arrowSrc, "=>", limn.Keyword)
	assertSpan("js", arrowSrc, "return", limn.Property)
	assertSpan("js", arrowSrc, "default", limn.Property)

	objSrc := `const cfg = { a: 1, default: 2, method() {}, default() {} };`
	aOff := strings.Index(objSrc, "a: 1")
	if got := kindAtOffset("js", objSrc, aOff, aOff+1); got != limn.Property {
		t.Errorf("JS object key 'a' = %v, want Property", got)
	}
	firstDef := strings.Index(objSrc, "default: 2")
	secondDef := strings.Index(objSrc, "default() {}")
	if got := kindAtOffset("js", objSrc, firstDef, firstDef+len("default")); got != limn.Property {
		t.Errorf("JS object key 'default' = %v, want Property", got)
	}
	assertSpan("js", objSrc, "method", limn.Func)
	if got := kindAtOffset("js", objSrc, secondDef, secondDef+len("default")); got != limn.Func {
		t.Errorf("JS object method 'default()' = %v, want Func", got)
	}

	fnForms := `const f1 = async (a, b) => a; const f2 = x => x; const f3 = function() {}; const n = (a + b) * 2; fn?.();`
	assertSpan("js", fnForms, "f1", limn.Func)
	assertSpan("js", fnForms, "f2", limn.Func)
	assertSpan("js", fnForms, "f3", limn.Func)
	nOff := strings.Index(fnForms, "const n ") + len("const ")
	if got := kindAtOffset("js", fnForms, nOff, nOff+1); got != limn.Variable {
		t.Errorf("JS variable 'n' = %v, want Variable", got)
	}
	assertSpan("js", fnForms, "fn", limn.Func)

	tsSrc := `const id = <T>(x: T): T => x; interface C { default?: boolean; }`
	assertSpan("ts", tsSrc, "id", limn.Func)
	assertSpan("ts", tsSrc, "C", limn.Type)
	assertSpan("ts", tsSrc, "default", limn.Property)
	assertSpan("ts", tsSrc, "boolean", limn.Type)

	wrapSrc := `const wrap = async <T>(x: T): Promise<T> => x;`
	assertSpan("ts", wrapSrc, "wrap", limn.Func)
	assertSpan("ts", wrapSrc, "async", limn.Keyword)
	assertSpan("ts", wrapSrc, "=>", limn.Keyword)

	tsxSrc := `interface Props { count: number; ok: boolean } const Counter = ({ count, ok }: Props) => (<Button disabled={count < 0} label="inc">{ok ? count + 1 : 0}</Button>);`
	assertSpan("tsx", tsxSrc, "Props", limn.Type)
	assertSpan("tsx", tsxSrc, "Counter", limn.Func)
	assertSpan("tsx", tsxSrc, "Button", limn.Type)
	closeBtn := strings.LastIndex(tsxSrc, "Button")
	if got := kindAtOffset("tsx", tsxSrc, closeBtn, closeBtn+len("Button")); got != limn.Type {
		t.Errorf("tsx closing </Button> = %v, want Type", got)
	}
	assertSpan("tsx", tsxSrc, "disabled", limn.Property)
	assertSpan("tsx", tsxSrc, "label", limn.Property)
	ltPos := strings.Index(tsxSrc, "< 0")
	if got := kindAtOffset("tsx", tsxSrc, ltPos, ltPos+1); got != limn.Operator {
		t.Errorf("tsx 'count < 0' '<' = %v, want Operator", got)
	}

	assertSpan("js", `switch (x) { case 1: break; default: break; }`, "default", limn.Keyword)

	ternarySrc := `function f(a: number, b: string) { return cond ? a : b; }`
	tA := strings.Index(ternarySrc, " ? a :") + 3
	if got := kindAtOffset("ts", ternarySrc, tA, tA+1); got != limn.Variable {
		t.Errorf("ts ternary 'a' = %v, want Variable", got)
	}
	tB := strings.Index(ternarySrc, " : b;") + 3
	if got := kindAtOffset("ts", ternarySrc, tB, tB+1); got != limn.Variable {
		t.Errorf("ts ternary 'b' = %v, want Variable", got)
	}

	tsTernary := `const r = ok ? foo : bar;`
	assertSpan("ts", tsTernary, "foo", limn.Variable)
	assertSpan("ts", tsTernary, "bar", limn.Variable)

	// No ClassifyUpper guessing on capitalized identifiers or ALL_CAPS (they stay Variable, not Type/Constant).
	noUpper := `const MAX_LEN = 1; const X = 2; const Foo = bar;`
	for _, langName := range []string{"js", "ts"} {
		assertSpan(langName, noUpper, "MAX_LEN", limn.Variable)
		assertSpan(langName, noUpper, "X", limn.Variable)
		assertSpan(langName, noUpper, "Foo", limn.Variable)
	}
	assertSpan("go", "const MAX_LEN = 1; var Foo = bar", "MAX_LEN", limn.Variable)
	assertSpan("go", "type myStruct struct { x int }", "myStruct", limn.Type)

	rsGen := `struct Node; fn sum(xs: &'a [u8]) -> Option<u8> { let _ = vec![1]; }`
	assertSpan("rs", rsGen, "Node", limn.Type)
	assertSpan("rs", rsGen, "sum", limn.Func)
	assertSpan("rs", rsGen, "'a", limn.Type)
	assertSpan("rs", rsGen, "Option", limn.Type)
	assertSpan("rs", rsGen, "vec!", limn.Func)

	pySrc := "class my_cls:\n    def f(self, x: int) -> MyRes:\n        return f\"hi { {1: x} }\"\n"
	assertSpan("py", pySrc, "my_cls", limn.Type)
	assertSpan("py", pySrc, "MyRes", limn.Type)
	firstOpen := strings.Index(pySrc, "{ {")
	if got := kindAtOffset("py", pySrc, firstOpen, firstOpen+1); got != limn.Keyword {
		t.Errorf("py f-string outer '{' = %v, want Keyword", got)
	}
	if got := kindAtOffset("py", pySrc, firstOpen+2, firstOpen+3); got != limn.Punctuation {
		t.Errorf("py f-string inner '{' = %v, want Punctuation", got)
	}
	lastClose := strings.LastIndex(pySrc, "}")
	if got := kindAtOffset("py", pySrc, lastClose, lastClose+1); got != limn.Keyword {
		t.Errorf("py f-string outer '}' = %v, want Keyword", got)
	}
	if got := kindAtOffset("py", pySrc, lastClose-2, lastClose-1); got != limn.Punctuation {
		t.Errorf("py f-string inner '}' = %v, want Punctuation", got)
	}

	// Interpolation delimiters emit Keyword while inner object braces emit Punctuation.
	nestedTpl := "const s = `a ${`b ${1 + 2}`} c ${ { k: 1 } }`;"
	assertSpan("js", nestedTpl, "1", limn.Number)
	assertSpan("js", nestedTpl, "2", limn.Number)
	assertSpan("js", nestedTpl, "${", limn.Keyword)
	tplObjIdx := strings.Index(nestedTpl, "${ { k: 1 } }")
	if got := kindAtOffset("js", nestedTpl, tplObjIdx, tplObjIdx+2); got != limn.Keyword {
		t.Errorf("js template '${' = %v, want Keyword", got)
	}
	if got := kindAtOffset("js", nestedTpl, tplObjIdx+3, tplObjIdx+4); got != limn.Punctuation {
		t.Errorf("js nested '{' = %v, want Punctuation", got)
	}
	if got := kindAtOffset("js", nestedTpl, tplObjIdx+10, tplObjIdx+11); got != limn.Punctuation {
		t.Errorf("js nested '}' = %v, want Punctuation", got)
	}
	if got := kindAtOffset("js", nestedTpl, tplObjIdx+12, tplObjIdx+13); got != limn.Keyword {
		t.Errorf("js template '}' = %v, want Keyword", got)
	}

	guardSrc := `const s = (a = "=>"); const u = (a /* => */);`
	sOff := strings.Index(guardSrc, "const s ") + len("const ")
	uOff := strings.Index(guardSrc, "const u ") + len("const ")
	if got := kindAtOffset("js", guardSrc, sOff, sOff+1); got != limn.Variable {
		t.Errorf("guard s = %v, want Variable", got)
	}
	if got := kindAtOffset("js", guardSrc, uOff, uOff+1); got != limn.Variable {
		t.Errorf("guard u = %v, want Variable", got)
	}

	// Object literal inside switch case keeps object keys as Property while switch default stays Keyword.
	swSrc := `switch (x) { case 1: return { a: 1, default: 2 }; default: break; }`
	swObjDef := strings.Index(swSrc, "default: 2")
	swCaseDef := strings.Index(swSrc, "default: break")
	if got := kindAtOffset("js", swSrc, swObjDef, swObjDef+len("default")); got != limn.Property {
		t.Errorf("switch object default = %v, want Property", got)
	}
	if got := kindAtOffset("js", swSrc, swCaseDef, swCaseDef+len("default")); got != limn.Keyword {
		t.Errorf("switch clause default = %v, want Keyword", got)
	}

	// Dockerfile FROM line only treats whitespace-preceded # as a comment.
	assertSpan("docker", "FROM alpine:3.20#notcomment\n", "#notcomment", limn.Plain)
	assertSpan("docker", "FROM alpine:3.20 # comment\n", "# comment", limn.Comment)
}

func FuzzAllLanguages(f *testing.F) {
	reg := lang.All()
	names := reg.Names()
	for _, s := range languageSamples {
		f.Add(uint8(0), s)
	}
	f.Add(uint8(5), "const x = `a ${b + 1}`; /* /* nested */")
	f.Fuzz(func(t *testing.T, langIdx uint8, src string) {
		name := names[int(langIdx)%len(names)]
		toks := reg.Tokenize(src, name)
		assertValidPartition(t, name, src, toks)
	})
}

func benchLanguage(b *testing.B, name, sample string) {
	reg := lang.All()
	g := reg.Lookup(name)
	src := strings.Repeat(sample, 40)
	buf := make([]limn.Token, 0, len(src)/4)

	b.Run("TokenizeAppend_"+name, func(b *testing.B) {
		b.SetBytes(int64(len(src)))
		b.ReportAllocs()
		for b.Loop() {
			buf = limn.TokenizeAppend(buf[:0], src, g, reg)
		}
	})

	b.Run("EachToken_"+name, func(b *testing.B) {
		b.SetBytes(int64(len(src)))
		b.ReportAllocs()
		var n int
		fn := func(tok limn.Token) { n += tok.Len() }
		for b.Loop() {
			n = 0
			limn.EachToken(src, g, reg, fn)
		}
		_ = n
	})
}

func BenchmarkLanguages(b *testing.B) {
	for _, name := range []string{"go", "ts", "py", "rs", "sql", "json", "html", "md"} {
		benchLanguage(b, name, languageSamples[name])
	}
}
