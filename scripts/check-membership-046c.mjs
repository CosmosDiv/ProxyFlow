import assert from 'node:assert/strict';

// Invoked by check-usage-046b with the same isolated page, synthetic identities and network assertions.
export async function checkMembership(page, fixture, shot) {
  page.setDefaultTimeout(5000);
  const find = selector => page.locator(selector);
  const button = (act, id) => find(`button[data-act="${act}"]${id ? `[data-id="${id}"]` : ''}:visible`).first();
  const click = (...args) => button(...args).click();
  const field = name => find(`[data-field="${name}"]`);
  const cell = (owner, key) => find(`[data-cell='${JSON.stringify(['group:' + owner, key])}']`);
  const assign = group => find(`[data-assign-group="${group}"]`);
  const load = async draft => {
    await page.reload();
    await click('view', 'settings');
    await find('[data-file="backup"]').setInputFiles({
      name: 'example.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(draft)),
    });
    await find('.notice').getByText('未验证草稿', { exact: false }).waitFor();
  };
  const group = async name => {
    await click('view', 'group');
    await click('navgroup', 'group:' + name);
  };
  const matrix = async () => {
    await click('view', 'matrix');
    await field('matrixScope').selectOption('all');
    await click('mxedit');
  };
  const forge = input => input.evaluate(control => {
    control.checked = true;
    control.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const { draft, ids } = await fixture();
  const lines = ['i1-jia', 'i1-yi'];
  const ordinary = structuredClone(draft);
  delete ordinary.policy.workbench.groupRoles;
  for (const id of [ids.f1, ids.f2]) delete ordinary.policy.workbench.nodeRoles[id];
  const via = structuredClone(ordinary);
  via.policy.workbench.memberships.Entry.fixed = ['晨光-备用'];
  via.policy.groups['晨光-备用'].include = [ids.normal];

  for (const [input, owner, blocked, reason] of [
    [draft, 'Entry', lines, /前置专用/],
    [ordinary, 'Entry', ['i1-yi'], /循环/],
    [via, '晨光-备用', ['i1-yi'], /循环/],
  ]) {
    await load(input);
    await click('view', 'node');
    await click('node-sub', 'list');
    await click('navnode', ids.landing);
    for (const key of blocked) {
      await click('line-assign', key);
      assert.ok(await assign(owner).isDisabled());
      assert.match(await find(`[data-assign-row="${owner}"]`).innerText(), reason);
      await page.keyboard.press('Escape');
    }
    await group(owner);
    await click('addmember');
    await field('query').fill('线路');
    for (const key of blocked) {
      const option = find(`[data-choice="${key}"]`);
      assert.ok(await option.isDisabled());
      assert.match(await option.locator('xpath=..').innerText(), reason);
    }
    if (input === draft) await shot(page, 'c01-front-limits.png');
    // Force a disabled choice alongside a valid one. The whole attempt must fail.
    await field('query').fill('');
    await find(`[data-choice="${ids.normal === input.policy.groups[owner].include[0] ? ids.f2 : ids.normal}"]`).check();
    await field('query').fill('线路');
    await forge(find('[data-choice="i1-yi"]'));
    await click('picker-apply');
    assert.match(await find('.drawerbody').innerText(), /整批未写入/);
    await page.keyboard.press('Escape');
    assert.ok(await button('undo').isDisabled());
    await matrix();
    for (const key of blocked) {
      assert.ok(await cell(owner, key).isDisabled());
      assert.match(await cell(owner, key).getAttribute('aria-description'), reason);
    }
    if (input === via) {
      await field('matrixScope').selectOption('line');
      await shot(page, 'c06-matrix-cycle.png');
    }
    await cell('晨光', 'i1-yi').check();
    await forge(cell(owner, 'i1-yi'));
    await click('mxreview');
    assert.ok(await button('mxapply').isDisabled());
    await page.keyboard.press('Escape');
    await click('mxcancel');
    assert.ok(await button('undo').isDisabled());
  }
  await matrix();
  await cell('Entry', 'group:晨光-备用').uncheck();
  await cell('晨光-备用', 'i1-yi').check();
  await click('mxreview');
  await click('mxapply');
  await group('晨光-备用');
  assert.ok(await button('removemember', '线路乙').isVisible());
  await click('undo');
  assert.equal(await button('removemember', '线路乙').count(), 0);
  await group('晨光');
  assert.match(await find('.detail-pane').innerText(), /自动添加仅匹配原始节点/);
  await field('memberQuery').scrollIntoViewIfNeeded();
  await shot(page, 'c07-auto-manual.png');
  await field('memberQuery').fill('线路乙');
  assert.equal(await find('[data-act="removemember"]').count(), 0);
  await click('addmember');
  await field('query').fill('线路乙');
  await find('[data-choice="i1-yi"]').check();
  await click('picker-apply');
  assert.ok(await button('removemember', '线路乙').isVisible());
  await click('undo');

  const invalid = structuredClone(draft);
  invalid.policy.groups.Entry.include.push('i1-jia');
  await load(invalid);
  await matrix();
  assert.ok(await cell('Entry', 'i1-jia').isChecked());
  await cell('Entry', 'i1-jia').uncheck();
  await click('mxreview');
  await click('mxapply');
  await group('Entry');
  assert.deepEqual(await find('[data-act="removemember"]').evaluateAll(rows => rows.map(r => r.dataset.id)), ['F1', 'F2']);
  await click('undo');
  assert.ok(await button('removemember', '线路甲').isVisible());

  await load(via);
  await click('view', 'template');
  const nextTemplate = JSON.parse(via.baseText);
  nextTemplate['proxy-groups'].find(g => g.name === '晨光-备用').name = '新备选组';
  await find('#template-yaml-editor').fill(JSON.stringify(nextTemplate, null, 2));
  await click('template-check');
  const preview = find('.drawerbody');
  const removed = '移除子组引用 · Entry → 晨光-备用';
  await preview.getByText(removed).waitFor();
  await shot(page, 'c04-template-remove.png');
  await field('templateMap').selectOption('新备选组');
  await preview.getByText('迁移子组引用 · Entry → 晨光-备用，改为 新备选组').waitFor();
  await shot(page, 'c05-template-map.png');
  await field('templateMap').selectOption('');
  await preview.getByText(removed).waitFor();
  await page.keyboard.press('Escape');
  assert.ok(await button('undo').isDisabled());

  const sample = structuredClone(draft);
  sample.snapshot.nodes = sample.snapshot.nodes.filter(node => node.id !== ids.f1);
  sample.policy.workbench.derived['i1-yi'].name = '自选链路 · 长名称示例 · North-Sea-Transfer-Station-01';
  const landing = find('.landing-line').last();
  const scroll = () => find('.workspace-main').evaluate(el => el.scrollTop);
  const fits = async () => assert.ok(await page.evaluate(() =>
    [...document.querySelectorAll('.workspace-main,.landing-line,.drawerbody')].every(el => el.scrollWidth <= el.clientWidth + 1)));
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 860 });
    await load(sample);
    await click('view', 'node');
    await click('node-sub', 'list');
    if (width === 390) await field('mobilenode').selectOption(ids.landing);
    else await click('navnode', ids.landing);
    assert.match(await find('.landing-line').first().innerText(), /已暂停 · 固定前置节点未出现/);
    assert.equal(await button('line-assign', 'i1-jia').count(), 0);
    assert.ok(await button('open-line', 'i1-jia').isVisible());
    await landing.evaluate(el => el.scrollIntoView({ block: 'end' }));
    for (const scheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: scheme });
      const y = await scroll();
      await fits();
      await shot(page, `c02-landing-${width}-${scheme}.png`);
      await click('line-assign', 'i1-yi');
      assert.equal(await find('[data-assign-group]:checked').count(), 0);
      await assign('晨光').check();
      await assign('晨光-备用').check();
      await fits();
      await shot(page, `c03-assign-${width}-${scheme}.png`);
      await page.keyboard.press('Escape');
      assert.ok(await button('undo').isDisabled());
      assert.ok(await button('line-assign', 'i1-yi').evaluate(el => el === document.activeElement));
      await click('line-assign', 'i1-yi');
      await assign('晨光').check();
      await click('line-assign-apply');
      assert.ok(Math.abs(await scroll() - y) <= 1, 'landing scroll position changed');
      assert.match(await landing.innerText(), /已加入 · 晨光/);
      assert.ok(await button('line-assign', 'i1-yi').evaluate(el => el === document.activeElement));
      await click('line-assign', 'i1-yi');
      assert.ok(await assign('晨光').isChecked());
      await page.keyboard.press('Escape');
      await click('undo');
      assert.match(await landing.innerText(), /尚未加入策略组/);
    }
  }
  console.log('C-02: three entry points, forced mixed batches, repair, detach+assign, search, 390/1280 light/dark, Escape, scroll and undo passed');
}
