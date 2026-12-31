import { expect, test } from '@playwright/test';
import { armTool, cameraAtRest, clickEdge, newCanvas, revealedHandle } from './canvas';

for (const colorScheme of ['light', 'dark'] as const) {
  test(`architecture labels edit where they are drawn (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await newCanvas(page, 'Shape label positions');
    const ids = await page.evaluate(async () => {
      const { createNode } = await import('/src/document/factory.ts');
      const { useEditorStore } = await import('/src/store/editorStore.ts');
      const variants = [
        { type: 'service' as const, serviceKind: 'gateway' as const },
        { type: 'component' as const, componentKind: 'adapter' as const },
        { type: 'database' as const, databaseKind: 'sql' as const },
        { type: 'queue' as const, queueKind: 'topic' as const },
        { type: 'actor' as const, actorKind: 'device' as const },
      ];
      const nodes = variants.map((variant, i) => createNode({ ...variant, x: 120 + (i % 3) * 260, y: 100 + Math.floor(i / 3) * 220, text: 'Orders', height: 120 }));
      const editor = useEditorStore.getState();
      editor.setDocument({ ...editor.document, nodes });
      return nodes.map((node) => node.id);
    });
    await cameraAtRest(page);
    for (const id of ids) {
      const node = page.locator(`.react-flow__node[data-id="${id}"]`);
      await node.dblclick();
      const field = node.locator('textarea');
      await expect(field).toBeFocused();
      const geometry = await page.evaluate(async (id) => {
        const { useEditorStore } = await import('/src/store/editorStore.ts');
        const { describeNode, describeContext } = await import('/src/nodes/describe.ts');
        const { LIGHT } = await import('/src/render/theme/tokens.ts');
        const node = useEditorStore.getState().document.nodes.find((node: { id: string }) => node.id === id)!;
        const label = describeNode(node, describeContext(LIGHT)).shapes.find((shape) => shape.t === 'text' && shape.role === 'label');
        if (label?.t !== 'text') throw new Error('Missing label');
        const field = document.querySelector<HTMLTextAreaElement>(`.react-flow__node[data-id="${id}"] textarea`)!;
        return { top: Number.parseFloat(field.style.top), y: label.y, width: field.clientWidth, availableWidth: label.labelWidth };
      }, id);
      expect(geometry.top).toBeCloseTo(geometry.y);
      expect(geometry.width).toBeCloseTo(geometry.availableWidth!, 0);
      await field.fill('Renamed orders');
      await field.press('Enter');
      await expect(field).toHaveCount(0);
      await expect(node).toContainText(/Renamed\s*orders/);
    }
  });
}

test('Shift-clicking a connector preserves a multiple-shape selection', async ({ page }) => {
  await newCanvas(page, 'Mixed selection');
  await page.evaluate(async () => {
    const { createNode, createEdge } = await import('/src/document/factory.ts');
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    const nodes = [0, 1, 2].map((i) => createNode({ id: `shape-${i}`, type: 'service', x: 100 + i * 280, y: 200, text: `Service ${i}` }));
    const edges = [createEdge({ id: 'first', source: 'shape-0', target: 'shape-1' }), createEdge({ id: 'second', source: 'shape-1', target: 'shape-2' })];
    const editor = useEditorStore.getState();
    editor.setDocument({ ...editor.document, nodes, edges });
    editor.setSelection({ nodes: ['shape-0', 'shape-1'], edges: ['first'] });
  });
  await cameraAtRest(page);
  await page.keyboard.down('Shift');
  await clickEdge(page, page.locator('.react-flow__edge[data-id="second"] .dc-edge-line'));
  await page.keyboard.up('Shift');
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(2);
  await expect(page.locator('.react-flow__edge.selected')).toHaveCount(2);
  await page.keyboard.down('Shift');
  await clickEdge(page, page.locator('.react-flow__edge[data-id="second"] .dc-edge-line'));
  await clickEdge(page, page.locator('.react-flow__edge[data-id="first"] .dc-edge-line'));
  await page.keyboard.up('Shift');
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(2);
  await expect(page.locator('.react-flow__edge.selected')).toHaveCount(0);
  // Select in reverse document order: an acknowledgement must preserve both choices.
  await page.keyboard.down('Shift');
  await clickEdge(page, page.locator('.react-flow__edge[data-id="second"] .dc-edge-line'));
  await clickEdge(page, page.locator('.react-flow__edge[data-id="first"] .dc-edge-line'));
  await page.keyboard.up('Shift');
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(2);
  await expect(page.locator('.react-flow__edge.selected')).toHaveCount(2);
});

test('tagged notes retain a body line when resized to their minimum', async ({ page }) => {
  await newCanvas(page, 'Small warning');
  const floor = await page.evaluate(async () => {
    const { createNode } = await import('/src/document/factory.ts');
    const { noteLayout } = await import('/src/nodes/describe.ts');
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    const node = createNode({ id: 'warning', type: 'note', noteKind: 'warning', x: 400, y: 180, width: 240, height: 160, text: 'Review this' });
    const geo = noteLayout(node);
    const editor = useEditorStore.getState();
    editor.setDocument({ ...editor.document, nodes: [node] });
    editor.setSelection({ nodes: [node.id], edges: [] });
    return Math.ceil(geo.top + geo.lineHeight + geo.bottom);
  });
  await cameraAtRest(page);
  const corner = await page.locator('.dc-resize-handle.bottom.right').boundingBox();
  expect(corner).not.toBeNull();
  await page.mouse.move(corner!.x + corner!.width / 2, corner!.y + corner!.height / 2);
  await page.mouse.down();
  // Straight up: narrowing it too let "Review this" wrap to two lines in WebKit while fonts settled,
  // and the note rightly grew to fit them (88, not the one-line floor).
  await page.mouse.move(corner!.x + corner!.width / 2, corner!.y - 140, { steps: 12 });
  await page.mouse.up();
  await expect.poll(() => page.evaluate(async () => {
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    return useEditorStore.getState().document.nodes[0].height;
  })).toBe(floor);
  const node = page.locator('.dc-node');
  const body = node.locator('svg text').last();
  const box = (await node.boundingBox())!;
  const text = (await body.boundingBox())!;
  expect(text.y + text.height).toBeLessThan(box.y + box.height);
});

test('a shape is pulled larger by its corners and its sides, beside the dots that draw from it', async ({ page }) => {
  await newCanvas(page, 'Pulled by the edge');
  await page.evaluate(async () => {
    const { createNode } = await import('/src/document/factory.ts');
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    const editor = useEditorStore.getState();
    editor.setDocument({
      ...editor.document,
      nodes: [
        createNode({ id: 'words', type: 'text', x: 60, y: 60, width: 160, height: 36, text: 'Checkout' }),
        createNode({ id: 'queue', type: 'queue', x: 340, y: 60, text: '' }),
        createNode({ id: 'service', type: 'service', x: 60, y: 220, text: 'Orders' }),
        createNode({ id: 'boundary', type: 'group', x: 340, y: 220, width: 240, height: 180, text: 'Store' }),
      ],
    });
  });
  await cameraAtRest(page);
  const read = () => page.evaluate(async () => {
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    const { nodes, edges } = useEditorStore.getState().document;
    return { edges: edges.length, ...Object.fromEntries(nodes.map((n: { id: string; width: number; height: number }) => [n.id, `${n.width}x${n.height}`])) } as Record<string, string | number>;
  });
  const boxOf = async (id: string) => {
    await page.evaluate(async (id) => {
      const { useEditorStore } = await import('/src/store/editorStore.ts');
      useEditorStore.getState().setSelection({ nodes: [id], edges: [] });
    }, id);
    await expect(page.locator(`.react-flow__node[data-id="${id}"] .dc-resize-handle.bottom.right`)).toBeVisible();
    return (await page.locator(`.react-flow__node[data-id="${id}"]`).boundingBox())!;
  };
  const pull = async (from: { x: number; y: number }, by: { x: number; y: number }) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    // Held to the pointer, off any line it would snap to.
    await page.keyboard.down('Alt');
    await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 10 });
    await page.mouse.up();
    await page.keyboard.up('Alt');
  };

  // The corner of the two shortest shapes there are: their dots reached over it, and drew a connector.
  let box = await boxOf('words');
  await pull({ x: box.x + box.width, y: box.y + box.height }, { x: 40, y: 20 });
  await expect.poll(async () => (await read()).words).toBe('200x56');
  box = await boxOf('queue');
  await pull({ x: box.x + box.width, y: box.y + box.height }, { x: 40, y: 20 });
  await expect.poll(async () => (await read()).queue).toBe('180x68');

  // A side, between two of its dots and a few pixels outside its one-pixel line.
  box = await boxOf('service');
  await pull({ x: box.x + box.width + 3, y: box.y + box.height * 0.375 }, { x: 44, y: 0 });
  await expect.poll(async () => (await read()).service).toBe('220x68');
  box = await boxOf('boundary');
  await pull({ x: box.x + box.width * 0.15, y: box.y + box.height + 3 }, { x: 0, y: 40 });
  await expect.poll(async () => (await read()).boundary).toBe('240x220');

  // A line of words has room for one dot a side, and the first letter to itself.
  box = await boxOf('words');
  expect((await read()).edges).toBe(0);
  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    const editor = useEditorStore.getState();
    editor.setDocument({ ...editor.document, nodes: editor.document.nodes.map((n: { id: string }) => (n.id === 'words' ? { ...n, height: 36 } : n)) });
    editor.setSelection({ nodes: ['words'], edges: [] });
  });
  const left = page.locator('.react-flow__node[data-id="words"] .react-flow__handle-left');
  await expect(left).toHaveCount(3);
  await expect(left.filter({ visible: true })).toHaveCount(1);

  // With a shape on every side of it, its panel lies over one of them: put away before the next part.
  await page.keyboard.press('Escape');
  await expect(page.locator('.dc-element-inspector')).toHaveCount(0);

  // And the dot still draws: over the shape it is drawn to, every point is there to aim at.
  const service = page.locator('.react-flow__node[data-id="service"]');
  const dot = await revealedHandle(page, service, service.locator('[data-handleid="top@1"]'));
  const words = (await page.locator('.react-flow__node[data-id="words"]').boundingBox())!;
  await page.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2);
  await page.mouse.down();
  await page.mouse.move(words.x + words.width / 2, words.y + words.height / 2, { steps: 10 });
  await expect(left.filter({ visible: true })).toHaveCount(3);
  await page.mouse.up();
  await expect.poll(async () => (await read()).edges).toBe(1);
});

test('a tool dragged across the canvas draws its shape there, at that size', async ({ page }) => {
  await newCanvas(page, 'Drawn by dragging');
  await page.evaluate(async () => {
    const { createNode } = await import('/src/document/factory.ts');
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    const editor = useEditorStore.getState();
    const nodes = [createNode({ id: 'orders', type: 'service', x: 300, y: 260, text: 'Orders' }), createNode({ id: 'billing', type: 'service', x: 560, y: 260, text: 'Billing' })];
    editor.setDocument({ ...editor.document, nodes, viewport: { x: 0, y: 0, zoom: 1 } });
  });
  await cameraAtRest(page);
  const nodes = () =>
    page.evaluate(async () => {
      const { useEditorStore } = await import('/src/store/editorStore.ts');
      type Drawn = { id: string; type: string; x: number; y: number; width: number; height: number; parentId?: string };
      return useEditorStore.getState().document.nodes.map(({ id, type, x, y, width, height, parentId }: Drawn) => ({ id, type, x, y, width, height, parentId: parentId ?? null }));
    });
  const box = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`).boundingBox();
  const orders = (await box('orders'))!;
  const billing = (await box('billing'))!;
  // Off the shapes' own lines, so nothing snaps.
  const from = { x: orders.x - 43, y: orders.y - 61 };
  const to = { x: billing.x + billing.width + 47, y: billing.y + billing.height + 53 };

  // Escape gives the drawing up and leaves the tool in hand; nothing under the press is moved or chosen.
  await armTool(page, 'Boundary');
  await page.mouse.move(orders.x + 20, orders.y + 20);
  await page.mouse.down();
  await page.mouse.move(orders.x + 220, orders.y + 190, { steps: 6 });
  await expect(page.locator('.dc-being-drawn')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('.dc-being-drawn')).toHaveCount(0);
  await page.mouse.up();
  expect(await nodes()).toMatchObject([{ id: 'orders', x: 300, y: 260 }, { id: 'billing', x: 560, y: 260 }]);

  // Still in hand: this one draws. It holds what it is drawn round, and is ready to be named.
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 6 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('.react-flow__node textarea')).toBeFocused();
  await page.keyboard.type('Checkout');
  await page.keyboard.press('Enter');
  const [, , boundary] = await nodes();
  expect(boundary).toMatchObject({ type: 'group', x: 257, y: 199, width: Math.round(to.x - from.x), height: Math.round(to.y - from.y) });
  expect((await nodes()).slice(0, 2).map((node: { parentId: string | null }) => node.parentId)).toEqual([boundary!.id, boundary!.id]);

  // A click that slips is still a click: the shape comes at its own size, where it was pressed.
  await armTool(page, 'Service');
  await page.mouse.move(from.x + 40, to.y + 120);
  await page.mouse.down();
  await page.mouse.move(from.x + 46, to.y + 124, { steps: 3 });
  await page.mouse.up();
  await expect(page.locator('.react-flow__node textarea')).toBeFocused();
  await page.keyboard.press('Escape');
  expect((await nodes())[3]).toMatchObject({ type: 'service', width: 176, height: 68, parentId: null });
  expect(await nodes()).toHaveLength(4);
});

