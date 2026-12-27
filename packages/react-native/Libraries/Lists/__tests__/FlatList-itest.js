/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @fantom_flags enableDirectSubtreeMutations:*
 * @flow strict-local
 * @format
 */

import '@react-native/fantom/src/setUpDefaultReactNativeEnvironment';
import type {FlatListProps, ViewStyle} from 'react-native';

import isUnreachable from '../../../src/private/__tests__/utilities/isUnreachable';
import * as Fantom from '@react-native/fantom';
import nullthrows from 'nullthrows';
import * as React from 'react';
import {createRef, useEffect, useImperativeHandle, useState} from 'react';
import {FlatList, I18nManager, StyleSheet, Text, View} from 'react-native';

function testPropPropagatedToMountingLayer<TValue>({
  propName,
  value,
  defaultValue,
  renderChildrenForValue,
}: Readonly<{
  propName: string,
  value: TValue,
  defaultValue: TValue,
  renderChildrenForValue?: () => React.Node,
}>) {
  describe(propName, () => {
    it('is propagated to the mounting layer', () => {
      const root = Fantom.createRoot();
      const props: FlatListProps<Readonly<{}>> = {
        // $FlowFixMe[incompatible-type]
        [propName]: value,
      };
      Fantom.runTask(() => {
        root.render(<FlatList data={null} {...props} />);
      });

      expect(root.getRenderedOutput({props: [propName]}).toJSX()).toEqual(
        <rn-scrollView
          {...{
            // $FlowFixMe[incompatible-type] jsx_intrinsic_elements rollout
            [propName]: JSON.stringify(value),
          }}>
          {renderChildrenForValue != null ? (
            renderChildrenForValue()
          ) : (
            <rn-view />
          )}
        </rn-scrollView>,
      );
    });

    it(`default value is ${JSON.stringify(defaultValue) ?? 'null'}`, () => {
      const root = Fantom.createRoot();
      const props: FlatListProps<Readonly<{}>> = {
        // $FlowFixMe[incompatible-type]
        [propName]: defaultValue,
      };
      Fantom.runTask(() => {
        root.render(<FlatList data={null} {...props} />);
      });

      expect(root.getRenderedOutput({props: [propName]}).toJSX()).toEqual(
        <rn-scrollView>
          <rn-view />
        </rn-scrollView>,
      );
    });
  });
}

type Tile = {key: string, title: string};

function createTiles(count: number): Array<Tile> {
  return Array.from({length: count}, (_, i) => ({
    key: String(i),
    title: String(i),
  }));
}

function renderTile({item}: {item: Tile, ...}): React.Node {
  return <Text style={styles.tile}>{item.title}</Text>;
}

function renderGrid(
  root: Fantom.Root,
  {
    numColumns = 3,
    renderItem = renderTile,
    ...props
  }: Partial<FlatListProps<Tile>>,
): void {
  Fantom.runTask(() => {
    root.render(
      <FlatList
        {...props}
        key={numColumns}
        numColumns={numColumns}
        columnWrapperStyle={styles.row}
        renderItem={renderItem}
      />,
    );
  });
}

// The titles of the tiles that `renderGrid` rendered, by row.
function getRows(root: Fantom.Root): Array<Array<string>> {
  const [content] = root.getRenderedOutput({props: []}).toJSONObject().children;
  const rows = [];
  for (const row of typeof content === 'object' ? content.children : []) {
    if (typeof row === 'object' && row.children.length > 0) {
      rows.push(
        row.children.map(tile =>
          typeof tile === 'object' ? tile.children.join('') : tile,
        ),
      );
    }
  }
  return rows;
}

const styles = StyleSheet.create({
  // Keeps the view of a row from being flattened.
  row: {overflow: 'hidden'},
  tile: {height: 100},
});

type ResizableViewInstance = Readonly<{setHeight: (height: number) => void}>;

// Changes its height without a render of its parent.
component ResizableView(ref: React.RefSetter<ResizableViewInstance>) {
  const [height, setHeight] = useState(100);
  useImperativeHandle(ref, () => ({setHeight}), []);
  return <View style={{height}} />;
}

