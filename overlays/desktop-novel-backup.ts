'use client';

import type { NovelBook, NovelChapter } from '@/lib/novel-reader';

type StoredChapter = NovelChapter & { bookId: string; key: string };

export type NovelLibraryBackup = {
  format: 'jackyun-novel-library-v1';
  books: NovelBook[];
  chapters: StoredChapter[];
};

const DB_NAME = 'jackyun_novel_library';
const BOOKS = 'books';
const CHAPTERS = 'chapters';

function openLibrary(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(BOOKS)) database.createObjectStore(BOOKS, { keyPath: 'id' });
      if (!database.objectStoreNames.contains(CHAPTERS)) {
        database.createObjectStore(CHAPTERS, { keyPath: 'key' }).createIndex('bookId', 'bookId');
      }
    };
    request.onsuccess = () => { request.result.onversionchange = () => request.result.close(); resolve(request.result); };
    request.onerror = () => reject(request.error ?? new Error('无法打开本地书架。'));
    request.onblocked = () => reject(new Error('本地书架正在被其他窗口占用。'));
  });
}

export function parseNovelLibraryBackup(archive: unknown): NovelLibraryBackup | null {
  if (!archive || typeof archive !== 'object' || !('novelLibrary' in archive)) return null;
  const value = (archive as { novelLibrary?: unknown }).novelLibrary;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('书架备份格式无效。');
  const library = value as Partial<NovelLibraryBackup>;
  if (library.format !== 'jackyun-novel-library-v1' || !Array.isArray(library.books) || !Array.isArray(library.chapters)) {
    throw new Error('书架备份格式无效。');
  }
  const books = new Set<string>();
  for (const book of library.books) {
    if (!book || typeof book !== 'object' || typeof book.id !== 'string' || !book.id.trim()
      || book.id.length > 200 || typeof book.title !== 'string' || books.has(book.id)) {
      throw new Error('书架备份包含无效或重复的书籍。');
    }
    books.add(book.id);
  }
  const keys = new Set<string>();
  for (const chapter of library.chapters) {
    if (!chapter || typeof chapter !== 'object' || typeof chapter.bookId !== 'string' || !books.has(chapter.bookId)
      || !Number.isSafeInteger(chapter.index) || chapter.index < 0 || typeof chapter.title !== 'string'
      || typeof chapter.content !== 'string' || typeof chapter.characterCount !== 'number'
      || chapter.key !== `${chapter.bookId}:${chapter.index}` || keys.has(chapter.key)) {
      throw new Error('书架备份包含无效或重复的章节。');
    }
    keys.add(chapter.key);
  }
  return library as NovelLibraryBackup;
}

/** Capture book metadata and chapters in one IndexedDB snapshot. */
export async function exportNovelLibrary(): Promise<NovelLibraryBackup> {
  const database = await openLibrary();
  try {
    return await new Promise((resolve, reject) => {
      const tx = database.transaction([BOOKS, CHAPTERS], 'readonly');
      const bookRequest = tx.objectStore(BOOKS).getAll();
      const chapterRequest = tx.objectStore(CHAPTERS).getAll();
      tx.oncomplete = () => {
        try {
          resolve(parseNovelLibraryBackup({ novelLibrary: {
            format: 'jackyun-novel-library-v1', books: bookRequest.result, chapters: chapterRequest.result,
          } })!);
        } catch (error) { reject(error); }
      };
      tx.onerror = () => reject(tx.error ?? new Error('读取本地书架失败。'));
      tx.onabort = () => reject(tx.error ?? new Error('读取本地书架已中断。'));
    });
  } finally { database.close(); }
}

/** Add only books absent from the target. Metadata and chapters commit atomically. */
export async function importNovelLibraryIfMissing(library: NovelLibraryBackup): Promise<{ added: number; skipped: number }> {
  const validated = parseNovelLibraryBackup({ novelLibrary: library })!;
  const chapterGroups = new Map<string, StoredChapter[]>();
  for (const chapter of validated.chapters) {
    const group = chapterGroups.get(chapter.bookId) ?? [];
    group.push(chapter);
    chapterGroups.set(chapter.bookId, group);
  }
  const database = await openLibrary();
  try {
    return await new Promise((resolve, reject) => {
      const tx = database.transaction([BOOKS, CHAPTERS], 'readwrite');
      const books = tx.objectStore(BOOKS);
      const chapters = tx.objectStore(CHAPTERS);
      let added = 0;
      let skipped = 0;
      for (const book of validated.books) {
        const request = books.get(book.id);
        request.onsuccess = () => {
          if (request.result !== undefined) { skipped++; return; }
          books.add(book);
          for (const chapter of chapterGroups.get(book.id) ?? []) chapters.add(chapter);
          added++;
        };
      }
      tx.oncomplete = () => resolve({ added, skipped });
      tx.onerror = () => reject(tx.error ?? new Error('恢复书架失败。'));
      tx.onabort = () => reject(tx.error ?? new Error('恢复书架已中断。'));
    });
  } finally { database.close(); }
}
