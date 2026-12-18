import { describe, it, expect } from 'vitest';
import vm from 'node:vm';
import { lockPrototypeConstructor } from '@/lib/prototype-hardening';

// Each test hardens the prototypes of a fresh realm, so the vitest worker's own
// built-ins are never touched.
const PROTOS = ['Object', 'Function', 'Array', 'String', 'Number', 'Boolean', 'RegExp'];

const createHardenedRealm = (): vm.Context => {
  const context = vm.createContext({});
  for (const name of PROTOS) {
    const proto = vm.runInContext(`${name}.prototype`, context) as object;
    expect(lockPrototypeConstructor(proto)).toBe(true);
  }
  return context;
};

const run = (context: vm.Context, code: string): unknown =>
  vm.runInContext(`'use strict';\n${code}`, context);

describe('lockPrototypeConstructor', () => {
  it('keeps constructor reads unchanged', () => {
    const realm = createHardenedRealm();
    expect(run(realm, '[].constructor === Array && ({}).constructor === Object')).toBe(true);
    expect(run(realm, "'a'.constructor === String && (1).constructor === Number")).toBe(true);
    expect(run(realm, '(() => {}).constructor === Function && /x/.constructor === RegExp')).toBe(
      true,
    );
  });

  it('blocks replacing constructor on the built-in prototypes', () => {
    const realm = createHardenedRealm();
    for (const name of PROTOS) {
      expect(() => run(realm, `${name}.prototype.constructor = function Evil() {}`)).toThrow(
        /read only/,
      );
      expect(() =>
        run(realm, `Object.defineProperty(${name}.prototype, 'constructor', { value: 1 })`),
      ).toThrow(/constructor/);
      expect(run(realm, `Reflect.deleteProperty(${name}.prototype, "constructor")`)).toBe(false);
      expect(run(realm, `${name}.prototype.constructor === ${name}`)).toBe(true);
    }
  });

  it('still allows strict-mode constructor assignment on inheriting objects (override mistake)', () => {
    const realm = createHardenedRealm();
    // Classic ES5 class pattern with an object-literal prototype.
    expect(
      run(
        realm,
        'function F() {} F.prototype = { a: 1 }; F.prototype.constructor = F; new F().constructor === F',
      ),
    ).toBe(true);
    // pdf.js BaseException pattern: assigning constructor on a function.
    expect(
      run(
        realm,
        'function E() {} E.prototype = new Error(); E.constructor = E; E.constructor === E && Function.prototype.constructor === Function',
      ),
    ).toBe(true);
    // Plain object and array instances.
    expect(
      run(
        realm,
        'const o = {}; o.constructor = 1; o.constructor === 1 && ({}).constructor === Object',
      ),
    ).toBe(true);
    expect(
      run(
        realm,
        'const a = []; a.constructor = 2; a.constructor === 2 && [].constructor === Array',
      ),
    ).toBe(true);
  });

  it('creates an ordinary own data property on assignment', () => {
    const realm = createHardenedRealm();
    const desc = run(
      realm,
      'const o = {}; o.constructor = 5; Object.getOwnPropertyDescriptor(o, "constructor")',
    ) as PropertyDescriptor;
    expect(desc).toEqual({ value: 5, writable: true, enumerable: true, configurable: true });
    expect(
      run(realm, 'Object.keys((() => { const o = {}; o.constructor = 5; return o; })())'),
    ).toEqual(['constructor']);
  });

  it('keeps the original property non-enumerable', () => {
    const realm = createHardenedRealm();
    expect(run(realm, 'Object.keys(Object.prototype).length')).toBe(0);
    expect(run(realm, 'for (const k in {}) { throw new Error(k) } true')).toBe(true);
  });

  it('is idempotent and reports prototypes it cannot lock', () => {
    const context = vm.createContext({});
    const proto = vm.runInContext('Array.prototype', context) as object;
    expect(lockPrototypeConstructor(proto)).toBe(true);
    expect(lockPrototypeConstructor(proto)).toBe(true);

    const frozen = vm.runInContext(
      "const p = {}; Object.defineProperty(p, 'constructor', { value: 1, configurable: false }); p",
      context,
    ) as object;
    expect(lockPrototypeConstructor(frozen)).toBe(false);
  });
});