test('a tool dragged off the toolbar puts its shape where it is let go, and the Arrow joins two', async ({ page }) => {
  await newCanvas(page, 'Dragged off the toolbar');
  const nodes = () => page.evaluate(async () => {
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    const { nodes, edges } = useEditorStore.getState().document;
    return {
      nodes: nodes.map((n: { type: string; x: number; y: number; width: number; height: number }) => ({ type: n.type, x: n.x, y: n.y, width: n.width, height: n.height })),
      edges: edges.map((e: { source: string; target: string }) => [e.source, e.target].map((id) => nodes.find((n: { id: string }) => n.id === id)?.type)),
    };
  });
  const rail = page.getByRole('toolbar', { name: 'Create' });
  const pane = (await page.locator('.react-flow__pane').boundingBox())!;
  const point = (x: number, y: number) => ({ x: pane.x + x, y: pane.y + y });
  const dragOut = async (tool: string, to: { x: number; y: number }, release = true) => {
    // Hovering waits for the button to be at rest: the header's own fold can still be moving it.
    const button = rail.getByRole('button', { name: tool, exact: true });
    await button.hover();
    await page.mouse.down();
    const from = (await button.boundingBox())!;
    await page.mouse.move(from.x + 4, from.y + 60, { steps: 4 });
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await expect(page.locator('.dc-being-drawn')).toHaveCount(1);
    if (release) await page.mouse.up();
  };
  const field = page.locator('.react-flow__node textarea');

  await dragOut('Service', point(260, 300));
  await expect(field).toBeFocused();
  await page.keyboard.type('Checkout');
  await page.keyboard.press('Enter');
  // Near the same line it is pulled onto it, as any dragged shape is.
  await dragOut('Service', point(760, 303));
  await expect(field).toBeFocused();
  await page.keyboard.type('Payments');
  await page.keyboard.press('Enter');
  const [checkout, payments] = (await nodes()).nodes;
  expect(checkout).toMatchObject({ type: 'service', width: 176, height: 68 });
  expect(payments!.y).toBe(checkout!.y);

  // Given up with Escape, or let go over a control, it makes nothing and the tool is put down.
  await dragOut('Actor', point(500, 480), false);
  await page.keyboard.press('Escape');
  await expect(page.locator('.dc-being-drawn')).toHaveCount(0);
  await page.mouse.up();
  await expect(rail.getByRole('button', { name: 'Select' })).toHaveAttribute('aria-pressed', 'true');
  expect((await nodes()).nodes).toHaveLength(2);

  // The Arrow, under the name people look for it by: from anywhere on one shape to anywhere on another.
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^All shapes$/ }).click();
  await page.keyboard.type('line');
  await page.getByRole('option', { name: /^Arrow/ }).click();
  await page.mouse.move(point(250, 290).x, point(250, 290).y);
  await page.mouse.down();
  await page.mouse.move(point(500, 310).x, point(500, 310).y, { steps: 6 });
  await page.mouse.move(point(770, 310).x, point(770, 310).y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await nodes()).edges).toEqual([['service', 'service']]);
  expect((await nodes()).nodes[0]).toEqual(checkout);
  await expect(page.locator('.dc-canvas[data-arrow]')).toHaveCount(0);

  // Onto that line, a shape goes into the middle of it and both halves run level.
  await page.keyboard.press('Escape');
  await dragOut('Queue', point(510, 300));
  await expect(field).toBeFocused();
  await page.keyboard.press('Escape');
  expect((await nodes()).edges).toEqual([['service', 'queue'], ['queue', 'service']]);
  // Asked until it is so: the document has the second half a moment before the canvas draws it.
  await expect
    .poll(() => page.locator('.react-flow__edge .dc-edge-line').evaluateAll((lines) => (lines as SVGPathElement[]).map((line) => Math.round(line.getBBox().height))))
    .toEqual([0, 0]);
});

