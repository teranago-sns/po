import { ProjectBoard, ProjectBoardColumn, ProjectCard } from '../../types/project';

const DEFAULT_TODO_COLUMN: ProjectBoardColumn = {
  id: 'col-todo',
  title: 'やること',
  kind: 'todo',
  color: 'slate',
  sortOrder: 1,
};

const DEFAULT_DONE_COLUMN: ProjectBoardColumn = {
  id: 'col-done',
  title: '完了',
  kind: 'done',
  color: 'emerald',
  sortOrder: 2,
};

const DONE_TITLE_PATTERN = /^(完了|完了済み|done|completed|クローズ|終了)$/i;

/**
 * 案A: ボードの列構成を正規化し、進行列（todo）の自由度を保ちながら
 * 「完了列（kind: 'done'）」をボード右端に必ず1列だけ固定配置する。
 */
export function normalizeBoardColumns(rawColumns?: ProjectBoardColumn[] | null): ProjectBoardColumn[] {
  const source = Array.isArray(rawColumns)
    ? rawColumns.map((col, idx) => ({
        ...col,
        id: String(col.id || `col-${idx + 1}`),
        title: (col.title || '').trim() || `列 ${idx + 1}`,
        sortOrder: col.sortOrder ?? idx + 1,
      }))
    : [];

  const memoCols = source.filter(c => c.kind === 'memo');
  const nonMemoCols = source.filter(c => c.kind !== 'memo');

  let doneCol: ProjectBoardColumn | null = null;
  const todoCols: ProjectBoardColumn[] = [];

  for (const col of nonMemoCols) {
    if (col.kind === 'done') {
      if (!doneCol) {
        doneCol = { ...col, kind: 'done', color: col.color || 'emerald' };
      } else {
        // 既存の重複完了列はカードを孤立させないよう進行列へ安全に格下げ
        todoCols.push({ ...col, kind: 'todo' });
      }
    } else {
      todoCols.push({ ...col, kind: 'todo' });
    }
  }

  // 完了列が削除されていた既存ボードの補正:
  // 進行列が2列以上あり「完了」等の名称の列があればそれを完了列へ昇格、なければ標準の完了列を末尾に追加
  if (!doneCol) {
    if (todoCols.length >= 2) {
      const candidateIdx = todoCols.findIndex(c => DONE_TITLE_PATTERN.test(c.title.trim()));
      if (candidateIdx >= 0) {
        const [promoted] = todoCols.splice(candidateIdx, 1);
        doneCol = { ...promoted, kind: 'done', color: promoted.color || 'emerald' };
      }
    }
    if (!doneCol) {
      const doneId = source.some(c => c.id === DEFAULT_DONE_COLUMN.id)
        ? `col-done-${Date.now()}`
        : DEFAULT_DONE_COLUMN.id;
      doneCol = { ...DEFAULT_DONE_COLUMN, id: doneId };
    }
  }

  // 進行列が0列にならないよう最低1列を保証
  if (todoCols.length === 0) {
    const todoId = source.some(c => c.id === DEFAULT_TODO_COLUMN.id)
      ? `col-todo-${Date.now()}`
      : DEFAULT_TODO_COLUMN.id;
    todoCols.push({ ...DEFAULT_TODO_COLUMN, id: todoId });
  }

  return [...memoCols, ...todoCols, doneCol].map((col, idx) => ({
    ...col,
    sortOrder: idx + 1,
  }));
}

export function normalizeBoard(board: ProjectBoard): ProjectBoard {
  return {
    ...board,
    columns: normalizeBoardColumns(board.columns),
  };
}

export function getDoneColumn(board?: Pick<ProjectBoard, 'columns'> | null): ProjectBoardColumn | undefined {
  if (!board?.columns?.length) return undefined;
  return board.columns.find(c => c.kind === 'done');
}

export function getFirstTodoColumn(board?: Pick<ProjectBoard, 'columns'> | null): ProjectBoardColumn | undefined {
  if (!board?.columns?.length) return undefined;
  return board.columns.find(c => c.kind === 'todo') || board.columns.find(c => c.kind !== 'memo' && c.kind !== 'done');
}

export function isDoneColumnId(board?: Pick<ProjectBoard, 'columns'> | null, columnId?: string | null): boolean {
  if (!board?.columns?.length || !columnId) return false;
  const col = board.columns.find(c => c.id === columnId);
  return col?.kind === 'done';
}

/**
 * タスクの完了状態を「完了フラグ」と「完了列」のどちらからでも一貫判定する。
 * 資料・メモカード（cardType === 'memo'）は常に未完了扱い。
 */
export function isCardEffectivelyCompleted(
  board: Pick<ProjectBoard, 'columns'> | null | undefined,
  card: Pick<ProjectCard, 'cardType' | 'isCompleted' | 'columnId'>
): boolean {
  if (card.cardType === 'memo') return false;
  return Boolean(card.isCompleted || isDoneColumnId(board, card.columnId));
}

/**
 * 既存データで「完了済みだが進行列に残っているカード」も完了列に集約表示するための実効 columnId を返す。
 */
export function getEffectiveCardColumnId(
  board: Pick<ProjectBoard, 'columns'> | null | undefined,
  card: Pick<ProjectCard, 'cardType' | 'isCompleted' | 'columnId'>
): string {
  if (card.cardType === 'memo') return card.columnId;
  const doneCol = getDoneColumn(board);
  if (doneCol && card.isCompleted) {
    return doneCol.id;
  }
  return card.columnId;
}
