/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict-local
 * @format
 */

'use strict';

import type {WindowProps} from '../VirtualizeUtils';

import ListMetricsAggregator from '../ListMetricsAggregator';
import {
  computeWindowedRenderLimits,
  elementsThatOverlapOffsets,
  newRangeCount,
} from '../VirtualizeUtils';
import {ReactNativeFeatureFlags} from 'react-native/react-private-interface';

describe('newRangeCount', function () {
  it('handles subset', function () {
    expect(newRangeCount({first: 1, last: 4}, {first: 2, last: 3})).toBe(0);
  });
  it('handles forward disjoint set', function () {
    expect(newRangeCount({first: 1, last: 4}, {first: 6, last: 9})).toBe(4);
  });
  it('handles reverse disjoint set', function () {
    expect(newRangeCount({first: 6, last: 8}, {first: 1, last: 4})).toBe(4);
  });
  it('handles superset', function () {
    expect(newRangeCount({first: 1, last: 4}, {first: 0, last: 5})).toBe(2);
  });
  it('handles end extension', function () {
    expect(newRangeCount({first: 1, last: 4}, {first: 1, last: 8})).toBe(4);
  });
  it('handles front extension', function () {
    expect(newRangeCount({first: 1, last: 4}, {first: 0, last: 4})).toBe(1);
  });
  it('handles forward intersect', function () {
    expect(newRangeCount({first: 1, last: 4}, {first: 3, last: 6})).toBe(2);
  });
  it('handles reverse intersect', function () {
    expect(newRangeCount({first: 3, last: 6}, {first: 1, last: 4})).toBe(2);
  });
});

