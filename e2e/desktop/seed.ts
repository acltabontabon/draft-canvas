import type { Page } from '@playwright/test';

/**
 * The reload that lets a test's seed (an init script) reach the faked shell. The app warms the editor
 * chunk once the page is idle (`App.tsx`), and a reload landing mid-import made WebKit report it as
 * "Importing a module script failed" (a page error some tests count as a crash) or fail the reload
 * itself with "WebKit encountered an internal error". Importing the same module here waits for that
 * graph — a module loads once — so the warm-up has nothing left to fetch, whenever it fires.
 * The desktop shell also renders Home, Settings and AgentActivity as lazy chunks at start-up; a
 * reload that cut Home or Settings off mid-import failed the same way (6 runs in 15), so this waits
 * for every chunk `App.tsx` loads before anyone asks. The library's worker is started at boot too
 * and loads a module graph of its own; a reload that cancelled it was reported the same way (1 run
 * in 6), so this also waits for the worker's first answer.
 */
export async function reloadSeeded(page: Page) {
  await page.evaluate(async () => {
    await Promise.all([
      import('/src/ui/Editor/EditorScreen.tsx'),
      import('/src/desktop/ui/DesktopHome.tsx'),
      import('/src/desktop/ui/settings/SettingsDialog.tsx'),
      import('/src/desktop/ui/AgentActivity.tsx'),
    ]);
    const { libraryHost } = await import('/src/host/library.ts');
    for (let i = 0; i < 200 && !libraryHost(); i += 1) await new Promise((resolve) => setTimeout(resolve, 25));
    // A search is answered by the worker once its modules have loaded.
    await libraryHost()?.search('ready');
  });
  await page.reload();
}

/** A `.draftcanvas` file's text, made the way the app makes one. */
export async function documentText(page: Page, title: string, nodes = 0): Promise<string> {
  return page.evaluate(
    async ({ title, nodes }) => {
      const { createDocument, createNode } = await import('/src/document/factory.ts');
      const { addNodes } = await import('/src/document/operations.ts');
      const { serializeDocument } = await import('/src/export/project.ts');
      const doc = createDocument(title);
      const shapes = Array.from({ length: nodes }, (_, index) => createNode({ type: 'service', x: 100 + index * 200, y: 100 }));
      return serializeDocument(nodes > 0 ? addNodes(doc, shapes) : doc);
    },
    { title, nodes },
  );
}
