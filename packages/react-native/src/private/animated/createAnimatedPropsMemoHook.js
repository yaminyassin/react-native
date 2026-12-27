/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict-local
 * @format
 */

import type AnimatedProps from '../../../Libraries/Animated/nodes/AnimatedProps';
import type {AnimatedPropsAllowlist} from '../../../Libraries/Animated/nodes/AnimatedProps';
import type {AnimatedStyleAllowlist} from '../../../Libraries/Animated/nodes/AnimatedStyle';

import {AnimatedEvent} from '../../../Libraries/Animated/AnimatedEvent';
import AnimatedNode from '../../../Libraries/Animated/nodes/AnimatedNode';
import AnimatedObject, {
  isPlainObject,
} from '../../../Libraries/Animated/nodes/AnimatedObject';
import flattenStyle from '../../../Libraries/StyleSheet/flattenStyle';
import * as ReactNativeFeatureFlags from '../featureflags/ReactNativeFeatureFlags';
import nullthrows from 'nullthrows';
import {useInsertionEffect, useMemo, useRef} from 'react';

type CompositeKey = {
  style?: {[key: string]: CompositeKeyComponent},
  [key: string]:
    | CompositeKeyComponent
    | AnimatedEvent
    | ReadonlyArray<unknown>
    | Readonly<{[key: string]: unknown}>,
};

type CompositeKeyComponent =
  | AnimatedNode
  | ReadonlyArray<CompositeKeyComponent | null>
  | Readonly<{[key: string]: CompositeKeyComponent}>;

type $ReadOnlyCompositeKey = Readonly<{
  style?: Readonly<{[key: string]: CompositeKeyComponent}>,
  [key: string]:
    | $ReadOnlyCompositeKeyComponent
    | AnimatedEvent
    | ReadonlyArray<unknown>
    | Readonly<{[key: string]: unknown}>,
}>;

type $ReadOnlyCompositeKeyComponent =
  | AnimatedNode
  | ReadonlyArray<$ReadOnlyCompositeKeyComponent | null>
  | Readonly<{[key: string]: $ReadOnlyCompositeKeyComponent}>;

type AnimatedPropsMemoHook = (
  v0: (
    props: Readonly<{[key: string]: unknown}>,
    prevNode: ?AnimatedProps,
  ) => AnimatedProps,
  props: Readonly<{[key: string]: unknown}>,
) => AnimatedProps;

/**
 * Creates a hook that returns an `AnimatedProps` object that is memoized based
 * on the subset of `props` that are instances of `AnimatedNode` or
 * `AnimatedEvent`.
 *
 * The native view of a component can be replaced without a call of its `ref`,
 * for example in a list that gets an `onRefresh`. Only a new instance attaches
 * the events and animated values to the new view. `isRefNativeView` excludes
 * that, so arrays and objects without animated nodes do not need a new one.
 */
export function createAnimatedPropsMemoHook(
  allowlist: ?AnimatedPropsAllowlist,
  isRefNativeView: boolean,
): AnimatedPropsMemoHook {
  return function useAnimatedPropsMemo(
    create: (
      props: Readonly<{[key: string]: unknown}>,
      prevNode: ?AnimatedProps,
    ) => AnimatedProps,
    props: Readonly<{[key: string]: unknown}>,
  ): AnimatedProps {
    const compositeKey = useMemo(
      () => createCompositeKeyForProps(props, allowlist),
      [props],
    );

    const prevRef = useRef<?Readonly<{
      compositeKey: typeof compositeKey,
      node: AnimatedProps,
    }>>();
    const prev = prevRef.current;

    const next =
      prev != null && areCompositeKeysEqual(prev.compositeKey, compositeKey)
        ? prev
        : {
            compositeKey,
            node:
              prev != null &&
              isRefNativeView &&
              allowlist == null &&
              areOnlyStaticObjectsChanged(
                prev.node,
                prev.compositeKey,
                compositeKey,
              )
                ? prev.node
                : create(props, prev?.node),
          };

    useInsertionEffect(() => {
      if (next.compositeKey != null && prevRef.current?.node === next.node) {
        next.node.__updateStaticObjects(next.compositeKey);
      }
      prevRef.current = next;
    }, [next]);

    return next.node;
  };
}

/**
 * Creates a new composite key for a `props` object that can be used to detect
 * whether a new `AnimatedProps` instance must be created.
 *
 * - With an allowlist, those props are searched for `AnimatedNode` instances.
 * - Without an allowlist, `style` is searched for `AnimatedNode` instances,
 *   but all other objects and arrays are included (not searched). We do not
 *   search objects and arrays without an allowlist in case they are very large
 *   data structures. We safely traverse `style` becuase it is bounded.
 *   `areOnlyStaticObjectsChanged` searches the ones that changed.
 *
 * Any `AnimatedEvent` instances at the first depth are always included.
 *
 * If `props` contains no `AnimatedNode` or `AnimatedEvent` instances, this
 * returns null.
 */
