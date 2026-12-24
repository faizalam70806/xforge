// Classes: inheritance, interfaces, attributes, delegates and extensions. Most programs are those of the X++ reference.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { suggest } from '../src/engine/complete.ts';
import { compile } from '../src/engine/engine.ts';
import { run } from './helpers.ts';

function log(source: string, others: Record<string, string> = {}): string[] {
  const r = run(source, others);
  assert.deepEqual([r.errors, r.failure], [[], undefined], source);
  return r.log;
}

/** The first message, without its position. */
function problem(source: string, others: Record<string, string> = {}): string {
  const { errors, failure } = run(source, others);
  return errors[0]?.replace(/^\d+:\d+ /, '') ?? failure?.message ?? 'no problem';
}

const POINT = `class Point
{
    real x;
    real y;
    void new(real _x, real _y) { x = _x; y = _y; }
    void write() { info(strFmt("(%1, %2)", x, y)); }
}`;
const THREE = `class ThreePoint extends Point
{
    real z;
    void new(real _x, real _y, real _z) { super(_x, _y); z = _z; }
    void write() { info(strFmt("(%1, %2, %3)", x, y, z)); }
}`;

test('the class of the object decides which method runs', () => {
  const source = `
    Point point2 = new Point(1.0, 2.0);
    Point point3 = new ThreePoint(3.0, 4.0, 5.0);
    point2.write();
    point3.write();`;
  assert.deepEqual(log(source, { Point: POINT, ThreePoint: THREE }), ['(1.00, 2.00)', '(3.00, 4.00, 5.00)']);
});

test('super calls the method of the base class', () => {
  const classes = {
    A: 'class A { str name() { return "A"; } str both() { return this.name() + "!"; } }',
    B: 'class B extends A { str name() { return super() + "B"; } }',
    C: 'class C extends B { str name() { return super() + "C"; } }',
  };
  assert.deepEqual(log('A a = new C(); info(a.both()); a = new B(); info(a.both()); a = new A(); info(a.both());', classes), ['ABC!', 'AB!', 'A!']);
});

test('constructors, start values and variables of base classes', () => {
  const classes = {
    Base: 'class Base { int a = 1; int b = a_(); static int a_() { return 5; } List l = new List(Types::Integer); int count() { return l.elements(); } }',
    Sub: 'class Sub extends Base { int c = 3; public str all() { l.addEnd(c); return strFmt("%1 %2 %3 %4", a, b, c, this.count()); } }',
  };
  assert.match(problem('info(new Sub().all());', classes), /^Write Base::a_/);
  classes.Base = classes.Base.replace('= a_()', '= Base::a_()');
  assert.deepEqual(log('info(new Sub().all()); info(new Sub().all());', classes), ['1 5 3 1', '1 5 3 1']);
  assert.match(problem('class T { void new() { } } class S extends T { void new() { } }'), /constructor that does not call super/);
  assert.deepEqual(log('Counter::up(); Counter::up(); info(int2Str(Counter::n));', { Counter: 'class Counter { public static int n = Counter::first(); static int first() { return 40; } static void up() { n++; } }' }), ['42']);
});

test('an interface and is', () => {
  const others = {
    IDrivable: 'interface IDrivable { int getSpeed() { } void setSpeed(int newSpeed) { } }',
    Automobile: 'class Automobile implements IDrivable { int speed; public int getSpeed() { return speed; } public void setSpeed(int newSpeed) { speed = newSpeed; } }',
    Stone: 'class Stone { }',
  };
  const source = `
    IDrivable drivable;
    Automobile myAutomobile = new Automobile();
    if (myAutomobile is IDrivable) { drivable = myAutomobile; drivable.setSpeed(42); info(int2Str(drivable.getSpeed())); }
    Object o = new Stone();
    info(strFmt('%1 %2 %3', o is IDrivable, o is Stone, (o as Automobile) == null));`;
  assert.deepEqual(log(source, others), ['42', 'false true true']);
  assert.match(problem('info("");', { ...others, first: '' }), /no problem/);
  assert.equal(problem('class X implements IDrivable { public int getSpeed() { return 1; } }', others), 'X needs the method setSpeed of the interface IDrivable.');
  assert.equal(problem('new IDrivable();', others), 'IDrivable is an interface, so new does not work. Use a class that implements it.');
});

test('abstract and final', () => {
  const Shape = 'abstract class Shape { abstract real area() { } final str text() { return strFmt("%1", this.area()); } }';
  assert.deepEqual(log('Shape s = new Square(); info(s.text());', { Shape, Square: 'class Square extends Shape { real area() { return 4.0; } }' }), ['4.00']);
  assert.equal(problem('new Shape();', { Shape }), 'Shape is abstract, so new does not work. Use a class that extends it.');
  assert.equal(problem('class Dot extends Shape { }', { Shape }), 'Dot needs the method area, which is abstract in Shape.');
  assert.equal(problem('class Dot extends Shape { real area() { return 0.0; } str text() { return ""; } }', { Shape }), 'Shape.text is final, so Dot cannot replace it.');
  assert.equal(problem('class A { abstract void run(); }'), 'run is abstract, so the class A must be abstract too.');
  assert.equal(problem('class B extends A { }', { A: 'final class A { }' }), 'A is final, so no class can extend it.');
});