describe('elementsThatOverlapOffsets', function () {
  it('handles fixed length', function () {
    const offsets = [0, 250, 350, 450];
    function getCellMetricsApprox(index: number) {
      return {
        length: 100,
        offset: 100 * index,
      };
    }
    expect(
      elementsThatOverlapOffsets(
        offsets,
        fakeProps(100),
        // $FlowFixMe[incompatible-type] - Invalid `ListMetricsAggregator`.
        {getCellMetricsApprox},
        1,
      ),
    ).toEqual([0, 2, 3, 4]);
  });
  it('handles variable length', function () {
    const offsets = [150, 250, 900];
    const frames = [
      {offset: 0, length: 50},
      {offset: 50, length: 200},
      {offset: 250, length: 600},
      {offset: 850, length: 100},
      {offset: 950, length: 150},
    ];
    expect(
      elementsThatOverlapOffsets(
        offsets,
        fakeProps(frames.length),
        // $FlowFixMe[incompatible-type] - Invalid `ListMetricsAggregator`.
        {getCellMetricsApprox: ii => frames[ii]},
        1,
      ),
    ).toEqual([1, 1, 3]);
  });
  it('handles frame boundaries', function () {
    const offsets = [0, 100, 200, 300];
    function getCellMetricsApprox(index: number) {
      return {
        length: 100,
        offset: 100 * index,
      };
    }
    expect(
      elementsThatOverlapOffsets(
        offsets,
        fakeProps(100),
        // $FlowFixMe[incompatible-type] - Invalid `ListMetricsAggregator`.
        {getCellMetricsApprox},
        1,
      ),
    ).toEqual([0, 0, 1, 2]);
  });
  it('handles out of bounds', function () {
    const offsets = [-100, 150, 900];
    const frames = [
      {offset: 0, length: 50},
      {offset: 50, length: 150},
      {offset: 250, length: 100},
    ];
    expect(
      elementsThatOverlapOffsets(
        offsets,
        fakeProps(frames.length),
        // $FlowFixMe[incompatible-type] - Invalid `ListMetricsAggregator`.
        {getCellMetricsApprox: ii => frames[ii]},
        1,
      ),
    ).toEqual([undefined, 1] as [undefined, number]);
  });

  describe('when an offset is in the space between two cells', () => {
    it('finds the second one if the content container has a gap', () => {
      const cells = Array.from({length: 5}, (_, index) => ({
        length: 100,
        offset: 110 * index,
      }));

      expect(
        elementsThatOverlapOffsets(
          [100, 105, 110, 215, 435, 545],
          keyedProps(cells.length),
          measuredCells(cells),
        ),
      ).toEqual([0, 1, 1, 2, 4]);
    });

    it('finds the second one if getItemLayout leaves out separators', () => {
      // A section header, which has no separator after it, and three items
      const cells = [
        {length: 40, offset: 0},
        {length: 100, offset: 40},
        {length: 100, offset: 150},
        {length: 100, offset: 260},
      ];

      expect(
        elementsThatOverlapOffsets(
          [40, 140, 145, 150, 255, 365],
          {
            ...keyedProps(cells.length),
            getItemLayout: (_, index) => ({index, ...cells[index]}),
          },
          new ListMetricsAggregator(),
        ),
      ).toEqual([0, 1, 2, 2, 3]);
    });

    it('finds a page at every offset where one starts', () => {
      // Layout events have 32-bit numbers, so the end of a page is often not
      // exactly the start of the next one.
      const pages = Array.from({length: 100}, (_, index) => ({
        length: Math.fround(2274 / 2.625),
        offset: Math.fround((2274 * index) / 2.625),
      }));
      const pageStarts = pages.map(({offset}) => offset);

      const found = elementsThatOverlapOffsets(
        pageStarts,
        keyedProps(pages.length),
        measuredCells(pages),
      );

      pageStarts.forEach((_, index) => {
        expect([index - 1, index]).toContain(found[index]);
      });
    });

    it('finds nothing if cells have moved since they were measured', () => {
      const cells = [
        {length: 100, offset: 0},
        {length: 100, offset: 110},
        {length: 100, offset: 820},
        {length: 100, offset: 930},
      ];

      expect(
        elementsThatOverlapOffsets(
          [105, 215, 600, 820, 925],
          keyedProps(cells.length),
          measuredCells(cells),
        ),
      ).toEqual([1, undefined, undefined, undefined, 3] as Array<?number>);
    });

    it('expects a space as large as the smaller one next to it', () => {
      // Spaces of 10, 190, 220, 190 and 10
      const moved = [0, 110, 400, 720, 1010, 1120].map(offset => ({
        length: 100,
        offset,
      }));
      expect(
        elementsThatOverlapOffsets(
          [300, 600, 900, 1115],
          keyedProps(moved.length),
          measuredCells(moved),
        ),
      ).toEqual([undefined, undefined, undefined, 5] as Array<?number>);

      // The second cell became longer, and the third one has not moved yet.
      const overlapping = [
        {length: 100, offset: 0},
        {length: 200, offset: 110},
        {length: 100, offset: 220},
        {length: 100, offset: 330},
        {length: 100, offset: 440},
      ];
      expect(
        elementsThatOverlapOffsets(
          [325],
          keyedProps(overlapping.length),
          measuredCells(overlapping),
        ),
      ).toEqual([3]);
    });

    it('finds nothing in a list with sticky headers after the first cell', () => {
      const cells = Array.from({length: 5}, (_, index) => ({
        length: 100,
        offset: 110 * index,
      }));
      const find = (props: Partial<WindowProps>) =>
        elementsThatOverlapOffsets(
          [105, 215],
          {...keyedProps(cells.length), ...props},
          measuredCells(cells),
        );

      expect(find({stickyHeaderIndices: [0]})).toEqual([1, 2]);
      expect(find({stickyHeaderIndices: [0, 3]})).toEqual([]);
      // These offsets are not measured, so they are right for sticky headers too.
      const getItemLayout = (_: unknown, index: number) => ({
        index,
        ...cells[index],
      });
      expect(find({stickyHeaderIndices: [0, 3], getItemLayout})).toEqual([
        1, 2,
      ]);
    });

    it('finds nothing in a list of two cells', () => {
      const cells = [
        {length: 100, offset: 50},
        {length: 100, offset: 160},
      ];

      expect(
        elementsThatOverlapOffsets(
          [155],
          keyedProps(cells.length),
          measuredCells(cells),
        ),
      ).toEqual([]);
    });

    it('finds nothing if one of them was never measured', () => {
      const cells = [
        {length: 100, offset: 0},
        {length: 100, offset: 100},
        null,
        {length: 100, offset: 300.5},
      ];

      expect(
        elementsThatOverlapOffsets(
          [250, 300.25],
          keyedProps(cells.length),
          measuredCells(cells),
        ),
      ).toEqual([2]);
    });
  });
});