export function createCompositeKeyForProps(
  props: Readonly<{[key: string]: unknown}>,
  allowlist: ?AnimatedPropsAllowlist,
): $ReadOnlyCompositeKey | null {
  let compositeKey: CompositeKey | null = null;

  const keys = Object.keys(props);
  for (let ii = 0, length = keys.length; ii < length; ii++) {
    const key = keys[ii];
    const value = props[key];
    if (typeof value !== 'object' || value === null) {
      continue;
    }

    if (allowlist == null || hasOwn(allowlist, key)) {
      let compositeKeyComponent;
      if (key === 'style') {
        const flatStyle: ?Readonly<{[key: string]: unknown}> =
          // $FlowFixMe[incompatible-type] - `flattenStyle` returns an object.
          flattenStyle(value);
        if (flatStyle != null) {
          compositeKeyComponent = createCompositeKeyForObject(
            flatStyle,
            allowlist?.style,
          );
        }
      } else if (
        value instanceof AnimatedNode ||
        value instanceof AnimatedEvent
      ) {
        compositeKeyComponent = value;
      } else if (Array.isArray(value)) {
        compositeKeyComponent =
          allowlist == null ? value : createCompositeKeyForArray(value);
      } else if (isPlainObject(value)) {
        compositeKeyComponent =
          allowlist == null ? value : createCompositeKeyForObject(value);
      }
      if (compositeKeyComponent != null) {
        if (compositeKey == null) {
          compositeKey = {} as CompositeKey;
        }
        compositeKey[key] = compositeKeyComponent;
      }
    }
  }

  return compositeKey;
}

/**
 * Creates a new composite key for an array that retains all values that are or
 * contain `AnimatedNode` instances, and `null` for the rest.
 *
 * If `array` contains no `AnimatedNode` instances, this returns null.
 */
function createCompositeKeyForArray(
  array: ReadonlyArray<unknown>,
): ReadonlyArray<$ReadOnlyCompositeKeyComponent | null> | null {
  let compositeKey: Array<$ReadOnlyCompositeKeyComponent | null> | null = null;

  for (let ii = 0, length = array.length; ii < length; ii++) {
    const value = array[ii];
    if (typeof value !== 'object' || value === null) {
      continue;
    }

    let compositeKeyComponent;
    if (value instanceof AnimatedNode) {
      compositeKeyComponent = value;
    } else if (Array.isArray(value)) {
      compositeKeyComponent = createCompositeKeyForArray(value);
    } else if (isPlainObject(value)) {
      compositeKeyComponent = createCompositeKeyForObject(value);
    }
    if (compositeKeyComponent != null) {
      if (compositeKey == null) {
        compositeKey = new Array<$ReadOnlyCompositeKeyComponent | null>(
          array.length,
        ).fill(null);
      }
      compositeKey[ii] = compositeKeyComponent;
    }
  }

  return compositeKey;
}

/**
 * Creates a new composite key for an object that retains only properties that
 * are or contain `AnimatedNode` instances.
 *
 * When used to create composite keys for `style` props:
 *
 * - With an allowlist, those properties are searched.
 * - Without an allowlist, every property is searched.
 *
 * If `object` contains no `AnimatedNode` instances, this returns null.
 */
function createCompositeKeyForObject(
  object: Readonly<{[key: string]: unknown}>,
  allowlist?: ?AnimatedStyleAllowlist,
): Readonly<{[key: string]: $ReadOnlyCompositeKeyComponent}> | null {
  let compositeKey: {[key: string]: $ReadOnlyCompositeKeyComponent} | null =
    null;

  const keys = Object.keys(object);
  for (let ii = 0, length = keys.length; ii < length; ii++) {
    const key = keys[ii];

    if (allowlist == null || hasOwn(allowlist, key)) {
      const value = object[key];
      if (typeof value !== 'object' || value === null) {
        continue;
      }

      let compositeKeyComponent;
      if (value instanceof AnimatedNode) {
        compositeKeyComponent = value;
      } else if (Array.isArray(value)) {
        compositeKeyComponent = createCompositeKeyForArray(value);
      } else if (isPlainObject(value)) {
        compositeKeyComponent = createCompositeKeyForObject(value);
      }
      if (compositeKeyComponent != null) {
        if (compositeKey == null) {
          compositeKey = {} as {[key: string]: $ReadOnlyCompositeKeyComponent};
        }
        compositeKey[key] = compositeKeyComponent;
      }
    }
  }

  return compositeKey;
}