describe('<FlatList>', () => {
  describe('props', () => {
    describe('inverted', () => {
      it('changes prop isInvertedVirtualizedList which gets propagated to mounting layer', () => {
        const root = Fantom.createRoot();
        Fantom.runTask(() => {
          root.render(<FlatList data={null} inverted={true} />);
        });

        expect(
          root
            .getRenderedOutput({
              props: ['inverted', 'isInvertedVirtualizedList'],
            })
            .toJSX(),
        ).toEqual(
          <rn-scrollView isInvertedVirtualizedList="true">
            <rn-view />
          </rn-scrollView>,
        );
      });

      it('default value is false', () => {
        const root = Fantom.createRoot();
        Fantom.runTask(() => {
          root.render(<FlatList data={null} inverted={false} />);
        });

        expect(
          root
            .getRenderedOutput({
              props: ['inverted', 'isInvertedVirtualizedList'],
            })
            .toJSX(),
        ).toEqual(
          <rn-scrollView>
            <rn-view />
          </rn-scrollView>,
        );
      });
    });

    describe('props inherited from ScrollView', () => {
      testPropPropagatedToMountingLayer<boolean>({
        propName: 'disableIntervalMomentum',
        value: true,
        defaultValue: false,
      });

      testPropPropagatedToMountingLayer<boolean>({
        propName: 'horizontal',
        value: true,
        defaultValue: false,
        renderChildrenForValue: () => <rn-androidHorizontalScrollContentView />,
      });

      testPropPropagatedToMountingLayer<boolean>({
        propName: 'scrollEnabled',
        value: false,
        defaultValue: true,
      });

      testPropPropagatedToMountingLayer<boolean>({
        propName: 'pagingEnabled',
        value: true,
        defaultValue: false,
      });

      testPropPropagatedToMountingLayer<boolean>({
        propName: 'showsVerticalScrollIndicator',
        value: false,
        defaultValue: true,
      });

      testPropPropagatedToMountingLayer<boolean>({
        propName: 'snapToStart',
        value: false,
        defaultValue: true,
      });

      testPropPropagatedToMountingLayer<boolean>({
        propName: 'snapToEnd',
        value: false,
        defaultValue: true,
      });
    });

    describe('ListHeaderComponent', () => {
      it('renders a header before list items', () => {
        const root = Fantom.createRoot();
        Fantom.runTask(() => {
          root.render(
            <FlatList
              data={[{key: 'item1', title: 'Item 1'}]}
              renderItem={({item}) => <Text>{item.title}</Text>}
              ListHeaderComponent={() => <Text>Header</Text>}
            />,
          );
        });

        expect(root.getRenderedOutput({props: []}).toJSX()).toEqual(
          <rn-scrollView>
            <rn-view>
              <rn-view key="0">
                <rn-paragraph>Header</rn-paragraph>
              </rn-view>
              <rn-paragraph key="1">Item 1</rn-paragraph>
            </rn-view>
          </rn-scrollView>,
        );
      });
    });

    describe('ListFooterComponent', () => {
      it('renders a footer after list items', () => {
        const root = Fantom.createRoot();
        Fantom.runTask(() => {
          root.render(
            <FlatList
              data={[{key: 'item1', title: 'Item 1'}]}
              renderItem={({item}) => <Text>{item.title}</Text>}
              ListFooterComponent={() => <Text>Footer</Text>}
            />,
          );
        });

        expect(root.getRenderedOutput({props: []}).toJSX()).toEqual(
          <rn-scrollView>
            <rn-view>
              <rn-paragraph key="0">Item 1</rn-paragraph>
              <rn-paragraph key="1">Footer</rn-paragraph>
            </rn-view>
          </rn-scrollView>,
        );
      });
    });

    describe('ListEmptyComponent', () => {
      describe('when data is empty', () => {
        it('renders the empty component', () => {
          const root = Fantom.createRoot();
          Fantom.runTask(() => {
            root.render(
              <FlatList
                data={[]}
                renderItem={({item}) => <Text>should not render</Text>}
                ListEmptyComponent={() => <Text>No items</Text>}
              />,
            );
          });

          expect(root.getRenderedOutput({props: []}).toJSX()).toEqual(
            <rn-scrollView>
              <rn-view>
                <rn-paragraph>No items</rn-paragraph>
              </rn-view>
            </rn-scrollView>,
          );
        });
      });

      describe('when data has items', () => {
        it('does not render the empty component', () => {
          const root = Fantom.createRoot();
          Fantom.runTask(() => {
            root.render(
              <FlatList
                data={[{key: 'item1', title: 'Item 1'}]}
                renderItem={({item}) => <Text>{item.title}</Text>}
                ListEmptyComponent={() => <Text>No items</Text>}
              />,
            );
          });

          expect(root.getRenderedOutput({props: []}).toJSX()).toEqual(
            <rn-scrollView>
              <rn-view>
                <rn-paragraph>Item 1</rn-paragraph>
              </rn-view>
            </rn-scrollView>,
          );
        });
      });
    });

    describe('numColumns', () => {
      it('lays out items in a grid when numColumns > 1', () => {
        const root = Fantom.createRoot({
          viewportWidth: 400,
          viewportHeight: 600,
        });
        Fantom.runTask(() => {
          root.render(
            <FlatList
              data={[{key: '1'}, {key: '2'}, {key: '3'}]}
              numColumns={2}
              renderItem={() => (
                <View style={{height: 50, flex: 1}} collapsable={false} />
              )}
            />,
          );
        });

        // Items 1 and 2 share the first row (each 200px wide),
        // item 3 is alone on the second row (full 400px width).
        expect(
          root
            .getRenderedOutput({
              includeLayoutMetrics: true,
              props: ['layoutMetrics-frame'],
            })
            .toJSX(),
        ).toEqual(
          <rn-scrollView layoutMetrics-frame="{x:0,y:0,width:400,height:600}">
            <rn-view layoutMetrics-frame="{x:0,y:0,width:400,height:100}">
              <rn-view
                key="0"
                layoutMetrics-frame="{x:0,y:0,width:200,height:50}"
              />
              <rn-view
                key="1"
                layoutMetrics-frame="{x:200,y:0,width:200,height:50}"
              />
              <rn-view
                key="2"
                layoutMetrics-frame="{x:0,y:50,width:400,height:50}"
              />
            </rn-view>
          </rn-scrollView>,
        );
      });

      describe('when the render window moves', () => {
        let timerMock: Fantom.TimerMock | null = null;

        afterEach(() => {
          const timers = timerMock;
          timerMock = null;
          timers?.uninstall();
        });

        function renderScrollableGrid({
          data = createTiles(90),
          ...props
        }: Partial<FlatListProps<Tile>>): {
          root: Fantom.Root,
          scrollTo: (y: number) => void,
        } {
          const timers = Fantom.installTimerMock();
          timerMock = timers;
          const root = Fantom.createRoot({
            viewportWidth: 400,
            viewportHeight: 200,
          });
          const flatListRef = createRef<FlatList<Tile>>();
          renderGrid(root, {
            ...props,
            data,
            ref: flatListRef,
          });
          const scrollView = nullthrows(
            nullthrows(flatListRef.current).getNativeScrollRef(),
          );
          return {
            root,
            scrollTo: y => {
              Fantom.scrollTo(scrollView, {x: 0, y, zoomScale: 1});
              timers.advanceTimersByTime(50);
            },
          };
        }

        it('renders each item once', () => {
          const renderCounts = new Map<string, number>();
          const {scrollTo} = renderScrollableGrid({
            renderItem: info => {
              const {key} = info.item;
              renderCounts.set(key, (renderCounts.get(key) ?? 0) + 1);
              return renderTile(info);
            },
          });

          for (let y = 0; y <= 2800; y += 200) {
            scrollTo(y);
          }

          expect(renderCounts.size).toBe(90);
          expect(Math.max(...renderCounts.values())).toBe(1);
        });

        it('renders an item that was replaced in the same array', () => {
          const data = createTiles(90);
          const {root, scrollTo} = renderScrollableGrid({data});
          scrollTo(200);
          expect(getRows(root)[4]).toEqual(['12', '13', '14']);

          data[13] = {key: '13', title: 'replaced'};
          scrollTo(600);

          expect(getRows(root)[4]).toEqual(['12', 'replaced', '14']);
        });

        it('keeps the order of items when a cell changes the array it gets', () => {
          const {root, scrollTo} = renderScrollableGrid({
            CellRendererComponent: ({cellKey, index, item, ...props}) => {
              item.reverse();
              return <View {...props} />;
            },
          });
          scrollTo(200);
          scrollTo(600);

          expect(getRows(root)[4]).toEqual(['12', '13', '14']);
        });

        it('does not keep the array of a row that is no longer mounted', () => {
          let weakRef: ?WeakRef<ReadonlyArray<Tile>>;
          const {root, scrollTo} = renderScrollableGrid({
            windowSize: 5,
            CellRendererComponent: ({cellKey, index, item, ...props}) => {
              if (index === 12) {
                weakRef = new WeakRef(item);
              }
              return <View {...props} />;
            },
          });
          scrollTo(1000);
          expect(getRows(root)).toContainEqual(['36', '37', '38']);
          expect(isUnreachable(nullthrows(weakRef))).toBe(false);

          for (let y = 1200; y <= 2800; y += 200) {
            scrollTo(y);
          }

          expect(getRows(root)).not.toContainEqual(['36', '37', '38']);
          expect(isUnreachable(nullthrows(weakRef))).toBe(true);
        });
      });

      [false, true].forEach(strictMode => {
        describe(`when strictMode is ${String(strictMode)}`, () => {
          it('renders the rows of new data', () => {
            const root = Fantom.createRoot();
            const [a, b, c, d, e, f, g] = createTiles(7);

            renderGrid(root, {strictMode, data: [a, b, c, d]});
            expect(getRows(root)).toEqual([['0', '1', '2'], ['3']]);

            // Appended items, the first of them in a row that wasn't full.
            renderGrid(root, {strictMode, data: [a, b, c, d, e, f, g]});
            expect(getRows(root)).toEqual([
              ['0', '1', '2'],
              ['3', '4', '5'],
              ['6'],
            ]);

            // Removed, moved and repeated items.
            renderGrid(root, {strictMode, data: [a, c, b, g, a, a]});
            expect(getRows(root)).toEqual([
              ['0', '2', '1'],
              ['6', '0', '0'],
            ]);

            // An inserted item and one that was replaced.
            renderGrid(root, {
              strictMode,
              data: [g, a, {...c, title: 'new'}, b],
            });
            expect(getRows(root)).toEqual([['6', '0', 'new'], ['1']]);

            renderGrid(root, {strictMode, data: []});
            expect(getRows(root)).toEqual([]);

            const arrayLike = Object.freeze({
              length: 4,
              0: a,
              1: b,
              2: c,
              3: d,
            });
            // $FlowFixMe[incompatible-type] - array-like (non-array) data is supported at runtime
            renderGrid(root, {strictMode, data: arrayLike});
            expect(getRows(root)).toEqual([['0', '1', '2'], ['3']]);

            // Another number of columns needs another key.
            renderGrid(root, {strictMode, data: [a, b, c, d], numColumns: 2});
            expect(getRows(root)).toEqual([
              ['0', '1'],
              ['2', '3'],
            ]);
          });

          it('renders all items again for new extraData or a new renderItem', () => {
            const root = Fantom.createRoot();
            const data = createTiles(4);
            let suffix = 'a';
            const renderItem = ({item}: {item: Tile, ...}) => (
              <Text>{item.title + suffix}</Text>
            );
            renderGrid(root, {strictMode, data, renderItem, extraData: 1});
            expect(getRows(root)).toEqual([['0a', '1a', '2a'], ['3a']]);

            suffix = 'b';
            renderGrid(root, {strictMode, data, renderItem, extraData: 2});
            expect(getRows(root)).toEqual([['0b', '1b', '2b'], ['3b']]);

            suffix = 'c';
            renderGrid(root, {
              strictMode,
              data,
              renderItem: info => renderItem(info),
              extraData: 2,
            });
            expect(getRows(root)).toEqual([['0c', '1c', '2c'], ['3c']]);
          });
        });
      });

      it('renders all items again for any new prop when strictMode is false', () => {
        const root = Fantom.createRoot();
        const data = createTiles(4);
        const renderItem = jest.fn(renderTile);
        renderGrid(root, {data, renderItem});
        expect(renderItem).toHaveBeenCalledTimes(4);

        renderGrid(root, {data, renderItem, onScroll: () => {}});
        expect(renderItem).toHaveBeenCalledTimes(8);
      });

      it('renders only changed rows again when strictMode is true', () => {
        const root = Fantom.createRoot();
        const tiles = createTiles(9);
        const renderItem = jest.fn(renderTile);
        const getRenderedItems = (data: ReadonlyArray<Tile>): Array<string> => {
          renderItem.mockClear();
          renderGrid(root, {strictMode: true, data, renderItem});
          return renderItem.mock.calls.map(([{item}]) => item.title);
        };
        getRenderedItems(tiles.slice(0, 7));

        expect(getRenderedItems(tiles)).toEqual(['6', '7', '8']);
        expect(
          getRenderedItems(
            tiles.map(tile =>
              tile.key === '4' ? {...tile, title: 'new'} : tile,
            ),
          ),
        ).toEqual(['3', 'new', '5']);
      });

      it('supports items that are not objects', () => {
        const root = Fantom.createRoot();
        const renderNumbers = (data: ReadonlyArray<?number>) => {
          Fantom.runTask(() => {
            root.render(
              <FlatList
                data={data}
                numColumns={3}
                columnWrapperStyle={styles.row}
                renderItem={({item}) => (
                  <Text>{Object.is(item, -0) ? '-0' : String(item)}</Text>
                )}
              />,
            );
          });
          return getRows(root);
        };
        expect(renderNumbers([NaN, NaN, null, 0, 1, undefined])).toEqual([
          ['NaN', 'NaN', 'null'],
          ['0', '1', 'undefined'],
        ]);

        expect(renderNumbers([NaN, NaN, null, -0, 1, undefined])).toEqual([
          ['NaN', 'NaN', 'null'],
          ['-0', '1', 'undefined'],
        ]);
      });

      it('reports single items to onViewableItemsChanged', () => {
        const root = Fantom.createRoot({
          viewportWidth: 400,
          viewportHeight: 200,
        });
        const onViewableItemsChanged = jest.fn();
        const flatListRef = createRef<FlatList<Tile>>();
        const data = createTiles(30);
        renderGrid(root, {
          ref: flatListRef,
          data,
          getItemLayout: (_data, index) => ({
            length: 100,
            offset: 100 * index,
            index,
          }),
          onViewableItemsChanged,
        });
        data[4] = {key: '4', title: 'replaced'};

        Fantom.scrollTo(
          nullthrows(nullthrows(flatListRef.current).getNativeScrollRef()),
          {x: 0, y: 100, zoomScale: 1},
        );

        const {viewableItems} = onViewableItemsChanged.mock.lastCall[0];
        expect(
          viewableItems.map(({index, item}) => [index, item.title]),
        ).toEqual([
          [3, '3'],
          [4, 'replaced'],
          [5, '5'],
          [6, '6'],
          [7, '7'],
          [8, '8'],
        ]);
      });
    });

    describe('ItemSeparatorComponent', () => {
      it('renders separators between items', () => {
        const root = Fantom.createRoot();
        Fantom.runTask(() => {
          root.render(
            <FlatList
              data={[
                {key: '1', title: 'First'},
                {key: '2', title: 'Second'},
                {key: '3', title: 'Third'},
              ]}
              renderItem={({item}) => <Text>{item.title}</Text>}
              ItemSeparatorComponent={() => <View testID="separator" />}
            />,
          );
        });

        expect(root.getRenderedOutput({props: []}).toJSX()).toEqual(
          <rn-scrollView>
            <rn-view>
              <rn-paragraph key="0">First</rn-paragraph>
              <rn-view key="1" />
              <rn-paragraph key="2">Second</rn-paragraph>
              <rn-view key="3" />
              <rn-paragraph key="4">Third</rn-paragraph>
            </rn-view>
          </rn-scrollView>,
        );
      });
    });

    describe('keyExtractor', () => {
      it('uses custom keyExtractor for item keys', () => {
        const root = Fantom.createRoot();
        Fantom.runTask(() => {
          root.render(
            <FlatList
              data={[
                {id: 'custom-1', title: 'Item 1'},
                {id: 'custom-2', title: 'Item 2'},
              ]}
              renderItem={({item}) => <Text>{item.title}</Text>}
              keyExtractor={(item: {id: string, title: string}) => item.id}
            />,
          );
        });

        expect(root.getRenderedOutput({props: []}).toJSX()).toEqual(
          <rn-scrollView>
            <rn-view>
              <rn-paragraph key="0">Item 1</rn-paragraph>
              <rn-paragraph key="1">Item 2</rn-paragraph>
            </rn-view>
          </rn-scrollView>,
        );
      });
    });

    describe('getItemLayout', () => {
      it('uses getItemLayout to determine item positions', () => {
        const root = Fantom.createRoot({
          viewportWidth: 400,
          viewportHeight: 600,
        });
        Fantom.runTask(() => {
          root.render(
            <FlatList
              data={[{key: '1'}, {key: '2'}]}
              renderItem={() => (
                <View style={{height: 50}} collapsable={false} />
              )}
              getItemLayout={(
                _data: ?Readonly<$ArrayLike<{key: string}>>,
                index: number,
              ) => ({
                length: 50,
                offset: 50 * index,
                index,
              })}
            />,
          );
        });

        expect(
          root
            .getRenderedOutput({
              includeLayoutMetrics: true,
              props: ['layoutMetrics-frame'],
            })
            .toJSX(),
        ).toEqual(
          <rn-scrollView layoutMetrics-frame="{x:0,y:0,width:400,height:600}">
            <rn-view layoutMetrics-frame="{x:0,y:0,width:400,height:100}">
              <rn-view
                key="0"
                layoutMetrics-frame="{x:0,y:0,width:400,height:50}"
              />
              <rn-view
                key="1"
                layoutMetrics-frame="{x:0,y:50,width:400,height:50}"
              />
            </rn-view>
          </rn-scrollView>,
        );
      });

      describe('when it is not provided', () => {
        // Every row is measured once. Then the rows between the ones that
        // initialNumToRender keeps and the render window unmount, and so do the
        // rows after the window. A spacer takes the place of both.
        const HEADER_HEIGHT = 100;
        const ROW_HEIGHT = 50;
        const DATA = Array.from({length: 200}, (_, i) => ({key: String(i)}));

        let contentHeight = 0;
        let contentSizeChanges = 0;
        let flatListRef = createRef<FlatList<{key: string}>>();
        let root: Fantom.Root;
        let timers: Fantom.TimerMock;

        function render(
          headerHeight: number,
          firstRowHeight: number,
          initialScrollIndex: ?number,
        ) {
          Fantom.runTask(() => {
            root.render(
              <FlatList
                ref={flatListRef}
                data={DATA}
                extraData={firstRowHeight}
                initialScrollIndex={initialScrollIndex}
                onScrollToIndexFailed={() => {}}
                windowSize={5}
                ListHeaderComponent={<View style={{height: headerHeight}} />}
                renderItem={({index}) => (
                  <View
                    style={{height: index === 0 ? firstRowHeight : ROW_HEIGHT}}
                  />
                )}
                onContentSizeChange={(_, height) => {
                  contentHeight = height;
                  contentSizeChanges++;
                }}
              />,
            );
          });
        }

        // Delivers layout events and runs batched updates until the content size
        // stops changing. Returns whether it did.
        function settle(): boolean {
          let quietSteps = 0;
          for (let step = 0; step < 50 && quietSteps < 5; step++) {
            const changesBefore = contentSizeChanges;
            Fantom.flushAllNativeEvents();
            timers.advanceTimersByTime(100);
            quietSteps =
              contentSizeChanges === changesBefore ? quietSteps + 1 : 0;
          }
          return quietSteps === 5;
        }

        function scrollTo(y: number) {
          const scrollView = nullthrows(
            flatListRef.current,
          ).getNativeScrollRef();
          Fantom.scrollTo(nullthrows(scrollView), {x: 0, y, zoomScale: 1});
          expect(settle()).toBe(true);
        }

        beforeEach(() => {
          contentHeight = 0;
          contentSizeChanges = 0;
          flatListRef = createRef();
          timers = Fantom.installTimerMock();
          root = Fantom.createRoot({viewportWidth: 400, viewportHeight: 500});
        });

        afterEach(() => {
          timers.uninstall();
          root.destroy();
        });

        for (const [change, headerHeight, firstRowHeight, startIndex] of [
          ['the header grows', HEADER_HEIGHT + 40, ROW_HEIGHT, null],
          ['the header shrinks', HEADER_HEIGHT - 40, ROW_HEIGHT, null],
          ['the first row grows', HEADER_HEIGHT, ROW_HEIGHT + 40, null],
          // The first rows are not kept then, so a spacer follows the header.
          [
            'the header of a list with initialScrollIndex grows',
            HEADER_HEIGHT + 40,
            ROW_HEIGHT,
            100,
          ],
        ]) {
          it(`settles at the right content height after ${change}`, () => {
            render(HEADER_HEIGHT, ROW_HEIGHT, startIndex);
            expect(settle()).toBe(true);
            for (let y = 0; y < DATA.length * ROW_HEIGHT; y += 1000) {
              scrollTo(y);
            }
            // The edge of the render window is inside of the part of a row that
            // the change moves.
            scrollTo(5020);

            render(headerHeight, firstRowHeight, startIndex);

            expect(settle()).toBe(true);
            expect(contentHeight).toBe(
              headerHeight + firstRowHeight + (DATA.length - 1) * ROW_HEIGHT,
            );
          });
        }
      });

      describe('when there are spaces between the items', () => {
        let timers: Fantom.TimerMock;

        beforeEach(() => {
          timers = Fantom.installTimerMock();
        });

        afterEach(() => {
          timers.uninstall();
        });

        it('only unmounts the items outside of the window', () => {
          const root = Fantom.createRoot({
            viewportWidth: 400,
            viewportHeight: 480,
          });
          const flatListRef = createRef<FlatList<{key: string}>>();
          const mountedItems = new Set<number>();
          const unmountedItems: Array<number> = [];
          const Item = ({index}: Readonly<{index: number}>) => {
            useEffect(() => {
              mountedItems.add(index);
              return () => {
                mountedItems.delete(index);
                unmountedItems.push(index);
              };
            }, [index]);
            return <View style={{height: 100}} />;
          };
          Fantom.runTask(() => {
            root.render(
              <FlatList
                ref={flatListRef}
                data={Array.from({length: 100}, (_, i) => ({key: String(i)}))}
                renderItem={({index}) => <Item index={index} />}
                ItemSeparatorComponent={() => <View style={{height: 20}} />}
                getItemLayout={(
                  _data: ?Readonly<$ArrayLike<{key: string}>>,
                  index: number,
                ) => ({
                  length: 100,
                  offset: 120 * index,
                  index,
                })}
                initialNumToRender={1}
                windowSize={3}
              />,
            );
          });

          const scrollView = nullthrows(
            nullthrows(flatListRef.current).getNativeScrollRef(),
          );
          const scrollTo = (y: number) => {
            Fantom.scrollTo(scrollView, {x: 0, y, zoomScale: 1});
            for (let i = 0; i < 100 && timers.getPendingTimerCount() > 0; i++) {
              timers.runAllTimers();
            }
          };

          // The viewport and the window around it start and end in an item.
          scrollTo(120 * 40 + 50);
          expect([...mountedItems].sort((a, b) => a - b)).toEqual([
            0, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48,
          ]);
          unmountedItems.length = 0;

          // They start and end between two items.
          scrollTo(120 * 40 + 110);
          expect([...mountedItems].sort((a, b) => a - b)).toEqual([
            0, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49,
          ]);
          expect(unmountedItems).toEqual([36]);
        });
      });
    });

    describe('initialNumToRender', () => {
      it('initially renders limited items then renders more on scroll', () => {
        const root = Fantom.createRoot({
          viewportWidth: 400,
          viewportHeight: 200,
        });
        const flatListRef = createRef<FlatList<{key: string, title: string}>>();
        Fantom.runTask(() => {
          root.render(
            <FlatList
              ref={flatListRef}
              data={[
                {key: '1', title: 'Item 1'},
                {key: '2', title: 'Item 2'},
                {key: '3', title: 'Item 3'},
                {key: '4', title: 'Item 4'},
                {key: '5', title: 'Item 5'},
                {key: '6', title: 'Item 6'},
                {key: '7', title: 'Item 7'},
                {key: '8', title: 'Item 8'},
                {key: '9', title: 'Item 9'},
                {key: '10', title: 'Item 10'},
              ]}
              renderItem={({item}) => <Text>{item.title}</Text>}
              getItemLayout={(
                _data: ?Readonly<$ArrayLike<{key: string, title: string}>>,
                index: number,
              ) => ({
                length: 50,
                offset: 50 * index,
                index,
              })}
              initialNumToRender={2}
            />,
          );
        });

        expect(root.getRenderedOutput({props: []}).toJSX()).toEqual(
          <rn-scrollView>
            <rn-view>
              <rn-paragraph key="0">Item 1</rn-paragraph>
              <rn-paragraph key="1">Item 2</rn-paragraph>
            </rn-view>
          </rn-scrollView>,
        );

        // Scroll down to trigger rendering of additional items.
        const scrollView = nullthrows(
          nullthrows(flatListRef.current).getNativeScrollRef(),
        );
        Fantom.scrollTo(scrollView, {x: 0, y: 100});

        const output = root.getRenderedOutput({props: []}).toJSONObject();
        const innerView = output.children[0];
        expect(typeof innerView).toBe('object');
        if (typeof innerView === 'object') {
          expect(innerView.children.length).toBeGreaterThan(2);
        }
      });
    });

    describe('windowSize', () => {
      const mountedItems = new Set<number>();
      let timers: Fantom.TimerMock;

      function Item({
        index,
        style,
      }: Readonly<{index: number, style: ViewStyle}>) {
        useEffect(() => {
          mountedItems.add(index);
          return () => {
            mountedItems.delete(index);
          };
        }, [index]);
        return <View style={style} />;
      }

      function renderAllBatches() {
        for (let i = 0; i < 100 && timers.getPendingTimerCount() > 0; i++) {
          timers.runAllTimers();
        }
      }

      beforeEach(() => {
        mountedItems.clear();
        timers = Fantom.installTimerMock();
      });

      afterEach(() => {
        timers.uninstall();
        jest.restoreAllMocks();
      });

      for (const isRTL of [false, true]) {
        it(`unmounts the pages outside of the window when isRTL is ${String(isRTL)}`, () => {
          jest.replaceProperty(I18nManager, 'isRTL', isRTL);
          // This width has no exact number. Native layout rounds it and the
          // positions of the pages, which leaves tiny holes between them.
          const pageWidth = 1080 / 2.75;
          const pageCount = 20;
          const root = Fantom.createRoot({
            devicePixelRatio: 2.75,
            viewportHeight: 400,
            viewportWidth: pageWidth,
          });
          const flatListRef = createRef<FlatList<{key: string}>>();
          let contentWidth = 0;
          Fantom.runTask(() => {
            root.render(
              <View style={{direction: isRTL ? 'rtl' : 'ltr', flex: 1}}>
                <FlatList
                  ref={flatListRef}
                  data={Array.from({length: pageCount}, (_, i) => ({
                    key: String(i),
                  }))}
                  horizontal={true}
                  initialNumToRender={1}
                  onContentSizeChange={width => {
                    contentWidth = width;
                  }}
                  renderItem={({index}) => (
                    <Item index={index} style={{width: pageWidth}} />
                  )}
                  windowSize={3}
                />
              </View>,
            );
          });

          const scrollView = nullthrows(
            nullthrows(flatListRef.current).getNativeScrollRef(),
          );
          const scrollToPage = (page: number) => {
            const offset = page * pageWidth;
            Fantom.scrollTo(scrollView, {
              x: isRTL ? contentWidth - pageWidth - offset : offset,
              y: 0,
              zoomScale: 1,
            });
            renderAllBatches();
          };

          // Measure every page on the way to the last one.
          for (let page = 1; page < pageCount; page++) {
            scrollToPage(page);
          }

          for (let page = pageCount - 2; page > 0; page--) {
            scrollToPage(page);

            // The window has one page on each side of the visible one, and up
            // to one more that only touches it. The first page is always there.
            expect(mountedItems.has(page)).toBe(true);
            expect(
              [...mountedItems].filter(
                index => index > 0 && Math.abs(index - page) > 2,
              ),
            ).toEqual([]);
          }
        });
      }

      it('mounts the items that a growing header moves into the viewport', () => {
        const root = Fantom.createRoot({
          viewportHeight: 400,
          viewportWidth: 400,
        });
        const flatListRef = createRef<FlatList<{key: string}>>();
        const data = Array.from({length: 100}, (_, i) => ({key: String(i)}));
        const render = (headerHeight: number) => {
          Fantom.runTask(() => {
            root.render(
              <FlatList
                ref={flatListRef}
                data={data}
                ListHeaderComponent={<View style={{height: headerHeight}} />}
                initialNumToRender={1}
                renderItem={({index}) => (
                  <Item index={index} style={{height: 100}} />
                )}
                windowSize={1}
              />,
            );
          });
        };

        render(0);
        const scrollView = nullthrows(
          nullthrows(flatListRef.current).getNativeScrollRef(),
        );
        Fantom.scrollTo(scrollView, {x: 0, y: 2000, zoomScale: 1});
        renderAllBatches();
        expect(mountedItems.has(17)).toBe(false);
        expect(mountedItems.has(20)).toBe(true);

        // Only the mounted items get new positions. The space above them is no
        // hole, it belongs to the items 17 to 19.
        render(300);
        Fantom.flushAllNativeEvents();
        renderAllBatches();
        for (const index of [17, 18, 19, 20]) {
          expect(mountedItems.has(index)).toBe(true);
        }
      });
    });

    describe('onEndReached', () => {
      it('calls onEndReached when scrolled near the end', () => {
        const root = Fantom.createRoot({
          viewportWidth: 400,
          viewportHeight: 200,
        });
        const onEndReached = jest.fn();
        const flatListRef = createRef<FlatList<{key: string}>>();
        Fantom.runTask(() => {
          root.render(
            <FlatList
              ref={flatListRef}
              data={Array.from({length: 10}, (_, i) => ({key: String(i)}))}
              renderItem={() => (
                <View style={{height: 100}} collapsable={false} />
              )}
              getItemLayout={(
                _data: ?Readonly<$ArrayLike<{key: string}>>,
                index: number,
              ) => ({
                length: 100,
                offset: 100 * index,
                index,
              })}
              onEndReached={onEndReached}
              onEndReachedThreshold={0.5}
            />,
          );
        });

        const scrollView = nullthrows(
          nullthrows(flatListRef.current).getNativeScrollRef(),
        );

        Fantom.scrollTo(scrollView, {x: 0, y: 800});

        expect(onEndReached).toHaveBeenCalled();
      });
    });

    describe('onViewableItemsChanged', () => {
      it('reports viewable items after scrolling', () => {
        const root = Fantom.createRoot({
          viewportWidth: 400,
          viewportHeight: 200,
        });
        const onViewableItemsChanged = jest.fn();
        const flatListRef = createRef<FlatList<{key: string}>>();
        Fantom.runTask(() => {
          root.render(
            <FlatList
              ref={flatListRef}
              data={Array.from({length: 20}, (_, i) => ({key: String(i)}))}
              renderItem={() => (
                <View style={{height: 100}} collapsable={false} />
              )}
              getItemLayout={(
                _data: ?Readonly<$ArrayLike<{key: string}>>,
                index: number,
              ) => ({
                length: 100,
                offset: 100 * index,
                index,
              })}
              viewabilityConfig={{itemVisiblePercentThreshold: 50}}
              onViewableItemsChanged={onViewableItemsChanged}
              initialNumToRender={4}
              windowSize={5}
            />,
          );
        });

        const scrollView = nullthrows(
          nullthrows(flatListRef.current).getNativeScrollRef(),
        );

        // Scroll so items around index 3 become the viewable window.
        Fantom.scrollTo(scrollView, {x: 0, y: 300});

        expect(onViewableItemsChanged).toHaveBeenCalled();
        const lastCall =
          onViewableItemsChanged.mock.calls[
            onViewableItemsChanged.mock.calls.length - 1
          ][0];
        const viewableKeys = lastCall.viewableItems.map(
          (item: {key: string, ...}) => item.key,
        );
        expect(viewableKeys).toContain('3');
      });

      it('supports viewabilityConfigCallbackPairs', () => {
        const root = Fantom.createRoot({
          viewportWidth: 400,
          viewportHeight: 200,
        });
        const onViewableItemsChanged = jest.fn();
        const flatListRef = createRef<FlatList<{key: string}>>();
        Fantom.runTask(() => {
          root.render(
            <FlatList
              ref={flatListRef}
              data={Array.from({length: 20}, (_, i) => ({key: String(i)}))}
              renderItem={() => (
                <View style={{height: 100}} collapsable={false} />
              )}
              getItemLayout={(
                _data: ?Readonly<$ArrayLike<{key: string}>>,
                index: number,
              ) => ({
                length: 100,
                offset: 100 * index,
                index,
              })}
              viewabilityConfigCallbackPairs={[
                {
                  viewabilityConfig: {viewAreaCoveragePercentThreshold: 50},
                  onViewableItemsChanged,
                },
              ]}
              initialNumToRender={4}
              windowSize={5}
            />,
          );
        });

        const scrollView = nullthrows(
          nullthrows(flatListRef.current).getNativeScrollRef(),
        );

        Fantom.scrollTo(scrollView, {x: 0, y: 300});

        expect(onViewableItemsChanged).toHaveBeenCalled();
        const lastCall =
          onViewableItemsChanged.mock.calls[
            onViewableItemsChanged.mock.calls.length - 1
          ][0];
        expect(lastCall.viewableItems.length).toBeGreaterThan(0);
      });

      describe('when minimumViewTime is set', () => {
        let timerMock: Fantom.TimerMock | null = null;

        afterEach(() => {
          const timers = timerMock;
          timerMock = null;
          timers?.uninstall();
        });

        it('waits for items to be visible long enough before reporting them', () => {
          const root = Fantom.createRoot({
            viewportWidth: 400,
            viewportHeight: 200,
          });
          const onViewableItemsChanged = jest.fn();
          const flatListRef = createRef<FlatList<{key: string}>>();
          const timers = Fantom.installTimerMock();
          timerMock = timers;

          Fantom.runTask(() => {
            root.render(
              <FlatList
                ref={flatListRef}
                data={Array.from({length: 20}, (_, i) => ({key: String(i)}))}
                renderItem={() => (
                  <View style={{height: 100}} collapsable={false} />
                )}
                getItemLayout={(
                  _data: ?Readonly<$ArrayLike<{key: string}>>,
                  index: number,
                ) => ({
                  length: 100,
                  offset: 100 * index,
                  index,
                })}
                viewabilityConfig={{
                  itemVisiblePercentThreshold: 50,
                  minimumViewTime: 200,
                }}
                onViewableItemsChanged={onViewableItemsChanged}
                initialNumToRender={4}
                windowSize={5}
              />,
            );
          });

          const scrollView = nullthrows(
            nullthrows(flatListRef.current).getNativeScrollRef(),
          );
          Fantom.scrollTo(scrollView, {x: 0, y: 300});

          // Items must remain viewable for `minimumViewTime` before being
          // reported, so nothing has fired yet.
          expect(onViewableItemsChanged).not.toHaveBeenCalled();

          timers.advanceTimersByTime(200);

          // The first timer represents an intermediate viewport snapshot and
          // must not publish after the final visible set supersedes it.
          expect(onViewableItemsChanged).not.toHaveBeenCalled();

          timers.advanceTimersByTime(200);

          expect(onViewableItemsChanged).toHaveBeenCalled();
        });
      });

      describe('when waitForInteraction is set', () => {
        it('waits for interaction before reporting items', () => {
          const root = Fantom.createRoot({
            viewportWidth: 400,
            viewportHeight: 200,
          });
          const onViewableItemsChanged = jest.fn();
          const flatListRef = createRef<FlatList<{key: string}>>();
          Fantom.runTask(() => {
            root.render(
              <FlatList
                ref={flatListRef}
                data={Array.from({length: 20}, (_, i) => ({key: String(i)}))}
                renderItem={() => (
                  <View style={{height: 100}} collapsable={false} />
                )}
                getItemLayout={(
                  _data: ?Readonly<$ArrayLike<{key: string}>>,
                  index: number,
                ) => ({
                  length: 100,
                  offset: 100 * index,
                  index,
                })}
                viewabilityConfig={{
                  itemVisiblePercentThreshold: 50,
                  waitForInteraction: true,
                }}
                onViewableItemsChanged={onViewableItemsChanged}
                initialNumToRender={4}
                windowSize={5}
              />,
            );
          });

          // Initially visible items are withheld until the user interacts.
          expect(onViewableItemsChanged).not.toHaveBeenCalled();

          // Signal an interaction (scrolling records this via onScrollBeginDrag; the
          // public method is the deterministic equivalent), then a viewability
          // re-evaluation reports the visible items.
          Fantom.runTask(() => {
            nullthrows(flatListRef.current).recordInteraction();
          });

          const scrollView = nullthrows(
            nullthrows(flatListRef.current).getNativeScrollRef(),
          );
          Fantom.scrollTo(scrollView, {x: 0, y: 100});

          expect(onViewableItemsChanged).toHaveBeenCalled();
        });

        it('reports items at the next layout of any item after a drag starts', () => {
          const root = Fantom.createRoot({
            viewportWidth: 400,
            viewportHeight: 200,
          });
          const onViewableItemsChanged = jest.fn();
          const flatListRef = createRef<FlatList<{key: string}>>();
          const lastItemRef = createRef<ResizableViewInstance>();
          Fantom.runTask(() => {
            root.render(
              <FlatList
                ref={flatListRef}
                data={Array.from({length: 5}, (_, i) => ({key: String(i)}))}
                renderItem={({index}) => (
                  <ResizableView ref={index === 4 ? lastItemRef : null} />
                )}
                viewabilityConfig={{
                  itemVisiblePercentThreshold: 50,
                  waitForInteraction: true,
                }}
                onViewableItemsChanged={onViewableItemsChanged}
              />,
            );
          });
          Fantom.dispatchNativeEvent(
            nullthrows(nullthrows(flatListRef.current).getNativeScrollRef()),
            'scrollBeginDrag',
            {contentOffset: {x: 0, y: 0}},
          );

          // The last item stays below the viewport.
          Fantom.runTask(() => nullthrows(lastItemRef.current).setHeight(200));
          Fantom.flushAllNativeEvents();

          expect(onViewableItemsChanged).toHaveBeenCalledTimes(1);
          expect(
            onViewableItemsChanged.mock.calls[0][0].viewableItems.map(
              (item: {key: string, ...}) => item.key,
            ),
          ).toEqual(['0', '1']);
        });
      });

      describe('when content above the items changes', () => {
        const DATA = Array.from({length: 200}, (_, i) => ({key: String(i)}));

        let flatListRef = createRef<FlatList<{key: string}>>();
        let headerRef = createRef<ResizableViewInstance>();
        let keyExtractor = jest.fn((item: {key: string}) => item.key);
        let root: Fantom.Root;
        let timers: Fantom.TimerMock;
        let viewableKeys: Array<string> = [];

        function setHeaderHeight(height: number) {
          Fantom.runTask(() => nullthrows(headerRef.current).setHeight(height));
          Fantom.flushAllNativeEvents();
        }

        function render(data: Array<{key: string}>) {
          Fantom.runTask(() => {
            root.render(
              <FlatList
                ref={flatListRef}
                data={data}
                initialNumToRender={DATA.length}
                keyExtractor={keyExtractor}
                renderItem={() => <View style={{height: 20}} />}
                ListHeaderComponent={<ResizableView ref={headerRef} />}
                viewabilityConfig={{itemVisiblePercentThreshold: 50}}
                onViewableItemsChanged={({viewableItems}) => {
                  viewableKeys = viewableItems.map(item => item.key);
                }}
              />,
            );
          });
          Fantom.flushAllNativeEvents();
        }

        beforeEach(() => {
          flatListRef = createRef();
          headerRef = createRef();
          keyExtractor = jest.fn(item => item.key);
          viewableKeys = [];
          // The list also looks for viewable items in a timer.
          timers = Fantom.installTimerMock();
          root = Fantom.createRoot({viewportWidth: 400, viewportHeight: 200});
          render(DATA);
          Fantom.scrollTo(
            nullthrows(nullthrows(flatListRef.current).getNativeScrollRef()),
            {x: 0, y: 2005},
          );
        });

        afterEach(() => {
          timers.uninstall();
          root.destroy();
        });

        it('reports the items that move into and out of the viewport', () => {
          expect(viewableKeys).toEqual(
            DATA.slice(95, 105).map(item => item.key),
          );

          setHeaderHeight(200);
          expect(viewableKeys).toEqual(
            DATA.slice(90, 100).map(item => item.key),
          );

          setHeaderHeight(100);
          expect(viewableKeys).toEqual(
            DATA.slice(95, 105).map(item => item.key),
          );
        });

        it('does not look for viewable items after the layout of each item outside of the viewport', () => {
          keyExtractor.mockClear();

          setHeaderHeight(200);

          // It would be more than 20,000 with a search for each item.
          expect(keyExtractor.mock.calls.length).toBeLessThan(5000);
        });

        it('reports the items that an inserted item moves into and out of the viewport', () => {
          render([{key: 'new'}, ...DATA]);
          expect(viewableKeys).toEqual(
            DATA.slice(94, 104).map(item => item.key),
          );

          render(DATA);
          expect(viewableKeys).toEqual(
            DATA.slice(95, 105).map(item => item.key),
          );
        });

        it('does not look for viewable items after the layout of each item that an inserted item moves', () => {
          keyExtractor.mockClear();

          render([{key: 'new'}, ...DATA]);

          // It would be more than 20,000 with a search for each item.
          expect(keyExtractor.mock.calls.length).toBeLessThan(8000);
        });
      });
    });

    describe('extraData', () => {
      it('triggers re-render when extraData changes', () => {
        const root = Fantom.createRoot();
        let suffix = 'v1';
        const renderItem = ({
          item,
        }: {
          item: {key: string, title: string},
          ...
        }) => <Text>{item.title + ' ' + suffix}</Text>;

        Fantom.runTask(() => {
          root.render(
            <FlatList
              data={[{key: '1', title: 'Item'}]}
              renderItem={renderItem}
              extraData={suffix}
            />,
          );
        });

        expect(root.getRenderedOutput({props: []}).toJSX()).toEqual(
          <rn-scrollView>
            <rn-view>
              <rn-paragraph>Item v1</rn-paragraph>
            </rn-view>
          </rn-scrollView>,
        );

        suffix = 'v2';
        Fantom.runTask(() => {
          root.render(
            <FlatList
              data={[{key: '1', title: 'Item'}]}
              renderItem={renderItem}
              extraData={suffix}
            />,
          );
        });

        expect(root.getRenderedOutput({props: []}).toJSX()).toEqual(
          <rn-scrollView>
            <rn-view>
              <rn-paragraph>Item v2</rn-paragraph>
            </rn-view>
          </rn-scrollView>,
        );
      });
    });

    describe('contentContainerStyle', () => {
      it('propagates style to the content container', () => {
        const root = Fantom.createRoot();
        Fantom.runTask(() => {
          root.render(
            <FlatList
              data={[{key: '1', title: 'Item 1'}]}
              renderItem={({item}) => <Text>{item.title}</Text>}
              contentContainerStyle={{backgroundColor: 'red', padding: 10}}
            />,
          );
        });

        expect(
          root.getRenderedOutput({props: ['backgroundColor']}).toJSX(),
        ).toEqual(
          <rn-scrollView>
            <rn-view backgroundColor="rgba(255, 0, 0, 1)">
              <rn-paragraph>Item 1</rn-paragraph>
            </rn-view>
          </rn-scrollView>,
        );
      });
    });

    describe('ListItemComponent', () => {
      it('renders items using ListItemComponent', () => {
        const root = Fantom.createRoot();
        function ListItemComponent({
          item,
        }: {
          item: {key: string, title: string},
          ...
        }) {
          return <Text>{item.title}</Text>;
        }
        Fantom.runTask(() => {
          root.render(
            <FlatList
              data={[
                {key: '1', title: 'Item 1'},
                {key: '2', title: 'Item 2'},
              ]}
              ListItemComponent={ListItemComponent}
            />,
          );
        });

        expect(root.getRenderedOutput({props: []}).toJSX()).toEqual(
          <rn-scrollView>
            <rn-view>
              <rn-paragraph key="0">Item 1</rn-paragraph>
              <rn-paragraph key="1">Item 2</rn-paragraph>
            </rn-view>
          </rn-scrollView>,
        );
      });

      it('renders items using ListItemComponent across multiple columns', () => {
        const root = Fantom.createRoot({
          viewportWidth: 400,
          viewportHeight: 600,
        });
        function ListItemComponent({item}: {item: {key: string}, ...}) {
          return <View style={{height: 50, flex: 1}} collapsable={false} />;
        }
        Fantom.runTask(() => {
          root.render(
            <FlatList
              data={[{key: '1'}, {key: '2'}, {key: '3'}]}
              ListItemComponent={ListItemComponent}
              numColumns={2}
            />,
          );
        });

        // Items 1 and 2 share the first row (each 200px wide),
        // item 3 is alone on the second row (full 400px width).
        expect(
          root
            .getRenderedOutput({
              includeLayoutMetrics: true,
              props: ['layoutMetrics-frame'],
            })
            .toJSX(),
        ).toEqual(
          <rn-scrollView layoutMetrics-frame="{x:0,y:0,width:400,height:600}">
            <rn-view layoutMetrics-frame="{x:0,y:0,width:400,height:100}">
              <rn-view
                key="0"
                layoutMetrics-frame="{x:0,y:0,width:200,height:50}"
              />
              <rn-view
                key="1"
                layoutMetrics-frame="{x:200,y:0,width:200,height:50}"
              />
              <rn-view
                key="2"
                layoutMetrics-frame="{x:0,y:50,width:400,height:50}"
              />
            </rn-view>
          </rn-scrollView>,
        );
      });
    });

    describe('renderItem', () => {
      it('renders each supplied item', () => {
        const root = Fantom.createRoot();

        Fantom.runTask(() => {
          root.render(
            <FlatList
              data={[
                {title: 'Title Text', key: 'item1'},
                {title: 'Title Text 2', key: 'item2'},
              ]}
              renderItem={({item, separators}) => <Text>{item.title}</Text>}
            />,
          );
        });

        expect(root.getRenderedOutput({props: []}).toJSX()).toEqual(
          <rn-scrollView>
            <rn-view>
              <rn-paragraph key="0">Title Text</rn-paragraph>
              <rn-paragraph key="1">Title Text 2</rn-paragraph>
            </rn-view>
          </rn-scrollView>,
        );
      });

      it('is called for every item, including null and undefined entries', () => {
        const root = Fantom.createRoot();
        const data: Array<?{key: string}> = [
          {key: 'i1'},
          null,
          undefined,
          {key: 'i2'},
          null,
          undefined,
          {key: 'i3'},
        ];

        const renderItemInOneColumn = jest.fn();
        Fantom.runTask(() => {
          root.render(
            <FlatList data={data} renderItem={renderItemInOneColumn} />,
          );
        });
        expect(renderItemInOneColumn).toHaveBeenCalledTimes(7);

        const renderItemInThreeColumns = jest.fn();
        const multiColumnRoot = Fantom.createRoot();
        Fantom.runTask(() => {
          multiColumnRoot.render(
            <FlatList
              data={data}
              renderItem={renderItemInThreeColumns}
              numColumns={3}
            />,
          );
        });
        expect(renderItemInThreeColumns).toHaveBeenCalledTimes(7);
      });
    });

    describe('data', () => {
      it('renders an empty list', () => {
        const root = Fantom.createRoot();
        Fantom.runTask(() => {
          root.render(
            <FlatList
              data={[]}
              renderItem={({item}) => <Text>{item.key}</Text>}
            />,
          );
        });

        expect(root.getRenderedOutput({props: []}).toJSX()).toEqual(
          <rn-scrollView>
            <rn-view />
          </rn-scrollView>,
        );
      });

      it('renders array-like data', () => {
        const root = Fantom.createRoot();
        const arrayLike = {
          length: 2,
          0: {key: '1', title: 'Item 1'},
          1: {key: '2', title: 'Item 2'},
        };
        Fantom.runTask(() => {
          root.render(
            <FlatList
              // $FlowFixMe[incompatible-type] - array-like (non-array) data is supported at runtime
              data={arrayLike}
              renderItem={({item}) => <Text>{item.title}</Text>}
            />,
          );
        });

        expect(root.getRenderedOutput({props: []}).toJSX()).toEqual(
          <rn-scrollView>
            <rn-view>
              <rn-paragraph key="0">Item 1</rn-paragraph>
              <rn-paragraph key="1">Item 2</rn-paragraph>
            </rn-view>
          </rn-scrollView>,
        );
      });

      it('ignores invalid data', () => {
        const root = Fantom.createRoot();
        Fantom.runTask(() => {
          root.render(
            <FlatList
              // $FlowExpectedError[incompatible-type] - deliberately passing invalid data
              data={123456}
              // $FlowFixMe[missing-local-annot]
              renderItem={({item}) => <Text>{item.key}</Text>}
            />,
          );
        });

        expect(root.getRenderedOutput({props: []}).toJSX()).toEqual(
          <rn-scrollView>
            <rn-view />
          </rn-scrollView>,
        );
      });
    });
  });

  describe('ref', () => {
    const ITEM_HEIGHT = 50;
    type Item = {key: string, title: string};
    const DATA: Array<Item> = Array.from({length: 20}, (_, i) => ({
      key: String(i),
      title: `Item ${i}`,
    }));
    const getItemLayout = (
      _data: ?Readonly<$ArrayLike<Item>>,
      index: number,
    ) => ({
      length: ITEM_HEIGHT,
      offset: ITEM_HEIGHT * index,
      index,
    });

    describe('scrollToOffset', () => {
      describe('when the list is vertical', () => {
        it('uses the offset as the y coordinate', () => {
          const root = Fantom.createRoot();
          const flatListRef = createRef<FlatList<Item>>();

          Fantom.runTask(() => {
            root.render(
              <FlatList
                ref={flatListRef}
                nativeID="flat-list"
                data={DATA}
                renderItem={({item}) => <View style={{height: ITEM_HEIGHT}} />}
                getItemLayout={getItemLayout}
              />,
            );
          });

          root.takeMountingManagerLogs();

          Fantom.runTask(() => {
            nullthrows(flatListRef.current).scrollToOffset({
              offset: 100,
              animated: false,
            });
          });

          expect(root.takeMountingManagerLogs()).toEqual([
            'Command {type: "ScrollView", nativeID: "flat-list", name: "scrollTo, args: [0,100,false]"}',
          ]);
        });
      });

      describe('when the list is horizontal', () => {
        it('uses the offset as the x coordinate', () => {
          const root = Fantom.createRoot();
          const flatListRef = createRef<FlatList<Item>>();

          Fantom.runTask(() => {
            root.render(
              <FlatList
                ref={flatListRef}
                nativeID="flat-list"
                data={DATA}
                horizontal={true}
                renderItem={({item}) => <View style={{width: ITEM_HEIGHT}} />}
                getItemLayout={getItemLayout}
              />,
            );
          });

          root.takeMountingManagerLogs();

          Fantom.runTask(() => {
            nullthrows(flatListRef.current).scrollToOffset({
              offset: 200,
              animated: false,
            });
          });

          expect(root.takeMountingManagerLogs()).toEqual([
            'Command {type: "ScrollView", nativeID: "flat-list", name: "scrollTo, args: [200,0,false]"}',
          ]);
        });
      });

      it('passes animated flag through to the native command', () => {
        const root = Fantom.createRoot();
        const flatListRef = createRef<FlatList<Item>>();

        Fantom.runTask(() => {
          root.render(
            <FlatList
              ref={flatListRef}
              nativeID="flat-list"
              data={DATA}
              renderItem={({item}) => <View style={{height: ITEM_HEIGHT}} />}
              getItemLayout={getItemLayout}
            />,
          );
        });

        root.takeMountingManagerLogs();

        Fantom.runTask(() => {
          nullthrows(flatListRef.current).scrollToOffset({
            offset: 50,
            animated: true,
          });
        });

        expect(root.takeMountingManagerLogs()).toEqual([
          'Command {type: "ScrollView", nativeID: "flat-list", name: "scrollTo, args: [0,50,true]"}',
        ]);
      });
    });

    describe('scrollToEnd', () => {
      it('dispatches scrollTo command to scroll to end of content', () => {
        const root = Fantom.createRoot();
        const flatListRef = createRef<FlatList<Item>>();

        Fantom.runTask(() => {
          root.render(
            <FlatList
              ref={flatListRef}
              nativeID="flat-list"
              data={DATA}
              renderItem={({item}) => <View style={{height: ITEM_HEIGHT}} />}
              getItemLayout={getItemLayout}
            />,
          );
        });

        root.takeMountingManagerLogs();

        Fantom.runTask(() => {
          nullthrows(flatListRef.current).scrollToEnd({animated: false});
        });

        // 20 items * 50px = 1000px total content height
        expect(root.takeMountingManagerLogs()).toEqual([
          'Command {type: "ScrollView", nativeID: "flat-list", name: "scrollTo, args: [0,1000,false]"}',
        ]);
      });
    });

    describe('scrollToIndex', () => {
      it('dispatches scrollTo command for a specific index', () => {
        const root = Fantom.createRoot();
        const flatListRef = createRef<FlatList<Item>>();

        Fantom.runTask(() => {
          root.render(
            <FlatList
              ref={flatListRef}
              nativeID="flat-list"
              data={DATA}
              renderItem={({item}) => <View style={{height: ITEM_HEIGHT}} />}
              getItemLayout={getItemLayout}
            />,
          );
        });

        root.takeMountingManagerLogs();

        Fantom.runTask(() => {
          nullthrows(flatListRef.current).scrollToIndex({
            index: 5,
            animated: false,
          });
        });

        // Index 5 with ITEM_HEIGHT=50 should scroll to offset 250
        expect(root.takeMountingManagerLogs()).toEqual([
          'Command {type: "ScrollView", nativeID: "flat-list", name: "scrollTo, args: [0,250,false]"}',
        ]);
      });
    });

    describe('scrollToItem', () => {
      it('dispatches scrollTo command for a specific item', () => {
        const root = Fantom.createRoot();
        const flatListRef = createRef<FlatList<Item>>();

        Fantom.runTask(() => {
          root.render(
            <FlatList
              ref={flatListRef}
              nativeID="flat-list"
              data={DATA}
              renderItem={({item}) => <View style={{height: ITEM_HEIGHT}} />}
              getItemLayout={getItemLayout}
            />,
          );
        });

        root.takeMountingManagerLogs();

        Fantom.runTask(() => {
          nullthrows(flatListRef.current).scrollToItem({
            item: DATA[3],
            animated: false,
          });
        });

        // Item at index 3 with ITEM_HEIGHT=50 should scroll to offset 150
        expect(root.takeMountingManagerLogs()).toEqual([
          'Command {type: "ScrollView", nativeID: "flat-list", name: "scrollTo, args: [0,150,false]"}',
        ]);
      });

      it('does not dispatch command when item is not in data', () => {
        const root = Fantom.createRoot();
        const flatListRef = createRef<FlatList<Item>>();

        Fantom.runTask(() => {
          root.render(
            <FlatList
              ref={flatListRef}
              nativeID="flat-list"
              data={DATA}
              renderItem={({item}) => <View style={{height: ITEM_HEIGHT}} />}
              getItemLayout={getItemLayout}
            />,
          );
        });

        root.takeMountingManagerLogs();

        Fantom.runTask(() => {
          nullthrows(flatListRef.current).scrollToItem({
            item: {key: 'not-in-data', title: 'Missing'},
            animated: false,
          });
        });

        expect(root.takeMountingManagerLogs()).toEqual([]);
      });
    });

    describe('recordInteraction', () => {
      it('can be called without throwing', () => {
        const root = Fantom.createRoot();
        const flatListRef = createRef<FlatList<Item>>();

        Fantom.runTask(() => {
          root.render(
            <FlatList
              ref={flatListRef}
              data={DATA}
              renderItem={({item}) => <View style={{height: ITEM_HEIGHT}} />}
            />,
          );
        });

        expect(() => {
          nullthrows(flatListRef.current).recordInteraction();
        }).not.toThrow();
      });
    });

    describe('flashScrollIndicators', () => {
      it('dispatches flashScrollIndicators command', () => {
        const root = Fantom.createRoot();
        const flatListRef = createRef<FlatList<Item>>();

        Fantom.runTask(() => {
          root.render(
            <FlatList
              ref={flatListRef}
              nativeID="flat-list"
              data={DATA}
              renderItem={({item}) => <View style={{height: ITEM_HEIGHT}} />}
            />,
          );
        });

        root.takeMountingManagerLogs();

        Fantom.runTask(() => {
          nullthrows(flatListRef.current).flashScrollIndicators();
        });

        expect(root.takeMountingManagerLogs()).toEqual([
          'Command {type: "ScrollView", nativeID: "flat-list", name: "flashScrollIndicators"}',
        ]);
      });
    });

    describe('getScrollResponder', () => {
      it('returns a non-null scroll responder', () => {
        const root = Fantom.createRoot();
        const flatListRef = createRef<FlatList<Item>>();

        Fantom.runTask(() => {
          root.render(
            <FlatList
              ref={flatListRef}
              data={DATA}
              renderItem={({item}) => <View style={{height: ITEM_HEIGHT}} />}
            />,
          );
        });

        const responder = nullthrows(flatListRef.current).getScrollResponder();
        expect(responder).not.toBeNull();
      });
    });

    describe('getNativeScrollRef', () => {
      it('returns a non-null native scroll ref', () => {
        const root = Fantom.createRoot();
        const flatListRef = createRef<FlatList<Item>>();

        Fantom.runTask(() => {
          root.render(
            <FlatList
              ref={flatListRef}
              data={DATA}
              renderItem={({item}) => <View style={{height: ITEM_HEIGHT}} />}
            />,
          );
        });

        const nativeRef = nullthrows(flatListRef.current).getNativeScrollRef();
        expect(nativeRef).not.toBeNull();
      });
    });

    describe('getScrollableNode', () => {
      it('returns a non-null scrollable node', () => {
        const root = Fantom.createRoot();
        const flatListRef = createRef<FlatList<Item>>();

        Fantom.runTask(() => {
          root.render(
            <FlatList
              ref={flatListRef}
              data={DATA}
              renderItem={({item}) => <View style={{height: ITEM_HEIGHT}} />}
            />,
          );
        });

        const node = nullthrows(flatListRef.current).getScrollableNode();
        expect(node).not.toBeNull();
      });
    });

    describe('setNativeProps', () => {
      it('can be called without throwing', () => {
        const root = Fantom.createRoot();
        const flatListRef = createRef<FlatList<Item>>();

        Fantom.runTask(() => {
          root.render(
            <FlatList
              ref={flatListRef}
              data={DATA}
              renderItem={({item}) => <View style={{height: ITEM_HEIGHT}} />}
            />,
          );
        });

        expect(() => {
          nullthrows(flatListRef.current).setNativeProps({
            scrollEnabled: false,
          });
        }).not.toThrow();
      });
    });
  });
});
