/**
 * Tamper-proofing for the `constructor` property of shared built-in prototypes.
 *
 * Extensions run in the host's realm, so an extension could replace e.g.
 * `Object.prototype.constructor` and affect every object in the app. The
 * obvious fix — redefining `constructor` as a non-writable data property —
 * triggers the JavaScript "override mistake": after it, a strict-mode
 * assignment like `fn.constructor = X` or `F.prototype.constructor = F` (where
 * `F.prototype` is a plain object literal) throws "Cannot assign to read only
 * property 'constructor'" on *any* object inheriting from that prototype.
 * pdf.js does exactly this at module load (`BaseException.constructor = ...`),
 * so locking `Function.prototype.constructor` that way broke PDF preview.
 *
 * Instead, `constructor` becomes a non-configurable accessor (the approach SES
 * uses for its "override taming"):
 *   - reads return the original constructor, unchanged;
 *   - assigning on the prototype itself throws (the tamper attempt);
 *   - assigning on any other object creates an own data property on that
 *     object, exactly as if the prototype property were writable.
 *
 * NOTE: this does not, and cannot, block `[].constructor.constructor('return this')()`
 * — reading the constructor chain is always possible in a shared realm. That
 * escape is blocked by the CSP (no 'unsafe-eval'), which makes `Function(...)`
 * throw an EvalError.
 */

const lockedPrototypes = new WeakSet<object>();

/**
 * Make `proto.constructor` tamper-proof without breaking assignments of
 * `constructor` on objects that inherit from `proto`. Idempotent.
 *
 * Returns `true` if the prototype is locked after the call.
 */
export const lockPrototypeConstructor = (proto: object): boolean => {
  if (lockedPrototypes.has(proto)) return true;

  const existing = Object.getOwnPropertyDescriptor(proto, 'constructor');
  if (!existing || !existing.configurable) {
    // Nothing to lock, or someone already locked it in a way we can't change.
    return false;
  }

  const original: unknown = existing.value;
  Object.defineProperty(proto, 'constructor', {
    get(): unknown {
      return original;
    },
    set(this: unknown, value: unknown) {
      if (this === proto) {
        throw new TypeError(
          "Cannot assign to read only property 'constructor' of a built-in prototype",
        );
      }
      if (this === null || (typeof this !== 'object' && typeof this !== 'function')) {
        throw new TypeError("Cannot create property 'constructor' on a primitive value");
      }
      // Same attributes an ordinary assignment would create.
      Object.defineProperty(this, 'constructor', {
        value,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    },
    enumerable: existing.enumerable,
    configurable: false,
  });
  lockedPrototypes.add(proto);
  return true;
};

/** Built-in prototypes whose `constructor` extensions must not be able to replace. */
export const getHardenedPrototypes = (): object[] => [
  Object.prototype,
  Function.prototype,
  Array.prototype,
  String.prototype,
  Number.prototype,
  Boolean.prototype,
  RegExp.prototype,
];

/** Lock `constructor` on every prototype from {@link getHardenedPrototypes}. */
export const hardenPrototypeConstructors = (): void => {
  for (const proto of getHardenedPrototypes()) {
    try {
      lockPrototypeConstructor(proto);
    } catch {
      console.warn('[ExtensionHost] Could not harden prototype constructor');
    }
  }
};
