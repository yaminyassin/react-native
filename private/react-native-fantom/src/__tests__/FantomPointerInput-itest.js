/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @fantom_flags enableSharedPointerEventsBackend:true
 * @flow strict-local
 * @format
 */

import '@react-native/fantom/src/setUpDefaultReactNativeEnvironment';

import type {HostInstance} from 'react-native';

import * as Fantom from '@react-native/fantom';
import * as React from 'react';
import {createRef} from 'react';
import {ScrollView, View} from 'react-native';

const {
  MouseButton,
  formatNativePointerEvents,
  formatPointerEventDeliveries,
  formatPointerEvents,
} = Fantom;

type Ref = {current: HostInstance | null};

const roots: Array<Fantom.Root> = [];

function createRoot(size: number): Fantom.Root {
  const root = Fantom.createRoot({viewportWidth: size, viewportHeight: size});
  roots.push(root);
  return root;
}

function renderTwoBoxes(recorder: Fantom.PointerEventRecorder): {
  root: Fantom.Root,
  a: Ref,
  b: Ref,
} {
  const root = createRoot(200);
  const a = createRef<HostInstance>();
  const b = createRef<HostInstance>();
  Fantom.runTask(() => {
    root.render(
      <View style={{flexDirection: 'row', width: 200, height: 100}}>
        <View
          ref={a}
          style={{width: 100, height: 100}}
          {...recorder.props('A')}
        />
        <View
          ref={b}
          style={{width: 100, height: 100}}
          {...recorder.props('B')}
        />
      </View>,
    );
  });
  recorder.name(a, 'A');
  recorder.name(b, 'B');
  return {root, a, b};
}

/**
 * Leaves out the events that only follow from others, like `pointerenter`.
 */
function onlyInput<T extends Readonly<{type: string, ...}>>(
  events: ReadonlyArray<T>,
): Array<T> {
  return events.filter(
    ({type}) => !/(over|enter|out|leave|capture|rawupdate)$/.test(type),
  );
}

