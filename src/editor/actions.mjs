import { asWorkbench } from './project.mjs';

export function changePolicy(project, edit) {
  const next = { ...project, policy: asWorkbench(project.policy) };
  edit(next.policy, next.policy.workbench);
  return next;
}

export function membership(settings, name) {
  const groups = settings.memberships ??= {};
  if (!Object.hasOwn(groups, name)) groups[name] = {};
  return groups[name];
}
export const groupLayout = project => project.policy.workbench?.layout ??
  project.template['proxy-groups'].map(group => ({ base: group.name, name: group.name }));

export function resolvePending(settings, name) {
  const remaining = settings.pendingImport?.filter(group => group !== name) ?? [];
  if (remaining.length) settings.pendingImport = remaining;
  else delete settings.pendingImport;
}

export function completeBlankImport(project, settings, name) {
  if (!settings.pendingImport?.includes(name)) return;
  const base = settings.layout?.find(row => row.name === name)?.base ?? name;
  const detail = project.importDetails?.find(row => row.group === base);
  // Adding members alone cannot acknowledge lost references or unsupported selectors.
  if (detail?.blank === true && !detail.missing.length) resolvePending(settings, name);
}

export function adjustMember(project, group, resource, action) {
  if (resource.kind === 'node' && !resource.id) return project;
  return changePolicy(project, (policy, settings) => {
    if (action === 'add') completeBlankImport(project, settings, group.name);
    const spec = membership(settings, group.name);
    if (resource.kind === 'group' || !resource.id) {
      const fixed = new Set(spec.fixed ?? group.fixed ?? []);
      if (action === 'add') fixed.add(resource.name);
      else {
        fixed.delete(resource.name);
        if (Array.isArray(spec.order)) spec.order = spec.order.filter(ref => ref !== resource.name);
      }
      spec.fixed = [...fixed];
      return;
    }
    const previous = Object.hasOwn(policy.groups, group.name) ? policy.groups[group.name] :
      { mode: 'hybrid', match: { anyOf: [] } };
    const include = new Set(previous.include ?? previous.members);
    const exclude = new Set(previous.exclude);
    if (action === 'add') include.add(resource.id);
    else include.delete(resource.id);
    if (action === 'remove') exclude.add(resource.id);
    else exclude.delete(resource.id);
    const { members, ...rest } = previous;
    policy.groups[group.name] = { ...rest, mode: 'hybrid', match: previous.match ?? { anyOf: [] },
      include: [...include], exclude: [...exclude] };
  });
}

export function updateGroup(project, original, values) {
  return changePolicy(project, (policy, settings) => {
    const { name, type, role, hidden, icon } = values;
    const layout = structuredClone(groupLayout(project));
    const previous = layout.find(entry => entry.name === original);
    const baseName = previous?.base;
    const baseGroup = baseName !== undefined
      ? (project.template?.['proxy-groups'] ?? []).find(group => group?.name === baseName)
      : undefined;
    const baseIcon = typeof baseGroup?.icon === 'string' ? baseGroup.icon.trim() : '';
    const applyIcon = entry => {
      if (icon === undefined) return;
      const nextIcon = String(icon ?? '').trim();
      if (nextIcon === baseIcon) delete entry.icon;
      else entry.icon = nextIcon;
    };
    if (previous) {
      Object.assign(previous, { name, type, hidden });
      applyIcon(previous);
    } else {
      const created = { name, type, hidden };
      applyIcon(created);
      layout.push(created);
    }
    settings.layout = layout;
    let roles = new Set(settings.groupRoles);
    roles.delete(original);
    if (role === 'front') roles.add(name);
    settings.groupRoles = [...roles];
    if (original && name !== original) {
      if (settings.pendingImport) settings.pendingImport = settings.pendingImport.map(group => group === original ? name : group);
      for (const obj of [policy.groups, settings.memberships]) {
        if (Object.hasOwn(obj ?? {}, original)) {
          obj[name] = obj[original];
          delete obj[original];
        }
      }
      for (const value of Object.values(settings.memberships ?? {})) {
        for (const field of ['fixed', 'order']) {
          if (value[field]) value[field] = value[field].map(ref => ref === original ? name : ref);
        }
      }
      for (const target of Object.values(policy.chains?.overrides ?? {})) {
        if (target.kind === 'group' && target.name === original) target.name = name;
      }
    }
  });
}