test('the Arrow joins two shapes clicked one after the other, and its words are edited where they stand', async ({ page }) => {
  await newCanvas(page, 'Arrow by two clicks');
  await page.evaluate(async () => {
    const { createNode } = await import('/src/document/factory.ts');
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    const editor = useEditorStore.getState();
    const nodes = [['web', 'Storefront', 200, 260], ['orders', 'Orders', 640, 260], ['old', 'Old store', 420, 460]].map(([id, text, x, y]) => createNode({ id: id as string, type: 'service', text: text as string, x: x as number, y: y as number }));
    editor.setDocument({ ...editor.document, nodes });
  });
  await cameraAtRest(page);
  const edges = () => page.evaluate(async () => {
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    return useEditorStore.getState().document.edges.map((e: { source: string; target: string; label?: string }) => [e.source, e.target, e.label ?? '']);
  });
  const shape = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
  // A click that slips a little is a click, and so is one that slips a lot and stays on the shape.
  const slip = async (id: string, by: number) => {
    const box = (await shape(id).boundingBox())!;
    const from = { x: box.x + box.width / 2 - 20, y: box.y + box.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + by, from.y, { steps: 5 });
    await page.mouse.up();
  };
  const startsAt = page.locator('.react-flow__node[data-arrow-from]');

  await page.getByRole('button', { name: /^All shapes$/ }).click();
  await page.keyboard.type('arrow');
  await page.getByRole('option', { name: /^Arrow/ }).click();
  // Gone before the second click, the first shape is no start: the tool waits for another.
  await slip('old', 0);
  await expect(startsAt).toHaveAttribute('data-id', 'old');
  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    useEditorStore.getState().setSelection({ nodes: ['old'], edges: [] });
    useEditorStore.getState().deleteSelection();
  });
  await expect(startsAt).toHaveCount(0);
  await slip('web', 9);
  // Held until the second shape says where it goes, and the first is not opened or selected instead.
  await expect(startsAt).toHaveAttribute('data-id', 'web');
  await expect(page.locator('.dc-canvas[data-arrow]')).toHaveCount(1);
  expect(await edges()).toEqual([]);
  await slip('orders', 34);
  await expect.poll(edges).toEqual([['web', 'orders', '']]);
  await expect(page.locator('.dc-canvas[data-arrow]')).toHaveCount(0);

  await page.keyboard.press('Escape');
  const caption = page.locator('.dc-edge-caption');
  await caption.dblclick();
  const field = page.locator('.dc-edge-label-input');
  await expect(field).toBeFocused();
  await field.fill('Places order');
  await field.press('Enter');
  await expect(page.locator('.dc-edge-label')).toHaveText('Places order');
  expect(await edges()).toEqual([['web', 'orders', 'Places order']]);

  // Was: a double-click on what comes back opened the list of shapes, and a click on it picked nothing.
  const reply = () => page.evaluate(async () => {
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    const { document, selection } = useEditorStore.getState();
    return { words: document.edges[0]!.response as string | undefined, picked: selection.edges.length };
  });
  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    const { document, setEdgeResponse, setEdgeHasResponse } = useEditorStore.getState();
    setEdgeHasResponse(document.edges[0]!.id, true);
    setEdgeResponse(document.edges[0]!.id, 'OK');
  });
  await page.keyboard.press('Escape');
  const answer = page.locator('.dc-edge-response-label');
  await answer.click();
  await expect.poll(async () => (await reply()).picked).toBe(1);
  await answer.dblclick();
  await expect(page.getByLabel('Reply', { exact: true })).toBeFocused();
  await page.getByLabel('Reply', { exact: true }).fill('Order number');
  await page.keyboard.press('Escape');
  await expect(answer).toHaveText('OK');
  await answer.dblclick();
  await page.getByLabel('Reply', { exact: true }).fill('Order number');
  await page.keyboard.press('Enter');
  await expect(answer).toHaveText('Order number');
  expect((await reply()).words).toBe('Order number');
});