describe('Fantom pointer input', () => {
  let recorder: Fantom.PointerEventRecorder;

  beforeEach(() => {
    recorder = Fantom.createPointerEventRecorder();
    recorder.startNativeLog();
  });

  afterEach(() => {
    roots.forEach(root => Fantom.resumeMounting(root));
    Fantom.resetPointerInput();
    Fantom.runWorkLoop();
    recorder.dispose();
    roots.splice(0).forEach(root => root.destroy());
  });

  describe('recorders', () => {
    it('record the same fields for one event on the native side and in JavaScript', () => {
      const {root} = renderTwoBoxes(recorder);
      const mouse = Fantom.createPointer('mouse', {root});
      mouse.setModifierKeys({shiftKey: true});

      mouse.moveTo(30, 40);
      Fantom.runWorkLoop();

      const native = onlyInput(recorder.takeNative());
      const deliveries = onlyInput(recorder.take());
      const nativeMove = native.find(record => record.type === 'pointermove');
      const jsMove = deliveries.find(
        delivery => delivery.type === 'pointermove',
      );

      expect(nativeMove?.target).toBe('A');
      expect(jsMove?.target).toBe('A');
      expect(jsMove?.fields).toEqual(nativeMove?.fields);
      expect(jsMove?.fields).toEqual({
        pointerId: 0,
        pointerType: 'mouse',
        isPrimary: true,
        button: -1,
        buttons: 0,
        clientX: 30,
        clientY: 40,
        pageX: 30,
        pageY: 40,
        screenX: 30,
        screenY: 40,
        offsetX: 30,
        offsetY: 40,
        width: 1,
        height: 1,
        pressure: 0,
        tangentialPressure: 0,
        tiltX: 0,
        tiltY: 0,
        twist: 0,
        detail: 0,
        ctrlKey: false,
        shiftKey: true,
        altKey: false,
        metaKey: false,
      });
    });

    it('record the phase and the current target of every delivery', () => {
      const root = createRoot(100);
      const child = createRef<HostInstance>();
      Fantom.runTask(() => {
        root.render(
          <View
            style={{width: 100, height: 100}}
            {...recorder.props('parent', {
              types: ['pointermove'],
              capture: true,
            })}>
            <View
              ref={child}
              style={{width: 50, height: 50}}
              {...recorder.props('child', {types: ['pointermove']})}
            />
          </View>,
        );
      });
      recorder.name(child, 'child');

      Fantom.createPointer('mouse', {root}).moveTo(10, 10);
      Fantom.runWorkLoop();

      const deliveries = recorder.take();
      expect(formatPointerEventDeliveries(deliveries)).toEqual([
        'move@child > parent (capture)',
        'move@child > child (target)',
        'move@child > parent (bubble)',
      ]);
      expect(formatPointerEvents(deliveries)).toEqual(['move@child']);
    });

    it('record listeners added with addEventListener', () => {
      const root = createRoot(100);
      const box = createRef<HostInstance>();
      Fantom.runTask(() => {
        root.render(
          <View
            ref={box}
            style={{width: 100, height: 100}}
            onPointerMove={() => {}}
            onClick={() => {}}
          />,
        );
      });
      recorder.listen(box, 'box', {types: ['pointermove', 'click']});
      recorder.listen(root.document, 'document', {types: ['pointermove']});

      const mouse = Fantom.createPointer('mouse', {root});
      mouse.moveTo(10, 10);
      mouse.press();
      mouse.release();
      Fantom.runWorkLoop();

      const deliveries = recorder.take();
      expect(deliveries.map(delivery => delivery.via)).toEqual([
        'listener',
        'listener',
        'listener',
      ]);
      expect(formatPointerEventDeliveries(deliveries)).toEqual([
        'move@box > box (target)',
        'move@box > document (bubble)',
        'click@box > box (target)',
      ]);
    });

    it('record what hasPointerCapture returns during each delivery', () => {
      const {root, a, b} = renderTwoBoxes(recorder);
      recorder.watchPointerCapture(a, 'A');
      recorder.watchPointerCapture(b, 'B');
      const mouse = Fantom.createPointer('mouse', {root});

      mouse.moveTo(10, 10);
      mouse.press();
      Fantom.runWorkLoop();
      Fantom.runTask(() => {
        // $FlowExpectedError[prop-missing]
        a.current?.setPointerCapture(mouse.pointerId);
      });
      mouse.moveTo(150, 10);
      Fantom.runWorkLoop();

      const moves = recorder
        .take()
        .filter(delivery => delivery.type === 'pointermove');
      expect(moves[moves.length - 1].target).toBe('A');
      expect(moves[moves.length - 1].hasPointerCapture).toEqual({
        A: true,
        B: false,
      });
    });
  });

  describe('recorders, with more than one of them', () => {
    it('give a listener the label of the target while it runs', () => {
      const root = createRoot(100);
      const box = createRef<HostInstance>();
      const targets: Array<string> = [];
      Fantom.runTask(() => {
        root.render(
          <View
            ref={box}
            style={{width: 100, height: 100}}
            {...recorder.props('box', {
              types: ['pointermove'],
              onEvent: delivery => {
                targets.push(delivery.target);
              },
            })}
          />,
        );
      });
      recorder.name(box, 'box');

      Fantom.createPointer('mouse', {root}).moveTo(10, 10);
      Fantom.runWorkLoop();

      expect(targets).toEqual(['box']);
    });

    it('take only the native events of the roots they observe', () => {
      const other = Fantom.createPointerEventRecorder();
      other.startNativeLog();
      try {
        const first = renderTwoBoxes(recorder);
        const second = renderTwoBoxes(other);
        recorder.observeRoot(first.root);
        other.observeRoot(second.root);

        Fantom.createPointer('mouse', {root: first.root}).moveTo(10, 10);
        Fantom.createPointer('mouse', {root: second.root}).moveTo(150, 10);

        expect(
          formatNativePointerEvents(onlyInput(other.takeNative())),
        ).toEqual(['ui move@B']);
        expect(
          formatNativePointerEvents(onlyInput(recorder.takeNative())),
        ).toEqual(['ui move@A']);
      } finally {
        other.dispose();
      }
    });
  });

  describe('thread control', () => {
    it('keeps the UI thread role until the outermost runOnUIThread returns', () => {
      const {root, b} = renderTwoBoxes(recorder);
      const mouse = Fantom.createPointer('mouse', {root});

      Fantom.runOnUIThread(() => {
        // A virtual device runs its sample on the UI thread itself.
        mouse.moveTo(10, 10);
        Fantom.enqueueNativeEvent(b, 'pointerMove', {pointerId: 9});
      });
      Fantom.enqueueNativeEvent(b, 'pointerMove', {pointerId: 9});

      expect(
        Fantom.takeNativeEventLog()
          .filter(({type}) => /move$/i.test(type))
          .map(({thread}) => thread),
      ).toEqual(['ui', 'ui', 'js']);
    });

    it('shows input to native listeners while JavaScript has not run', () => {
      const {root} = renderTwoBoxes(recorder);
      const mouse = Fantom.createPointer('mouse', {root});

      mouse.moveTo(50, 50);
      mouse.moveTo(150, 50);

      expect(
        formatNativePointerEvents(onlyInput(recorder.takeNative())),
      ).toEqual(['ui move@A', 'ui move@B']);
      expect(recorder.take()).toEqual([]);

      Fantom.runWorkLoop();

      expect(recorder.take().length).toBeGreaterThan(0);
    });
  });

  describe('mouse', () => {
    it('reports each of the five buttons in button and buttons', () => {
      const {root} = renderTwoBoxes(recorder);
      const mouse = Fantom.createPointer('mouse', {root});
      mouse.moveTo(10, 10);
      recorder.takeNative();

      const expected = [
        [MouseButton.Primary, 1],
        [MouseButton.Auxiliary, 4],
        [MouseButton.Secondary, 2],
        [MouseButton.Back, 8],
        [MouseButton.Forward, 16],
      ];
      for (const [button, buttons] of expected) {
        mouse.press(button);
        mouse.release(button);
        const [down, up] = onlyInput(recorder.takeNative());
        expect([down.type, down.fields.button, down.fields.buttons]).toEqual([
          'pointerdown',
          button,
          buttons,
        ]);
        expect(down.fields.pressure).toBe(0.5);
        expect([up.type, up.fields.button, up.fields.buttons]).toEqual([
          'pointerup',
          button,
          0,
        ]);
        expect(up.fields.pressure).toBe(0);
      }
    });

    it('reports a second button as a move that names the button', () => {
      const {root} = renderTwoBoxes(recorder);
      const mouse = Fantom.createPointer('mouse', {root});
      mouse.moveTo(10, 10);
      recorder.takeNative();

      mouse.press(MouseButton.Primary);
      mouse.press(MouseButton.Secondary);
      mouse.release(MouseButton.Primary);
      mouse.release(MouseButton.Secondary);

      expect(
        onlyInput(recorder.takeNative()).map(record => [
          record.type,
          record.fields.button,
          record.fields.buttons,
        ]),
      ).toEqual([
        ['pointerdown', 0, 1],
        ['pointermove', 2, 3],
        ['pointermove', 0, 2],
        ['click', 0, 2],
        ['pointerup', 2, 0],
      ]);
    });

    it('hovers with no button, reports modifier keys and leaves the surface', () => {
      const {root} = renderTwoBoxes(recorder);
      const mouse = Fantom.createPointer('mouse', {root});

      mouse.setModifierKeys({ctrlKey: true, altKey: true, metaKey: true});
      mouse.moveTo(10, 10);
      const leave = mouse.leave();

      const native = recorder.takeNative();
      const [move] = onlyInput(native);
      const left = native.find(({type}) => type === 'pointerleave');
      expect([move.type, move.fields.button, move.fields.buttons]).toEqual([
        'pointermove',
        -1,
        0,
      ]);
      expect([
        move.fields.ctrlKey,
        move.fields.shiftKey,
        move.fields.altKey,
        move.fields.metaKey,
      ]).toEqual([true, false, true, true]);
      expect(move.fields.pressure).toBe(0);
      expect(left?.target).toBe('A');
      expect(leave?.hitPath).toEqual([]);
    });
  });

  describe('touch', () => {
    it('gives each contact an id and makes the first one down primary', () => {
      const {root} = renderTwoBoxes(recorder);
      const first = Fantom.createPointer('touch', {root});
      const second = Fantom.createPointer('touch', {root});

      first.down(10, 10);
      second.down(150, 10);
      first.up();
      second.moveTo(160, 10);
      second.up();
      first.down(20, 10);
      first.up();

      expect(
        onlyInput(recorder.takeNative()).map(record => [
          record.type,
          record.target,
          record.fields.pointerId,
          record.fields.isPrimary,
        ]),
      ).toEqual([
        ['pointerdown', 'A', 2, true],
        ['pointerdown', 'B', 3, false],
        ['pointerup', 'A', 2, true],
        ['click', 'A', 2, false],
        // The second contact was already down, so it is not promoted.
        ['pointermove', 'B', 3, false],
        ['pointerup', 'B', 3, false],
        // The identifier of a lifted contact is used again.
        ['pointerdown', 'A', 2, true],
        ['pointerup', 'A', 2, true],
        ['click', 'A', 2, false],
      ]);
    });

    it('reports the contact size and the pressure', () => {
      const {root} = renderTwoBoxes(recorder);
      const touch = Fantom.createPointer('touch', {root});

      touch.down(10, 10, {width: 24, height: 30, pressure: 0.25});
      touch.moveTo(12, 10, {width: 26, pressure: 0.75});
      touch.up();

      expect(
        onlyInput(recorder.takeNative())
          .filter(record => record.type !== 'click')
          .map(record => [
            record.type,
            record.fields.width,
            record.fields.height,
            record.fields.pressure,
            record.fields.button,
            record.fields.buttons,
          ]),
      ).toEqual([
        ['pointerdown', 24, 30, 0.25, 0, 1],
        ['pointermove', 26, 30, 0.75, -1, 1],
        // Nothing is in contact any more.
        ['pointerup', 1, 1, 0, 0, 0],
      ]);
    });

    it('is cancelled by the operating system', () => {
      const {root} = renderTwoBoxes(recorder);
      const touch = Fantom.createPointer('touch', {root});

      touch.down(10, 10);
      touch.cancel();

      expect(
        formatNativePointerEvents(onlyInput(recorder.takeNative())),
      ).toEqual(['ui down@A', 'ui cancel@A']);
      expect(touch.buttons).toBe(0);
    });

    it('lets a test choose the pointer id', () => {
      const {root} = renderTwoBoxes(recorder);
      const touch = Fantom.createPointer('touch', {root});

      touch.down(10, 10, {pointerId: 41});
      touch.moveTo(20, 10);
      touch.up();

      // The contact keeps it until it lifts.
      expect(
        onlyInput(recorder.takeNative()).map(record => [
          record.type,
          record.fields.pointerId,
        ]),
      ).toEqual([
        ['pointerdown', 41],
        ['pointermove', 41],
        ['pointerup', 41],
        ['click', 41],
      ]);
      expect(touch.pointerId).toBe(41);
    });

    it('also sends the legacy touch events on request', () => {
      const root = createRoot(100);
      const touches: Array<string> = [];
      const log = (name: string) => () => {
        touches.push(name);
      };
      Fantom.runTask(() => {
        root.render(
          <View
            style={{width: 100, height: 100}}
            onTouchStart={log('touchstart')}
            onTouchMove={log('touchmove')}
            onTouchEnd={log('touchend')}
            {...recorder.props('box', {types: ['pointermove', 'click']})}
          />,
        );
      });
      const touch = Fantom.createPointer('touch', {
        root,
        emitTouchEvents: true,
      });

      touch.down(10, 10);
      touch.moveTo(20, 10);
      touch.up();
      Fantom.runWorkLoop();

      expect(touches).toEqual(['touchstart', 'touchmove', 'touchend']);
      expect(formatPointerEvents(recorder.take())).toEqual([
        'move@box',
        'click@box',
      ]);
    });
  });

  describe('pen', () => {
    it('hovers, touches down and lifts while it stays in range', () => {
      const {root} = renderTwoBoxes(recorder);
      const pen = Fantom.createPointer('pen', {root});

      pen.moveTo(10, 10, {tiltX: 20, tiltY: -30, twist: 90});
      pen.downHere({pressure: 0.75, tangentialPressure: 0.125});
      pen.moveTo(12, 10, {pressure: 0.625, tiltX: 25});
      pen.up();
      pen.moveTo(150, 10);
      pen.leave();

      const native = recorder.takeNative();
      expect(native[native.length - 1].type).toBe('pointerleave');
      expect(
        onlyInput(native)
          .filter(record => record.type !== 'click')
          .map(record => [
            record.type,
            record.target,
            record.fields.pointerType,
            record.fields.button,
            record.fields.buttons,
            record.fields.pressure,
            record.fields.tangentialPressure,
            record.fields.tiltX,
            record.fields.tiltY,
            record.fields.twist,
          ]),
      ).toEqual([
        ['pointermove', 'A', 'pen', -1, 0, 0, 0, 20, -30, 90],
        ['pointerdown', 'A', 'pen', 0, 1, 0.75, 0.125, 20, -30, 90],
        ['pointermove', 'A', 'pen', -1, 1, 0.625, 0.125, 25, -30, 90],
        ['pointerup', 'A', 'pen', 0, 0, 0, 0.125, 25, -30, 90],
        ['pointermove', 'B', 'pen', -1, 0, 0, 0.125, 25, -30, 90],
      ]);
    });

    it('reports the barrel button and the eraser', () => {
      const {root} = renderTwoBoxes(recorder);
      const pen = Fantom.createPointer('pen', {root});
      pen.moveTo(10, 10);
      recorder.takeNative();

      pen.downHere();
      pen.pressBarrelButton();
      pen.releaseBarrelButton();
      pen.up();
      pen.setEraser(true);
      pen.downHere();
      pen.up();

      expect(
        onlyInput(recorder.takeNative())
          .filter(record => record.type !== 'click')
          .map(record => [
            record.type,
            record.fields.button,
            record.fields.buttons,
          ]),
      ).toEqual([
        ['pointerdown', 0, 1],
        ['pointermove', 2, 3],
        ['pointermove', 2, 1],
        ['pointerup', 0, 0],
        ['pointerdown', 5, 32],
        ['pointerup', 5, 0],
      ]);
    });
  });

  describe('coordinates', () => {
    function renderForHitTest(children: React.Node): Fantom.Root {
      const root = createRoot(200);
      Fantom.runTask(() => {
        root.render(
          <View
            style={{width: 200, height: 200}}
            {...recorder.props('container', {types: ['pointermove']})}>
            {children}
          </View>,
        );
      });
      return root;
    }

    function targetAt(root: Fantom.Root, x: number, y: number): string {
      Fantom.createPointer('mouse', {root}).moveTo(x, y);
      Fantom.runWorkLoop();
      const deliveries = recorder.take();
      recorder.takeNative();
      return deliveries[0]?.target ?? 'nothing';
    }

    it('picks the node under the point', () => {
      const root = renderForHitTest(
        <>
          <View
            style={{width: 100, height: 100}}
            {...recorder.props('first', {types: ['pointermove']})}
          />
          <View
            style={{width: 100, height: 100}}
            {...recorder.props('second', {types: ['pointermove']})}
          />
        </>,
      );

      expect(targetAt(root, 50, 50)).toBe('first');
      expect(targetAt(root, 50, 150)).toBe('second');
      expect(targetAt(root, 150, 50)).toBe('container');
    });

    it('follows a transform', () => {
      const root = renderForHitTest(
        <View
          style={{width: 50, height: 50, transform: [{translateX: 100}]}}
          {...recorder.props('moved', {types: ['pointermove']})}
        />,
      );

      expect(targetAt(root, 25, 25)).toBe('container');
      expect(targetAt(root, 125, 25)).toBe('moved');
    });

    it('reaches a child that overflows its parent', () => {
      const root = renderForHitTest(
        <View
          style={{width: 50, height: 50}}
          {...recorder.props('parent', {types: ['pointermove']})}>
          <View
            style={{position: 'absolute', left: 100, width: 50, height: 50}}
            {...recorder.props('overflowing', {types: ['pointermove']})}
          />
        </View>,
      );

      expect(targetAt(root, 125, 25)).toBe('overflowing');
    });

    it('honors the pointerEvents prop', () => {
      const root = renderForHitTest(
        <>
          <View
            pointerEvents="none"
            style={{width: 100, height: 50}}
            {...recorder.props('none', {types: ['pointermove']})}
          />
          <View
            pointerEvents="box-none"
            style={{width: 100, height: 50}}
            {...recorder.props('box-none', {types: ['pointermove']})}>
            <View
              style={{width: 50, height: 50}}
              {...recorder.props('box-none child', {types: ['pointermove']})}
            />
          </View>
          <View
            pointerEvents="box-only"
            style={{width: 100, height: 50}}
            {...recorder.props('box-only', {types: ['pointermove']})}>
            <View
              style={{width: 50, height: 50}}
              {...recorder.props('box-only child', {types: ['pointermove']})}
            />
          </View>
        </>,
      );

      expect(targetAt(root, 25, 25)).toBe('container');
      expect(targetAt(root, 25, 75)).toBe('box-none child');
      expect(targetAt(root, 75, 75)).toBe('container');
      expect(targetAt(root, 25, 125)).toBe('box-only');
    });

    it('picks the node that is stacked on top', () => {
      const root = renderForHitTest(
        <>
          <View
            style={{
              position: 'absolute',
              width: 100,
              height: 100,
              zIndex: 2,
            }}
            {...recorder.props('raised', {types: ['pointermove']})}
          />
          <View
            style={{position: 'absolute', width: 100, height: 100, zIndex: 1}}
            {...recorder.props('later', {types: ['pointermove']})}
          />
        </>,
      );

      expect(targetAt(root, 50, 50)).toBe('raised');
    });

    it('returns the hit path from the target to the root', () => {
      const root = createRoot(100);
      const parent = createRef<HostInstance>();
      const child = createRef<HostInstance>();
      Fantom.runTask(() => {
        root.render(
          <View
            ref={parent}
            collapsable={false}
            style={{width: 100, height: 100}}>
            <View
              ref={child}
              collapsable={false}
              style={{width: 50, height: 50}}
            />
          </View>,
        );
      });
      const touch = Fantom.createPointer('touch', {root});

      const {hitPath} = touch.down(10, 10);

      expect(hitPath).toEqual([
        Fantom.getNativeTag(child),
        Fantom.getNativeTag(parent),
        Number(root.getRootTag()),
      ]);
      expect(Fantom.findHitPathAtPoint(root, 10, 10)).toEqual(hitPath);
      expect(Fantom.findHitPathAtPoint(root, 500, 500)).toEqual([]);
    });

    it('sends input to a named target or along a given hit path', () => {
      const {root, a, b} = renderTwoBoxes(recorder);
      const mouse = Fantom.createPointer('mouse', {root});

      mouse.moveTo(10, 10, {target: b});
      const result = mouse.moveTo(20, 10, {hitPath: [b]});

      expect(
        formatNativePointerEvents(onlyInput(recorder.takeNative())),
      ).toEqual(['ui move@B', 'ui move@B']);
      expect(result.hitPath).toEqual([Fantom.getNativeTag(b)]);
      expect(Fantom.getNativeTag(a)).not.toBe(Fantom.getNativeTag(b));
    });

    it('leaves a view that was flattened away out of the hit path', () => {
      const root = createRoot(200);
      const host = createRef<HostInstance>();
      const inner = createRef<HostInstance>();
      Fantom.runTask(() => {
        root.render(
          <View
            ref={host}
            collapsable={false}
            style={{width: 200, height: 200}}>
            <View style={{width: 150, height: 150}}>
              <View
                ref={inner}
                collapsable={false}
                style={{width: 100, height: 100}}
              />
            </View>
          </View>,
        );
      });

      // The view between `host` and `inner` only lays out its child, so the
      // platform has no view for it.
      expect(Fantom.findHitPathAtPoint(root, 50, 50)).toEqual([
        Fantom.getNativeTag(inner),
        Fantom.getNativeTag(host),
        Number(root.getRootTag()),
      ]);
      expect(Fantom.findHitPathAtPoint(root, 120, 120)).toEqual([
        Fantom.getNativeTag(host),
        Number(root.getRootTag()),
      ]);
    });

    it('finds the topmost of the views that a platform has', () => {
      const root = createRoot(200);
      const refs = {
        host: createRef<HostInstance>(),
        above: createRef<HostInstance>(),
        turned: createRef<HostInstance>(),
        boxNone: createRef<HostInstance>(),
        inner: createRef<HostInstance>(),
        below: createRef<HostInstance>(),
      };
      const at = (left: number, top: number, size: number) => ({
        position: 'absolute' as const,
        left,
        top,
        width: size,
        height: size,
      });
      Fantom.runTask(() => {
        root.render(
          <View ref={refs.host} collapsable={false} style={at(0, 0, 200)}>
            <View
              ref={refs.above}
              collapsable={false}
              style={[at(0, 0, 50), {zIndex: 1}]}
            />
            <View ref={refs.below} collapsable={false} style={at(0, 0, 80)} />
            <View
              ref={refs.turned}
              collapsable={false}
              style={[at(100, 0, 100), {transform: [{rotate: '45deg'}]}]}
            />
            <View
              ref={refs.boxNone}
              collapsable={false}
              pointerEvents="box-none"
              style={at(0, 0, 200)}>
              <View style={at(0, 0, 200)} />
              <View
                ref={refs.inner}
                collapsable={false}
                style={at(0, 150, 50)}
              />
            </View>
          </View>,
        );
      });
      const find = (x: number, y: number) => {
        const [target] = Fantom.findHitPathAtPoint(root, x, y);
        return Object.keys(refs).find(
          name => Fantom.getNativeTag(refs[name]) === target,
        );
      };

      expect(find(10, 10)).toBe('above');
      expect(find(60, 10)).toBe('below');
      // The right and the bottom edge are not a part of a view.
      expect(find(50, 10)).toBe('below');
      expect(find(80, 10)).toBe('host');
      expect(find(200, 10)).toBe(undefined);
      expect(find(150, 50)).toBe('turned');
      expect(find(105, 5)).toBe('host');
      // The first child of `boxNone` has no view, and `boxNone` lets a pointer
      // through.
      expect(find(10, 120)).toBe('host');
      expect(find(10, 160)).toBe('inner');
    });

    it('keeps a pressed pointer on the root when it is outside of every view', () => {
      const {root} = renderTwoBoxes(recorder);
      const mouse = Fantom.createPointer('mouse', {root});

      mouse.moveTo(10, 10);
      mouse.press();
      const outside = mouse.moveTo(500, 500);

      expect(outside.hitPath).toEqual([Number(root.getRootTag())]);
    });
  });

  describe('mounting', () => {
    function renderParent(
      root: Fantom.Root,
      parent: Ref,
      child: Ref,
      options: {withChild: boolean, onMove?: () => void},
    ): void {
      root.render(
        <View
          ref={parent}
          style={{width: 200, height: 200}}
          {...recorder.props('parent', {
            types: ['pointermove'],
            onEvent: options.onMove,
          })}>
          {options.withChild ? (
            <View
              ref={child}
              style={{width: 100, height: 100}}
              {...recorder.props('child', {types: ['pointermove']})}
            />
          ) : null}
        </View>,
      );
    }

    it('keeps the mounted tree while mounting is paused', () => {
      const root = createRoot(200);
      const parent = createRef<HostInstance>();
      const child = createRef<HostInstance>();
      Fantom.runTask(() => {
        renderParent(root, parent, child, {withChild: true});
      });
      const mountedChild = child.current;
      const childTag = Fantom.getNativeTag(child);
      const parentTag = Fantom.getNativeTag(parent);
      const rootTag = Number(root.getRootTag());
      const mouse = Fantom.createPointer('mouse', {root});

      Fantom.pauseMounting(root);
      Fantom.runTask(() => {
        renderParent(root, parent, child, {withChild: false});
      });

      // JavaScript has the new tree.
      expect(child.current).toBe(null);
      expect(mountedChild?.isConnected).toBe(false);
      // The UI thread has the old one: it shows the child and input hits it.
      expect(root.getRenderedOutput({props: []}).toJSX()).toEqual(
        <rn-view>
          <rn-view />
        </rn-view>,
      );
      expect(mouse.moveTo(50, 50).hitPath).toEqual([
        childTag,
        parentTag,
        rootTag,
      ]);

      Fantom.resumeMounting(root);

      expect(root.getRenderedOutput({props: []}).toJSX()).toEqual(<rn-view />);
      expect(mouse.moveTo(50, 50).hitPath).toEqual([parentTag, rootTag]);
    });

    it('commits what a listener rendered after every queued event was delivered', () => {
      const root = createRoot(200);
      const parent = createRef<HostInstance>();
      const child = createRef<HostInstance>();
      const connected: Array<boolean> = [];
      let mountedChild: ?HostInstance = null;
      const onMove = () => {
        connected.push(mountedChild?.isConnected === true);
        renderParent(root, parent, child, {withChild: false, onMove});
        connected.push(mountedChild?.isConnected === true);
      };
      Fantom.runTask(() => {
        renderParent(root, parent, child, {withChild: true, onMove});
      });
      mountedChild = child.current;
      const mouse = Fantom.createPointer('mouse', {root});

      // Two events are queued before JavaScript runs.
      mouse.moveTo(150, 150);
      mouse.press();
      mouse.moveTo(160, 150);
      Fantom.runWorkLoop();

      // The listener of the first one removes the child. It is still there
      // while the listener of the second one runs.
      expect(connected).toEqual([true, true, true, true]);
      expect(mountedChild?.isConnected).toBe(false);
    });
  });

  describe('native scrolling', () => {
    function renderScrollView(): {root: Fantom.Root, scrollView: Ref} {
      const root = createRoot(100);
      const scrollView = createRef<HostInstance>();
      Fantom.runTask(() => {
        root.render(
          <ScrollView ref={scrollView} style={{width: 100, height: 100}}>
            <View
              style={{width: 100, height: 400}}
              {...recorder.props('content')}
            />
          </ScrollView>,
        );
      });
      return {root, scrollView};
    }

    it('takes a touch over once it drags past the touch slop', () => {
      const {root, scrollView} = renderScrollView();
      const touch = Fantom.createPointer('touch', {
        root,
        nativeScrollViews: [{node: scrollView, axis: 'y'}],
      });

      const down = touch.down(50, 80);
      const withinSlop = touch.moveTo(50, 75);
      const pastSlop = touch.moveTo(50, 40);
      const scrolling = touch.moveTo(50, 20);
      touch.up();

      expect([
        down.nativeScroll,
        withinSlop.nativeScroll,
        pastSlop.nativeScroll,
        scrolling.nativeScroll,
      ]).toEqual(['none', 'none', 'grabbed', 'grabbed']);
      expect(pastSlop.sample).toBe('cancel');
      expect(
        onlyInput(recorder.takeNative())
          .map(record => record.type)
          .filter(type => type !== 'pointermove'),
      ).toEqual(['pointerdown', 'pointercancel']);

      Fantom.runWorkLoop();
      // $FlowExpectedError[prop-missing]
      expect(scrollView.current?.scrollTop).toBe(60);
    });

    it('scrolls on from where the scroll view was', () => {
      const {root, scrollView} = renderScrollView();
      const touch = Fantom.createPointer('touch', {
        root,
        nativeScrollViews: [{node: scrollView, axis: 'y'}],
      });

      touch.down(50, 80);
      touch.moveTo(50, 20);
      touch.up();
      Fantom.runWorkLoop();
      touch.down(50, 80);
      touch.moveTo(50, 60);
      touch.up();
      Fantom.runWorkLoop();

      // $FlowExpectedError[prop-missing]
      expect(scrollView.current?.scrollTop).toBe(80);
    });

    it('leaves a touch that drags across the scroll axis alone', () => {
      const {root, scrollView} = renderScrollView();
      const touch = Fantom.createPointer('touch', {
        root,
        nativeScrollViews: [{node: scrollView, axis: 'y'}],
      });

      touch.down(50, 50);
      const sideways = touch.moveTo(90, 50);
      touch.up();

      expect(sideways.nativeScroll).toBe('none');
      expect(
        onlyInput(recorder.takeNative()).map(record => record.type),
      ).toEqual(['pointerdown', 'pointermove', 'pointerup']);
    });
  });
});
