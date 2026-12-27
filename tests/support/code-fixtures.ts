// Source files with what code navigation reads from each (tests/codeSymbols.test.ts).
export const CASES: Record<string, string> = {
  'a.tsx': `import d, {e as ee} from './x';
// function commented() {}
const text = "class Quoted {}";
export default function top(a, {b}: P, ...c) { const inner = 1; for (const y of z) { call(y); } try {} catch (e) {} const g = (q) => q; return <A/> }
class Box extends D {
  run(p) {}
  static make = () => 1;
  count = 2;
  get size() { return 1 }
  #hide() {}
}
const obj = { k() {}, j: () => {}, i: function () {} };
export const { u, t: w } = q;
const Anon = class {};
interface Shape { a(): void; b: string }
type Id = {x:1};
enum Color { Red }
namespace Space { export const zed = 1 }
declare function ambient(): void;
a.b = function named() {};
for (const k in obj) {}
`,
  'a.py': `import os
LIMIT: int = 1
def top(a, b=LIMIT, *c, d: int = 2):
    y = 2
    for i in a: pass
    with o as h: pass
class Box(Base):
    size = 1
    async def run(self):
        "def quoted(): pass"
        # def commented(): pass
        f"{self.x}"
        top(self)
`,
  'a.rs': `const A: i32 = 1; static B: i32 = 2;
struct Box { f: i32 }
union Un { f: i32 }
enum Color { Red }
trait Run { fn go(&self); }
impl Box {
  pub fn size(&self, amount: i32) { let x = 1; let (p, q) = z; let c = 'c'; }
}
type Id = i32;
mod inner {}
macro_rules! shout { () => {} }
// fn commented() {}
fn main() { let s = "fn quoted() {}"; main(); }
`,
  'a.go': `package p
const A = 1
var B = 2
type Box struct { F int }
type Runner interface { Run() }
func (s *Box) Size(amount int) { x := 1; var y = 'r'; for i, v := range q {} }
// func commented() {}
func Top() {}
`,
  'a.java': `package p;
class Box {
  int f;
  Box() {}
  void run(int a) { int x = 1; for (int i : q) {} run(x); }
}
interface Runner { void go(); }
enum Color { RED }
record Point(int a) {}
@interface Mark {}
`,
  'a.cpp': `#define MAX 1
typedef struct node { int v; } Node;
struct Point { int x; void move(); };
class Box { public: int size() { return 1; } };
union Un { int a; };
enum Color { Red };
namespace space { }
int total = 1;
static int *find(int a, char *b) { int x = 2; return 0; }
void Box::grow() {}
int proto(int);
struct Point origin;
// void commented() {}
`,
  'a.php': `<?php
const LIMIT = 1;
function top($a) { $x = "function quoted() {}"; }
class Box { private $p; public function run() {} }
interface Runner {}
trait Shares {}
enum Color { case Red; }
`,
  'a.vue': `<template><div title="x">{{ count }}</div></template>
<script setup lang="ts">
const count = 1
function go() {}
</script>
`,
  'a.md': `# One
text
## Two ##
\`\`\`
# not a heading
\`\`\`
Three
=====
#
`,
  'a.rb': `LIMIT = 1
# def commented
=begin
def blocked
=end
module Outer
  class Box::Inner
    def self.make
      x = "def quoted"
    end
    def ok?
    end
  end
end
`,
  'a.swift': `struct Box {
  let size: Int
  func run() {
    let inner = """
    func quoted()
    """
  }
}
protocol Runner {}
enum Color { case red }
typealias Id = Int
/* func commented() */
`,
  'a.kt': `object Shop {
  fun <T> String.open(x: T) {}
  val total = 1
}
data class Item(val name: String)
interface Runner
typealias Id = Int
`,
  'a.scala': `object Shop {
  def open(x: Int) = x
  val total = 1
}
trait Runner
type Id = Int
`,
  'a.cs': `namespace Shop {
  public class Box {
    public Box() { return new Thing(1); }
    public override string ToString() => "x";
    List<int> Items(int n)
    {
      await Load(n);
    }
  }
}
`,
  'a.dart': `class Box {
  static Future<int> load(int n) async {
    return await fetch(n);
  }
}
mixin Runs {}
`,
  'a.sh': `export ROOT=/x
count=\${#ROOT} # build() {
function deploy {
  local target="a
b"
}
build() {
  echo $#
}
`,
  'a.lua': `local M = {}
--[[ function blocked() ]]
function M.open(x)
  local y = 1
end
M.close = function() end
local function helper() end
-- function commented()
`,
  'a.m': `#import <x.h>
#define MAX 1
@interface Box : NSObject
- (void)openWith:(int)x;
@end
static int helper(int a) {
  if (check(a)) return 0;
}
`,
  'a.svelte': `<script lang="ts">
  type Id = number;
  const count = 1;
  const double = (n: number) => n * 2;
  function go() {}
</script>
<p>Don't function markup() {}</p>
`,
};
