import React, { useMemo } from 'react';
import {
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical } from 'lucide-react';
import { t } from '../appI18n';
import { cn } from '../lib/utils';

export interface SortableListProps<T> {
  items: readonly T[];
  getId: (item: T) => string;
  getName?: (item: T) => string;
  renderItem: (item: T) => React.ReactNode;
  onReorder: (newIds: string[]) => void;
  label?: string;
  className?: string;
}

interface SortableRowProps {
  id: string;
  name: string;
  children: React.ReactNode;
}

function SortableRow({ id, name, children }: SortableRowProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        'group/sortable relative flex items-center gap-0.5 rounded-md',
        // 拿起时呈半透明凸起白瓷砖：顶光厚边 + 暖灰褐落影（阴影只声明在激活项上）。
        isDragging && 'z-10 bg-porcelain-raised opacity-90 shadow-porcelain-raised',
      )}
    >
      <button
        type="button"
        aria-label={t('mail.sidebar.dragHandle', { name })}
        className="flex h-6 w-4 shrink-0 cursor-grab items-center justify-center rounded-full text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground focus:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring group-hover/sortable:opacity-100 active:cursor-grabbing"
        {...attributes}
        {...listeners}
      >
        <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function SortableList<T>({
  items,
  getId,
  getName,
  renderItem,
  onReorder,
  label,
  className,
}: SortableListProps<T>) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 300, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const ids = useMemo(() => items.map(getId), [items, getId]);

  const nameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of items) {
      const id = getId(item);
      map.set(id, getName ? getName(item) : id);
    }
    return map;
  }, [items, getId, getName]);

  const announcements = useMemo(
    () => ({
      onDragStart({ active }: { active: { id: string | number } }) {
        const name = nameById.get(String(active.id)) ?? String(active.id);
        return t('mail.sidebar.dragStart', { name });
      },
      onDragOver({
        active,
        over,
      }: {
        active: { id: string | number };
        over: { id: string | number } | null;
      }) {
        if (!over) return undefined;
        const name = nameById.get(String(active.id)) ?? String(active.id);
        const pos = ids.indexOf(String(over.id)) + 1;
        return t('mail.sidebar.dragOver', { name, position: pos });
      },
      onDragEnd({
        active,
        over,
      }: {
        active: { id: string | number };
        over: { id: string | number } | null;
      }) {
        if (!over) return undefined;
        const name = nameById.get(String(active.id)) ?? String(active.id);
        const pos = ids.indexOf(String(over.id)) + 1;
        return t('mail.sidebar.dragEnd', { name, position: pos });
      },
      onDragCancel({ active }: { active: { id: string | number } }) {
        const name = nameById.get(String(active.id)) ?? String(active.id);
        return t('mail.sidebar.dragCancel', { name });
      },
    }),
    [ids, nameById],
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = ids.indexOf(String(active.id));
    const newIndex = ids.indexOf(String(over.id));
    if (oldIndex < 0 || newIndex < 0 || oldIndex === newIndex) return;
    onReorder(arrayMove(ids, oldIndex, newIndex));
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      accessibility={{ announcements }}
      onDragEnd={handleDragEnd}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <div role="list" aria-label={label} className={className}>
          {items.map((item) => {
            const id = getId(item);
            const name = nameById.get(id) ?? id;
            return (
              <SortableRow key={id} id={id} name={name}>
                {renderItem(item)}
              </SortableRow>
            );
          })}
        </div>
      </SortableContext>
    </DndContext>
  );
}
