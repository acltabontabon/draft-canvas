import { useEffect } from 'react';
import { WebLibrary } from '../storage/libraryHost';
import type { DocumentSession } from '../store/useDocumentSession';
import { hostKind } from './hostInfo';
import { libraryHost, setDocumentOpener, setEntryOpener, setLibraryHost } from './library';

/**
 * Keeps the library in step with the app: the browser's is made once its storage is open (the
 * desktop's is made at boot, `desktop/boot.ts`); reading stops while a diagram is open and carries
 * on, after a fresh look, back at Home; and the browser's lists again whenever its diagrams change.
 */
export function useLibraryLifecycle(session: DocumentSession): void {
  const repository = session.repository;
  useEffect(() => {
    if (hostKind() === 'desktop' || !repository) return;
    const library = new WebLibrary(repository);
    setLibraryHost(library);
    void library.start();
    return () => setLibraryHost(null);
  }, [repository]);

  const openDocument = session.openDocument;
  useEffect(() => {
    if (hostKind() === 'desktop') return;
    setEntryOpener((entry) => openDocument(entry.id));
    // In a browser a diagram's own id opens it, listed by the library yet or not.
    setDocumentOpener((id) => openDocument(id));
    return () => {
      setEntryOpener(null);
      setDocumentOpener(null);
    };
  }, [openDocument]);

  // The browser's diagrams changed (an import, a delete, a save): list again, on Home only. While a
  // diagram is open the library waits (`refresh` while paused is kept for later).
  const library = session.library;
  const projects = session.projects;
  useEffect(() => {
    if (hostKind() !== 'desktop') void libraryHost()?.refresh();
  }, [library, projects]);

  const open = session.openId !== null;
  useEffect(() => {
    const host = libraryHost();
    if (!host) return;
    if (open) host.pause();
    else host.resume();
  }, [open]);
}