export function areCompositeKeysEqual(
  maybePrev: $ReadOnlyCompositeKey | null,
  maybeNext: $ReadOnlyCompositeKey | null,
  allowlist: ?AnimatedPropsAllowlist,
): boolean {
  if (maybePrev === maybeNext) {
    return true;
  }
  if (maybePrev === null || maybeNext === null) {
    return false;
  }
  // Help Flow retain the type refinements of these.
  const prev = maybePrev;
  const next = maybeNext;

  const keys = Object.keys(prev);
  const length = keys.length;
  if (length !== Object.keys(next).length) {
    return false;
  }
  for (let ii = 0; ii < length; ii++) {
    const key = keys[ii];
    if (!hasOwn(next, key)) {
      return false;
    }
    const prevComponent = prev[key];
    const nextComponent = next[key];

    if (key === 'style') {
      // We know style components are objects with non-mixed values.
      if (
        !areCompositeKeyComponentsEqual(
          // $FlowFixMe[incompatible-type]
          prevComponent as $ReadOnlyCompositeKeyComponent,
          // $FlowFixMe[incompatible-type]
          nextComponent as $ReadOnlyCompositeKeyComponent,
        )
      ) {
        return false;
      }
    } else if (
      prevComponent instanceof AnimatedNode ||
      prevComponent instanceof AnimatedEvent
    ) {
      if (prevComponent !== nextComponent) {
        return false;
      }
    } else {
      // When `allowlist` is null, the components must be the same. Otherwise,
      // we created the components using deep traversal, so deep compare them.
      if (allowlist == null) {
        if (prevComponent !== nextComponent) {
          return false;
        }
      } else {
        if (
          !areCompositeKeyComponentsEqual(
            // $FlowFixMe[incompatible-type]
            prevComponent as $ReadOnlyCompositeKeyComponent,
            // $FlowFixMe[incompatible-type]
            nextComponent as $ReadOnlyCompositeKeyComponent,
          )
        ) {
          return false;
        }
      }
    }
  }
  return true;
}

/**
 * Compares composite keys that were created without an allowlist. Returns true
 * if they only differ in arrays and objects that contain no `AnimatedNode`
 * instances. When written inline, these are new in every render, and so is
 * `children` with more than one child, but they do not need a new
 * `AnimatedProps` instance.
 */
function areOnlyStaticObjectsChanged(
  prevNode: AnimatedProps,
  prev: $ReadOnlyCompositeKey | null,
  next: $ReadOnlyCompositeKey | null,
): boolean {
  if (prev === null || next === null) {
    return false;
  }
  if (!prevNode.__isRefMountedNativeView()) {
    return false;
  }
  if (
    prevNode.__isNative &&
    //eslint-disable-next-line
    !ReactNativeFeatureFlags.useSharedAnimatedBackend()
  ) {
    // Without the shared backend, a view that stays connected to its native node
    // ignores a static value that replaces the animated one later.
    return false;
  }
  const keys = Object.keys(next);
  if (keys.length !== Object.keys(prev).length) {
    return false;
  }
  const changedKeys = keys.filter(key =>
    key === 'style'
      ? !areCompositeKeyComponentsEqual(
          // $FlowFixMe[incompatible-type]
          prev[key] as $ReadOnlyCompositeKeyComponent,
          // $FlowFixMe[incompatible-type]
          next[key] as $ReadOnlyCompositeKeyComponent,
        )
      : prev[key] !== next[key],
  );
  return (
    changedKeys.every(
      key =>
        prevNode.__isStaticObject(key) && !(next[key] instanceof AnimatedEvent),
    ) &&
    // Search last, because creating a new `AnimatedProps` searches them, too.
    changedKeys.every(key => AnimatedObject.from(next[key]) == null)
  );
}

function areCompositeKeyComponentsEqual(
  prev: $ReadOnlyCompositeKeyComponent | null,
  next: $ReadOnlyCompositeKeyComponent | null,
): boolean {
  if (prev === next) {
    return true;
  }
  if (prev instanceof AnimatedNode) {
    return prev === next;
  }
  if (Array.isArray(prev)) {
    if (!Array.isArray(next)) {
      return false;
    }
    const length = prev.length;
    if (length !== next.length) {
      return false;
    }
    for (let ii = 0; ii < length; ii++) {
      if (!areCompositeKeyComponentsEqual(prev[ii], next[ii])) {
        return false;
      }
    }
    return true;
  }
  if (isPlainObject(prev)) {
    if (!isPlainObject(next)) {
      return false;
    }
    const keys = Object.keys(prev);
    const length = keys.length;
    if (length !== Object.keys(next).length) {
      return false;
    }
    for (let ii = 0; ii < length; ii++) {
      const key = keys[ii];
      if (
        !hasOwn(nullthrows(next), key) ||
        !areCompositeKeyComponentsEqual(prev[key], next[key])
      ) {
        return false;
      }
    }
    return true;
  }
  return false;
}

// Supported versions of JSC do not implement the newer Object.hasOwn. Remove
// this shim when they do.
const _hasOwnProp = Object.prototype.hasOwnProperty;
const hasOwn: (obj: Readonly<{...}>, prop: string) => boolean =
  /* $FlowFixMe[invalid-this-arg] Error exposed after fixing this typing
   * unsoundness in flow */
  Object.hasOwn ?? ((obj, prop) => _hasOwnProp.call(obj, prop));
