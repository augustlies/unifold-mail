// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SortableList } from './SortableList';

interface TestItem {
  id: string;
  label: string;
}

const ITEMS: TestItem[] = [
  { id: 'a', label: '第一项' },
  { id: 'b', label: '第二项' },
  { id: 'c', label: '第三项' },
];

describe('SortableList', () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const row = this.closest('.group\\/sortable') ?? this;
      const parent = row.parentElement;
      const index = parent ? Array.from(parent.children).indexOf(row) : 0;
      const top = Math.max(0, index) * 40;
      return {
        top,
        bottom: top + 36,
        left: 0,
        right: 200,
        width: 200,
        height: 36,
        x: 0,
        y: top,
        toJSON: () => ({}),
      };
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  it('reorders via keyboard Space -> ArrowDown -> Space', async () => {
    const onReorder = vi.fn();
    render(
      <SortableList
        items={ITEMS}
        getId={(x) => x.id}
        getName={(x) => x.label}
        renderItem={(x) => <button type="button">{x.label}</button>}
        onReorder={onReorder}
        label="测试列表"
      />,
    );

    const handle = screen.getByRole('button', { name: /拖动排序：第一项/ });
    handle.focus();
    fireEvent.keyDown(handle, { key: ' ', code: 'Space' });
    await new Promise((r) => setTimeout(r, 0));
    fireEvent.keyDown(document, { key: 'ArrowDown', code: 'ArrowDown' });
    await new Promise((r) => setTimeout(r, 0));
    fireEvent.keyDown(document, { key: ' ', code: 'Space' });
    await new Promise((r) => setTimeout(r, 0));

    expect(onReorder).toHaveBeenCalledTimes(1);
    expect(onReorder).toHaveBeenCalledWith(['b', 'a', 'c']);
  });

  it('does not call onReorder when cancelled with Escape', () => {
    const onReorder = vi.fn();
    render(
      <SortableList
        items={ITEMS}
        getId={(x) => x.id}
        getName={(x) => x.label}
        renderItem={(x) => <button type="button">{x.label}</button>}
        onReorder={onReorder}
      />,
    );

    const handle = screen.getByRole('button', { name: /拖动排序：第一项/ });
    handle.focus();
    fireEvent.keyDown(handle, { key: ' ', code: 'Space' });
    fireEvent.keyDown(handle, { key: 'ArrowDown', code: 'ArrowDown' });
    fireEvent.keyDown(handle, { key: 'Escape', code: 'Escape' });

    expect(onReorder).not.toHaveBeenCalled();
  });

  it('still triggers item click handler when clicking item content', () => {
    const onItemClick = vi.fn();
    render(
      <SortableList
        items={ITEMS}
        getId={(x) => x.id}
        getName={(x) => x.label}
        renderItem={(x) => (
          <button type="button" onClick={() => onItemClick(x.id)}>
            {x.label}
          </button>
        )}
        onReorder={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '第二项' }));
    expect(onItemClick).toHaveBeenCalledTimes(1);
    expect(onItemClick).toHaveBeenCalledWith('b');
  });
});