test('rules between a method and the one it replaces', () => {
  const A = 'class A { public void run(int _a) { } private void hidden() { } protected void half() { } }';
  assert.equal(problem('class B extends A { public void run(str _a) { } }', { A }), 'run needs the same parameters as A.run.');
  assert.equal(problem('class B extends A { public int run(int _a) { return 1; } }', { A }), 'run must return the same type as A.run: void.');
  assert.equal(problem('class B extends A { protected void run(int _a) { } }', { A }), 'run must be public, as in A.');
  assert.equal(problem('class B extends A { public void go() { this.hidden(); } }', { A }), 'A.hidden is private, so only A can use it.');
  assert.equal(problem('class B extends A { public void go() { this.half(); } }', { A }), 'This file is empty. Write a statement such as info("Hello"); and run it again.'.replace(/.*/, 'The class B has no main method. Add public static void main(Args _args) to start it.'));
  assert.equal(problem('new A().half();', { A }), 'A.half is protected, so only A and the classes that extend it can use it.');
  assert.equal(problem('class A extends B { } class B extends A { }'), 'A extends itself in a circle.');
});

test('a value of the base class goes into a variable of the derived one only when it fits', () => {
  const others = { A: 'class A { }', B: 'class B extends A { }', C: 'class C { }' };
  assert.deepEqual(log('A a = new B(); B b = a; info(strFmt("%1", b == a));', others), ['true']);
  assert.equal(problem('A a = new A(); B b = a;', others), 'This object is of the class A, so it does not fit a variable of the class B.');
  assert.deepEqual(log('A a = new A(); B b; try { b = a; } catch (Exception::CLRError) { info("no"); }', others), ['no']);
  assert.deepEqual(log('A a = new A(); B b = a as B; info(strFmt("%1", b == null));', others), ['true']);
  assert.equal(problem('A a = new C();', others), 'The variable a is an A, but this value is a C.');
});

test('a delegate calls its handlers in their order', () => {
  const others = {
    PointWithEvent: `class PointWithEvent
    {
        real x; real y;
        void new(real _x, real _y) { x = _x; y = _y; }
        void move(real x_offset, real y_offset) { x += x_offset; y += y_offset; this.moved(abs(x_offset) + abs(y_offset)); }
        delegate void moved(real distance) { }
    }`,
    PointKeeper: `class PointKeeper
    {
        public void createAndMove()
        {
            PointWithEvent point = new PointWithEvent(1.0, 2.0);
            point.moved += eventhandler(this.writeMove);
            point.moved += eventhandler(PointKeeper::log);
            point.move(4.0, 5.0);
            point.moved -= eventhandler(this.writeMove);
            point.move(1.0, 0.0);
        }
        public void writeMove(real distance) { info(any2Str(distance)); }
        static void log(real _d) { info(strFmt("moved %1", _d)); }
    }`,
  };
  assert.deepEqual(log('new PointKeeper().createAndMove();', others), ['9.0', 'moved 9.00', 'moved 1.00']);
  assert.equal(problem('PointWithEvent p = new PointWithEvent(1.0, 1.0); p.moved += eventhandler(X::h);', { ...others, X: 'class X { static void h(int _i) { } }' }), 'h needs the same parameters as the delegate moved.');
});

test('SubscribesTo adds a handler without code at the caller', () => {
  const others = {
    Shop: 'class Shop { static delegate void sold(int _n) { } delegate void closed() { } static void sell() { Shop::sold(3); } void close() { this.closed(); } }',
    Handlers: `class Handlers {
      [SubscribesTo(classStr(Shop), delegateStr(Shop, sold))] public static void onSold(int _n) { info(strFmt("sold %1", _n)); }
      [SubscribesTo(classStr(Shop), delegateStr(Shop, closed))] public static void onClosed() { info("closed"); } }`,
  };
  assert.deepEqual(log('Shop::sell(); new Shop().close();', others), ['sold 3', 'closed']);
});

const LOGIC = 'class BusinessLogic1 { str prefix = "<"; str doSomething(int arg) { return strFmt("%1", arg); } public str salute(str message = "Hi") { return message; } static int twice(int _i) { return _i * 2; } }';

test('Chain of Command wraps methods', () => {
  const others = {
    BusinessLogic1: LOGIC,
    BusinessLogic1_Extension: `[ExtensionOf(classStr(BusinessLogic1))]
      final class BusinessLogic1_Extension
      {
        public int calls;
        str doSomething(int arg) { var s = next doSomething(arg + 4); calls++; return prefix + s + ">"; }
        public str salute(str message) { return next salute(message) + "?"; }
        static int twice(int _i) { return next twice(_i) + 1; }
        public str added() { return this.salute("a") + this.helper(); }
        private str helper() { return "h"; }
      }`,
  };
  const source = `
    BusinessLogic1 object = new BusinessLogic1();
    info(object.doSomething(33));
    info(object.salute() + object.salute("Yo") + object.added());
    info(int2Str(object.calls + BusinessLogic1::twice(4)));`;
  assert.deepEqual(log(source, others), ['<37>', 'Hi?Yo?a?h', '10']);
});