function fakeProps(length: number): WindowProps {
  return {
    data: new Array<void>(length).fill({} as $FlowFixMe),
    getItem() {
      throw new Error('Unexpected call to `getItem`.');
    },
    getItemCount: () => length,
  };
}

function keyedProps(length: number): WindowProps {
  return {
    data: null,
    getItem: (_, index) => ({key: String(index)}),
    getItemCount: () => length,
  };
}

function measuredCells(
  cells: ReadonlyArray<?{length: number, offset: number}>,
): ListMetricsAggregator {
  const listMetrics = new ListMetricsAggregator();
  cells.forEach((cell, index) => {
    if (cell != null) {
      listMetrics.notifyCellLayout({
        cellIndex: index,
        cellKey: String(index),
        layout: {x: 0, y: cell.offset, width: 100, height: cell.length},
        orientation: {horizontal: false, rtl: false},
      });
    }
  });
  return listMetrics;
}

describe('computeWindowedRenderLimits', function () {
  const defaultProps: Partial<WindowProps> = {
    getItemCount: () => 10,
    getItem: (_, index) => ({key: `test_${index}`}),
    getItemLayout: (_, index) => {
      return {index, length: 100, offset: index * 100};
    },
  };

  const defaultScrollMetrics = {
    dt: 16,
    dOffset: 0,
    offset: 0,
    timestamp: 0,
    velocity: 0,
    visibleLength: 500,
    zoomScale: 1,
  };

  it('renders all items when list is small', function () {
    const props = {
      ...defaultProps,
      getItemCount: () => 3,
    };
    const result = computeWindowedRenderLimits(
      // $FlowFixMe[incompatible-type]
      props,
      5,
      10,
      {first: 0, last: 2},
      new ListMetricsAggregator(),
      defaultScrollMetrics,
    );
    expect(result).toEqual({first: 0, last: 2});
  });

  it('handles overflow cases when window size suddenly collapses', function () {
    ReactNativeFeatureFlags.override({
      fixVirtualizeListCollapseWindowSize: () => true,
    });

    const listMetricsAggregator = new ListMetricsAggregator();
    // $FlowFixMe[prop-missing]
    listMetricsAggregator._contentLength = 2713.60009765625;

    const offsets = [
      {index: 0, length: 275, offset: 0},
      {index: 1, length: 352, offset: 275},
      {index: 2, length: 326, offset: 627},
      {index: 3, length: 352, offset: 953},
      {index: 4, length: 293, offset: 1305},
      {index: 5, length: 293, offset: 1598},
      {index: 6, length: 293, offset: 1891},
      {index: 7, length: 293, offset: 2184},
    ];

    expect(
      computeWindowedRenderLimits(
        // $FlowFixMe[incompatible-type]
        {
          ...defaultProps,
          getItemCount: () => 8,
          getItemLayout: (_, index) => {
            return offsets[index];
          },
        },
        1,
        31,
        {first: 0, last: 5},
        listMetricsAggregator,
        // $FlowFixMe[incompatible-type]
        {
          dt: 949,
          dOffset: 879.2000732421875,
          offset: 2073.60009765625,
          timestamp: 1732180589708,
          velocity: 0.9264489707504611,
          visibleLength: 640,
        },
      ),
    ).toEqual({first: 0, last: 6});
  });

  it('handles reaching the end of the list', function () {
    const listMetricsAggregator = new ListMetricsAggregator();
    // $FlowFixMe[prop-missing]
    listMetricsAggregator._contentLength = 1000;

    const offsets = Array.from({length: 10}, (_, index) => ({
      index,
      length: 100,
      offset: index * 100,
    }));

    expect(
      computeWindowedRenderLimits(
        // $FlowFixMe[incompatible-type]
        {
          ...defaultProps,
          getItemLayout: (_, index) => offsets[index],
        },
        2,
        5,
        {first: 5, last: 9},
        listMetricsAggregator,
        // $FlowFixMe[incompatible-type]
        {
          dt: 100,
          dOffset: 100,
          offset: 900,
          timestamp: 1000,
          velocity: 1,
          visibleLength: 300,
        },
      ),
    ).toEqual({first: 3, last: 9});
  });

  it('respects maxToRenderPerBatch when adding new cells', function () {
    const scrollMetrics = {
      ...defaultScrollMetrics,
      offset: 0,
      dOffset: 0,
      velocity: 0,
    };
    const prev = {first: 0, last: 2};
    const result = computeWindowedRenderLimits(
      // $FlowFixMe[incompatible-type]
      defaultProps,
      2, // maxToRenderPerBatch
      5, // windowSize
      prev,
      new ListMetricsAggregator(),
      scrollMetrics,
    );
    expect(result).toEqual({first: 0, last: 4});
  });

  it('handles case where overscanFirst and overscanLast encompass entire list', function () {
    const props = {
      ...defaultProps,
      getItemCount: () => 5,
    };
    const scrollMetrics = {
      ...defaultScrollMetrics,
      offset: 0,
      visibleLength: 1000,
    };
    const result = computeWindowedRenderLimits(
      // $FlowFixMe[incompatible-type]
      props,
      5,
      10, // windowSize large enough to cover entire list
      {first: 0, last: 4},
      new ListMetricsAggregator(),
      scrollMetrics,
    );
    expect(result).toEqual({first: 0, last: 4});
  });

  it('keeps the window when its edges are in the gap between two cells', function () {
    const cells = Array.from({length: 100}, (_, index) => ({
      length: 100,
      offset: 120 * index,
    }));

    expect(
      computeWindowedRenderLimits(
        keyedProps(cells.length),
        10,
        3,
        {first: 37, last: 49},
        measuredCells(cells),
        // All four edges are at 110 after the start of a cell.
        {...defaultScrollMetrics, offset: 120 * 40 + 110, visibleLength: 480},
      ),
    ).toEqual({first: 37, last: 49});
  });

  it('keeps a window of a single cell that starts in the gap before it', function () {
    const cells = Array.from({length: 100}, (_, index) => ({
      length: 100,
      offset: 120 * index,
    }));

    expect(
      computeWindowedRenderLimits(
        keyedProps(cells.length),
        10,
        1,
        {first: 7, last: 7},
        measuredCells(cells),
        {...defaultScrollMetrics, offset: 120 * 7 - 10, visibleLength: 100},
      ),
    ).toEqual({first: 7, last: 7});
  });

  it('renders one batch while the first cell is after the window', function () {
    const headerLength = 1000;
    const cells = Array.from({length: 100}, (_, index) => ({
      length: 100,
      offset: headerLength + 100 * index,
    }));
    const listMetrics = measuredCells(cells);
    const windowAt = (offset: number, itemCount: number = cells.length) =>
      computeWindowedRenderLimits(
        keyedProps(itemCount),
        10,
        3,
        {first: 0, last: Math.min(itemCount, 10) - 1},
        listMetrics,
        {...defaultScrollMetrics, offset, visibleLength: 400},
      );

    expect(windowAt(0)).toEqual({first: 0, last: 9});
    expect(windowAt(199)).toEqual({first: 0, last: 9});
    expect(windowAt(0, 4)).toEqual({first: 0, last: 3});
    // The window ends at 1250 here.
    expect(windowAt(450)).toEqual({first: 0, last: 2});
  });

  it('keeps the visible cells when the first cells were measured below a longer header', function () {
    const cells = Array.from({length: 100}, (_, index) => ({
      length: 100,
      offset: (index < 10 ? 9000 : 1000) + 100 * index,
    }));

    expect(
      computeWindowedRenderLimits(
        keyedProps(cells.length),
        10,
        3,
        {first: 45, last: 57},
        measuredCells(cells),
        {...defaultScrollMetrics, offset: 6000, visibleLength: 400},
      ),
    ).toEqual({first: 45, last: 57});
  });

  it('accepts a previous window that is beyond the end of the list', function () {
    const cells = Array.from({length: 5}, (_, index) => ({
      length: 100,
      offset: 100 * index,
    }));

    expect(
      computeWindowedRenderLimits(
        keyedProps(cells.length),
        10,
        3,
        {first: 50, last: 60},
        measuredCells(cells),
        defaultScrollMetrics,
      ),
    ).toEqual({first: 0, last: 4});
  });
});