// Was: the shape's own toolbar stood over the words, and pulling a corner with the field still open
// began from the size the box had before them, so a paragraph came out as one line with the rest cut off.
test('a box is as big as the words typed into it, to its toolbar, to the window and to its corners', async ({ page }) => {
  const words = 'Handles payments with idempotency keys. Retries three times, then parks the order for a person to look at. Never call the ledger from here.';
  await newCanvas(page, 'Typed and widened');
  await cameraAtRest(page);
  const only = () => page.evaluate(async () => {
    const { useEditorStore } = await import('/src/store/editorStore.ts');
    const [node] = useEditorStore.getState().document.nodes;
    return node ? { width: node.width as number, height: node.height as number, text: node.text as string } : null;
  });
  const field = page.locator('.react-flow__node textarea');

  // Near the top there is no room above, so the toolbar stands below, under the last line there is.
  await page.mouse.move(500, 130);
  await page.keyboard.press('t');
  await expect(field).toBeFocused();
  await page.keyboard.type(words);
  await expect(async () => {
    const typed = (await field.boundingBox())!;
    const bar = (await page.locator('.dc-element-inspector').boundingBox())!;
    expect(bar.y).toBeGreaterThanOrEqual(typed.y + typed.height);
  }).toPass();

  const before = (await page.locator('.react-flow__node').boundingBox())!;
  const typed = (await field.boundingBox())!;
  const corner = { x: before.x + before.width, y: typed.y + typed.height };
  await page.mouse.move(corner.x, corner.y);
  await page.mouse.down();
  await page.keyboard.down('Alt');
  await page.mouse.move(corner.x + 60, corner.y, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect.poll(async () => (await only())?.width).toBe(260);
  expect(await only()).toMatchObject({ text: words, height: Math.round(typed.height) });
  // The words and the pull are two steps.
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await only())?.width).toBe(200);
  expect((await only())!.text).toBe(words);
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Backspace');

  // Put under the toolbar, the view slides to show them. Pulled before it has arrived, they only widen.
  await page.mouse.move(500, 104);
  await page.keyboard.press('t');
  await expect(field).toBeFocused();
  await page.keyboard.insertText(words);
  await page.keyboard.press('Escape');
  const { height } = (await only())!;
  const grip = (await page.locator('.react-flow__resize-control.handle.bottom.right').boundingBox())!;
  const at = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 60, at.y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(only).toMatchObject({ text: words, width: 260, height });
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Backspace');

  // Near the foot the view gives way, line by line.
  const window = page.viewportSize()!;
  await page.mouse.move(500, window.height - 70);
  await page.keyboard.press('n');
  await expect(field).toBeFocused();
  await page.keyboard.type(words);
  await expect.poll(async () => { const box = (await field.boundingBox())!; return box.y + box.height; }).toBeLessThanOrEqual(window.height);
});