test('an extension of a derived class wraps the method for this class only', () => {
  const others = {
    A: 'class A { public void salute(str message) { info(message); } }',
    B: 'class B extends A { }',
    C: 'class C extends A { }',
    B_Extension: '[ExtensionOf(classStr(B))] final class B_Extension { public void salute(str message) { next salute(message); info("B extension"); } }',
  };
  assert.deepEqual(log('var a = new A(); var b = new B(); var c = new C(); a.salute("Hi"); b.salute("Hi"); c.salute("Hi");', others), ['Hi', 'Hi', 'B extension', 'Hi']);
});

test('a wrapper follows the rules', () => {
  const wrap = (code: string): string => problem(`[ExtensionOf(classStr(BusinessLogic1))] final class X_Extension { ${code} }`, { BusinessLogic1: LOGIC });
  assert.equal(wrap('str doSomething(int arg) { return "x"; }'), 'This method wraps doSomething, so it must call next doSomething(...).');
  assert.equal(wrap('str doSomething(int arg) { if (arg) { return next doSomething(arg); } return ""; }'), 'next must always run, so it cannot stand inside of an if or a switch.');
  assert.equal(wrap('public str salute(str message = "Hi") { return next salute(message); }'), 'Leave out the default value of message. BusinessLogic1.salute has it already.');
  const locked = 'class L { [Wrappable(false)] public void a() { } final public void b() { } [Wrappable(true)] final public void c() { } [Replaceable] public int d() { return 1; } }';
  const extend = (code: string): string => problem(`[ExtensionOf(classStr(L))] final class X_Extension { ${code} }`, { L: locked });
  assert.equal(extend('public void a() { next a(); }'), 'L.a does not allow to be wrapped.');
  assert.equal(extend('public void b() { next b(); }'), 'L.b is final, so an extension cannot wrap it.');
  assert.match(extend('public void c() { next c(); } public int d() { return 2; }'), /has no main method/);
});

test('extension methods for classes of the system', () => {
  const others = {
    List_Extension: '[ExtensionOf(classStr(List))] final class List_Extension { public int twice() { return this.elements() * 2; } }',
    Old_Extension: 'static class Old_Extension { public static int plus(List _list, int _n = 1) { return _list.elements() + _n; } }',
    Global_Extension: '[ExtensionOf(classStr(Global))] final class Global_Extension { public static int triple(int _n) { return _n * 3; } }',
  };
  assert.deepEqual(log('List l = new List(Types::Integer); l.addEnd(4); info(strFmt("%1 %2 %3 %4", l.twice(), l.plus(), l.plus(5), triple(7)));', others), ['2 2 6 21']);
});

test('attributes', () => {
  const others = { PracticeAttribute: 'class PracticeAttribute extends SysAttribute { void new(str _reason) { } }' };
  assert.deepEqual(log('new RegularClass().rehearse();', { ...others, RegularClass: '[Practice("why")] public class RegularClass { [PracticeAttribute("how")] public void rehearse() { info("ok"); } }' }), ['ok']);
  assert.match(problem('[Unknown] class X { }'), /^The attribute Unknown does not exist in this project/);
  const Bicycle = '[SysObsoleteAttribute("Take the car.", true)] class Bicycle { } ';
  assert.equal(problem('new Bicycle();', { Bicycle }), 'Bicycle is obsolete, so it cannot be used. Take the car.');
});

test('a variable of the class Object finds its method while the program runs', () => {
  const others = { Dog: 'class Dog { public str speak(int _times, str _word = "Wuff") { return strRep(_word, _times); } public NoYes tame() { return NoYes::Yes; } }' };
  assert.deepEqual(log('Object o = new Dog(); str s = o.speak(2); NoYes t = o.tame(); info(strFmt("%1 %2 %3", s, t, o.speak(1, "x")));', others), ['WuffWuff Yes x']);
  assert.equal(problem('Object o = new Dog(); o.fly();', others), 'The class Dog has no method fly.');
});

test('the editor suggests members of base classes and extensions', () => {
  const text = 'class B extends A { void go() { this. } }';
  const files = [
    { id: 'b', name: 'B', text },
    { id: 'a', name: 'A', text: 'class A { int count; private void hidden() { } public str name() { return ""; } }' },
    { id: 'e', name: 'A_Extension', text: '[ExtensionOf(classStr(A))] final class A_Extension { public int added() { return 1; } }' },
  ];
  const names = suggest(compile(files), 'b', text, text.indexOf('this.') + 5).map((s) => s.label);
  for (const name of ['go', 'count', 'name', 'added']) assert.ok(names.includes(name), name);
});
